import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { test } from "node:test";
import { color } from "../../lib/theme/tokens.ts";

// The retired cyan can sit in any branch of any Lynk file (an error state, a
// platform file, a style that only one role sees), so a render of a few screens
// would miss most of the places it could come back. This stays a repo scan, but
// it reads what the compiler reads: string, template and JSX text literals from
// the TypeScript AST. Comments and identifiers no longer count, and formatting
// cannot hide a colour that ships.
const ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");

const appRoot = join(import.meta.dirname, "../..");
const lynkSurface = [
  "features/sneaky-lynk",
  "lib/lynk",
  "features/routes/screens/(protected)/sneaky-lynk",
  "features/screens/(protected)/lynk",
];
const retiredAccent = /#3FDCFF|rgba\(\s*63\s*,\s*220\s*,\s*255/i;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Every literal text the module can put on screen or into a style. */
function literalTexts(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const texts: string[] = [];
  const visit = (node: import("typescript").Node) => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) texts.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return texts;
}

const shipsRetiredAccent = (fileName: string, source: string) =>
  literalTexts(fileName, source).some((text) => retiredAccent.test(text));

test("the literal reader sees colours in strings, templates, styles and JSX text, not comments", () => {
  assert.equal(shipsRetiredAccent("a.ts", `const c = "#3fdcff";`), true);
  assert.equal(shipsRetiredAccent("b.tsx", `const s = { color: 'rgba(63, 220, 255, 0.4)' };`), true);
  assert.equal(shipsRetiredAccent("c.ts", "const t = `0 0 4px #3FDCFF ${x}`;"), true);
  assert.equal(shipsRetiredAccent("d.tsx", `const e = <p>#3FDCFF</p>;`), true);
  assert.equal(shipsRetiredAccent("e.tsx", `const e = <div className="text-[#3FDCFF]" />;`), true);
  assert.equal(shipsRetiredAccent("f.ts", `// was #3FDCFF before the token\nconst c = "#379ED8";`), false);
});

test("the Lynk accent is the design token, not the retired neon cyan", () => {
  assert.equal(color.cyan, "#379ED8");
  const files = lynkSurface.flatMap((dir) => sourceFiles(join(appRoot, dir)));
  assert.ok(files.length > 50, `scanned ${files.length} Lynk files`);
  const offenders = files
    .filter((file) => shipsRetiredAccent(file, readFileSync(file, "utf8")))
    .map((file) => relative(appRoot, file));
  assert.deepEqual(offenders, []);
});
