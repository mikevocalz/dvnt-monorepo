// A client plugin adds methods that call routes only its server half serves.
// Declaring one the auth function does not register ships methods that 404.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

const SERVER = read("../../../apps/mobile/supabase/functions/auth/index.ts");
const CLIENTS: Record<string, string> = {
  "packages/auth/src/client.native.ts": read("./client.native.ts"),
  "packages/auth/src/client.web.ts": read("./client.web.ts"),
  "apps/mobile/lib/auth-client.ts": read("../../../apps/mobile/lib/auth-client.ts"),
};

/** Plugin factory calls inside the first `plugins: [ ... ]` array of a source file. */
function pluginCalls(source: string): string[] {
  const start = source.indexOf("plugins: [");
  assert.notEqual(start, -1, "plugins array present");
  let depth = 0;
  let end = start;
  for (let i = source.indexOf("[", start); i < source.length; i++) {
    if (source[i] === "[") depth++;
    if (source[i] === "]" && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = source
    .slice(start, end)
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
  return [...body.matchAll(/(?:^|[\s,[])([A-Za-z]+)\(/g)].map((m) => m[1]);
}

const serverPlugins = new Set(pluginCalls(SERVER));

test("the auth function registers the plugins this test expects to find", () => {
  for (const name of ["expo", "username", "magicLink"]) {
    assert.ok(serverPlugins.has(name), `${name} registered on the server`);
  }
});

for (const [path, source] of Object.entries(CLIENTS)) {
  test(`${path} declares only client plugins whose server half is registered`, () => {
    const clientPlugins = pluginCalls(source).filter((name) => name.endsWith("Client"));
    assert.ok(clientPlugins.length > 0, "client plugins found");
    for (const name of clientPlugins) {
      const serverName = name.slice(0, -"Client".length);
      assert.ok(
        serverPlugins.has(serverName),
        `${name}() has no ${serverName}() on the server: its routes would 404`,
      );
    }
  });
}
