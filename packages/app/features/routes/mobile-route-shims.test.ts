import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import test from "node:test";

// Every file under apps/mobile/app is a thin route that re-exports a screen from
// packages/app/features/routes/screens. Expo Router reads more than the default
// export from a route: unstable_settings, ErrorBoundary, generateStaticParams,
// redirectSystemPath. A route forwards those with `export * from` the screen.
// eslint's import/export rule rejects `export *` from a module with no named
// exports, so routes for default-only screens carry no `export *`. This test
// holds the other half: a screen that has named exports must have them
// forwarded, or Expo Router never sees them.
const ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");

const ROOT = join(import.meta.dirname, "../../../..");
const MOBILE_APP = join(ROOT, "apps/mobile/app");
const SCREENS_ALIAS = "@dvnt/app/features/routes/screens/";
const SCREEN_EXTENSIONS = [".tsx", ".ts", ".native.tsx", ".ios.tsx", ".android.tsx", "/index.tsx", "/index.ts"];

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function parse(path: string) {
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function hasExportModifier(node: import("typescript").Node): boolean {
  return (ts.getCombinedModifierFlags(node as import("typescript").Declaration) & ts.ModifierFlags.Export) !== 0;
}

function isDefaultExport(node: import("typescript").Node): boolean {
  return (ts.getCombinedModifierFlags(node as import("typescript").Declaration) & ts.ModifierFlags.Default) !== 0;
}

/** Names a module exports at runtime, other than `default`. */
function namedExports(file: import("typescript").SourceFile): string[] {
  const names: string[] = [];
  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      if (!statement.exportClause) {
        names.push("*");
        continue;
      }
      if (ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          if (!element.isTypeOnly && element.name.text !== "default") names.push(element.name.text);
        }
      } else {
        names.push(statement.exportClause.name.text);
      }
      continue;
    }
    if (!hasExportModifier(statement) || isDefaultExport(statement)) continue;
    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) continue;
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.push(declaration.name.text);
      }
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) {
      names.push(statement.name.text);
    }
  }
  return names;
}

/** The screen modules a route re-exports from, and whether it forwards everything. */
function routeReExports(path: string) {
  const screens = new Set<string>();
  const forwarded = new Set<string>();
  for (const statement of parse(path).statements) {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier) continue;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.startsWith(SCREENS_ALIAS)) continue;
    screens.add(specifier);
    if (!statement.exportClause) forwarded.add(specifier);
  }
  return { screens, forwarded };
}

function resolveScreen(specifier: string): string[] {
  const base = join(ROOT, "packages/app/features/routes/screens", specifier.slice(SCREENS_ALIAS.length));
  return SCREEN_EXTENSIONS.map((extension) => base + extension).filter((candidate) => existsSync(candidate));
}

test("the export reader sees named runtime exports and skips default and types", () => {
  const source = [
    "export default function Screen() { return null; }",
    "export const unstable_settings = { initialRouteName: 'index' };",
    "export function ErrorBoundary() { return null; }",
    "export { helper as redirectSystemPath };",
    "export { Other as default } from './other';",
    "export type Props = {};",
    "export interface Shape {}",
  ].join("\n");
  const file = ts.createSourceFile("fixture.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.deepEqual(namedExports(file), ["unstable_settings", "ErrorBoundary", "redirectSystemPath"]);
  const defaultOnly = ts.createSourceFile("only.tsx", "export { Lobby as default } from './lobby';", ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.deepEqual(namedExports(defaultOnly), []);
});

test("every mobile route forwards the named exports of the screen it renders", () => {
  const missing: string[] = [];
  let checked = 0;
  for (const route of routeFiles(MOBILE_APP)) {
    const { screens, forwarded } = routeReExports(route);
    for (const specifier of screens) {
      const targets = resolveScreen(specifier);
      assert.ok(targets.length > 0, `${relative(ROOT, route)} re-exports ${specifier}, which does not exist`);
      checked++;
      const names = [...new Set(targets.flatMap((target) => namedExports(parse(target))))];
      if (names.length > 0 && !forwarded.has(specifier)) {
        missing.push(`${relative(ROOT, route)}: add \`export * from '${specifier}'\` (screen exports ${names.join(", ")})`);
      }
    }
  }
  assert.ok(checked > 100, `expected the mobile route tree, found ${checked} screen re-exports`);
  assert.deepEqual(missing, []);
});
