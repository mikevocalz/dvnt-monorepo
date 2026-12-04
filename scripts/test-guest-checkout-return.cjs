const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const pagePath = join(__dirname, "../apps/web/src/app/(frontend)/checkout/success/page.tsx");
const source = readFileSync(pagePath, "utf8");
const compiled = ts.transpileModule(source, {
  fileName: pagePath,
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
});
const exportsObject = {};
runInNewContext(compiled.outputText, {
  exports: exportsObject,
  require: (name) => {
    if (name === "next/link") return ({ children, ...props }) => React.createElement("a", props, children);
    if (name === "lucide-react") return { Mail: () => null };
    if (name === "react/jsx-runtime") return require(name);
    throw new Error("The public return must not read an unverified checkout: " + name);
  },
});

test("direct and legacy guest return URLs neither confirm payment nor expose a query-string email", () => {
  for (const searchParams of [{}, { email: "legacy@fixture.example", redirect_status: "succeeded" }]) {
    const html = renderToStaticMarkup(React.createElement(exportsObject.default, { searchParams }));
    assert.match(html, /This page can&#x27;t confirm a payment/);
    assert.doesNotMatch(html, /payment confirmed|legacy@fixture\.example|you&#x27;re going/i);
    assert.match(html, /href="\/auth\/signup"/);
    assert.match(html, /No account is needed/);
  }
});
