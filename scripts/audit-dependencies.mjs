#!/usr/bin/env node
/**
 * Dependency census: every declaration in every tracked manifest, what the
 * lockfile resolved it to, and what the public registry publishes today.
 *
 *   node scripts/audit-dependencies.mjs            write docs/dependencies/ledger.csv
 *   node scripts/audit-dependencies.mjs --check    fail if a hold in held.json is stale
 *
 * Dist-tags are read from the registry at run time. Nothing is installed or
 * changed. A version that differs from `latest` is a fact to review against
 * docs/dependencies/held.json, not a defect by itself: several families track
 * another tag on purpose (an Expo SDK line, a Payload prerelease).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "yaml";

const ROOT = process.cwd();
const OUT_DIR = join(ROOT, "docs/dependencies");
const HELD = join(OUT_DIR, "held.json");
const REGISTRY = "https://registry.npmjs.org";
const KINDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

function trackedManifests() {
  return execFileSync("git", ["ls-files", "package.json", "**/package.json"], {
    encoding: "utf8",
  })
    .split("\n")
    .filter((path) => path && !/\/(android|ios)\//.test(path))
    .sort();
}

/** `npm:real-name@range` aliases are audited under the package they install. */
function unalias(name, spec) {
  const alias = spec.match(/^npm:((?:@[^/]+\/)?[^@]+)@(.+)$/);
  return alias ? { npmName: alias[1], spec: alias[2] } : { npmName: name, spec };
}

function isRegistrySpec(spec) {
  return !/^(workspace:|link:|file:|git\+|github:|https?:)/.test(spec);
}

function collectDeclarations(lock, patched) {
  const rows = [];
  for (const manifestPath of trackedManifests()) {
    const manifest = JSON.parse(readFileSync(join(ROOT, manifestPath), "utf8"));
    const importer = dirname(manifestPath);
    for (const kind of KINDS) {
      for (const [name, rawSpec] of Object.entries(manifest[kind] ?? {})) {
        const { npmName, spec } = unalias(name, rawSpec);
        const locked = lock.importers?.[importer]?.[kind]?.[name]?.version;
        const resolved = locked ? locked.split("(")[0] : null;
        rows.push({
          manifest: manifestPath,
          kind,
          name,
          npmName,
          declared: rawSpec,
          resolved,
          registry: isRegistrySpec(spec),
          patched: patched.has(`${npmName}@${resolved}`),
        });
      }
    }
  }
  return rows;
}

async function distTags(name) {
  const url = `${REGISTRY}/-/package/${name.replace("/", "%2f")}/dist-tags`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.status === 404) return { error: "not on the public registry" };
      if (response.ok) return await response.json();
    } catch {
      // Retried below; a registry that stays unreachable is reported, not guessed.
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
  }
  return { error: "registry unreachable" };
}

async function fetchAllTags(names) {
  const tags = new Map();
  const queue = [...names];
  const worker = async () => {
    for (let name = queue.pop(); name; name = queue.pop()) {
      tags.set(name, await distTags(name));
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return tags;
}

function status(row, tags) {
  if (!row.registry) return "workspace-or-local";
  if (tags.error) return "registry-error";
  if (row.kind === "peerDependencies") return "peer-range";
  if (!row.resolved) return "not-in-lockfile";
  if (row.resolved === tags.latest) return "latest";
  const tag = Object.entries(tags).find(([, version]) => version === row.resolved);
  if (tag) return `tag:${tag[0]}`;
  return row.resolved.includes("-") ? "prerelease-pin" : "behind-latest";
}

const csvCell = (value) => {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const lock = parse(readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8"));
const patched = new Set(Object.keys(lock.patchedDependencies ?? {}));
const rows = collectDeclarations(lock, patched);
if (rows.length === 0) {
  console.error("audit-dependencies: found no declarations; refusing to write an empty ledger");
  process.exit(2);
}

const registryNames = new Set(rows.filter((row) => row.registry).map((row) => row.npmName));
const tags = await fetchAllTags(registryNames);
const overrides = lock.overrides ?? {};

const header = [
  "package",
  "manifest",
  "kind",
  "declared",
  "resolved",
  "latest",
  "next",
  "status",
  "override",
  "patched",
];
const lines = [header.join(",")];
const counts = {};
for (const row of rows.sort(
  (a, b) => a.npmName.localeCompare(b.npmName) || a.manifest.localeCompare(b.manifest),
)) {
  const packageTags = tags.get(row.npmName) ?? {};
  const rowStatus = status(row, packageTags);
  counts[rowStatus] = (counts[rowStatus] ?? 0) + 1;
  lines.push(
    [
      row.npmName,
      row.manifest,
      row.kind,
      row.declared,
      row.resolved,
      packageTags.latest,
      packageTags.next,
      rowStatus,
      overrides[row.npmName],
      row.patched ? "yes" : "",
    ]
      .map(csvCell)
      .join(","),
  );
}

const behind = new Set(
  rows
    .filter((row) => row.registry && row.resolved)
    .filter((row) => row.resolved !== tags.get(row.npmName)?.latest)
    .map((row) => row.npmName),
);

if (process.argv.includes("--check")) {
  const held = JSON.parse(readFileSync(HELD, "utf8")).holds;
  const stale = held.filter((hold) => !behind.has(hold.package));
  for (const hold of stale) {
    console.error(`held.json lists ${hold.package}, which now resolves to latest; remove the hold`);
  }
  process.exit(stale.length ? 1 : 0);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "ledger.csv"), `${lines.join("\n")}\n`);
console.log(
  JSON.stringify(
    {
      manifests: trackedManifests().length,
      declarations: rows.length,
      registryPackages: registryNames.size,
      differFromLatest: behind.size,
      byStatus: counts,
    },
    null,
    2,
  ),
);
