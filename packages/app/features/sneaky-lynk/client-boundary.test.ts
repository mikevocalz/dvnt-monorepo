import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";

// Next honours "use client" only as a directive: an expression statement that
// is a bare string literal, in the module's prologue, before any import. The
// directive does nothing at runtime outside a Next build, so this reads the
// prologue with the TypeScript parser instead of running the module.
// require() keeps NODE_PATH fixture installs working, as CI uses them.
const ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");

/** The module's directive strings, in source order. */
function directivePrologue(fileName: string, source: string): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const directives: string[] = [];
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    directives.push(statement.expression.text);
  }
  return directives;
}

test("the prologue reader finds a leading directive and ignores one after an import", () => {
  assert.deepEqual(directivePrologue("a.tsx", `// note\n"use client";\nimport x from "y";`), ["use client"]);
  assert.deepEqual(directivePrologue("b.tsx", `/* doc */\n'use client';\n"use strict";\nexport {};`), ["use client", "use strict"]);
  assert.deepEqual(directivePrologue("c.tsx", `import x from "y";\n"use client";`), []);
  assert.deepEqual(directivePrologue("d.tsx", `const a = 1;\n"use client";`), []);
});

for (const file of [
  "../activity/activity.web.tsx",
  "../messages/messages.web.tsx",
  "./screens/create.web.tsx",
  "./screens/room.web.tsx",
  "./ui/web/CohostInvites.tsx",
  "./ui/web/PreJoinSetup.tsx",
]) {
  test(`${file} declares "use client" in its directive prologue`, () => {
    // Read to parse; the parser decides what counts as a directive.
    const path = fileURLToPath(new URL(file, import.meta.url));
    assert.ok(
      directivePrologue(path, readFileSync(path, "utf8")).includes("use client"),
      "Next client directive must precede every import or expression",
    );
  });
}
