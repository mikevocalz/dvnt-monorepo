#!/usr/bin/env node
/**
 * Asserts that every patch the native builds depend on is actually applied to
 * the installed packages.
 *
 * The root postinstall tolerates failures so a web-only install never dies on a
 * mobile patch. That makes this check the place a missing patch becomes
 * visible: run it after a clean install, before a native build.
 *
 *   node scripts/verify-patches.mjs
 *
 * Exit 1 lists each patch that is missing, with the package it targets.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MODULES = join(ROOT, "node_modules");
const PATCH_DIR = "apps/mobile/patches";

/**
 * What each shell patch script leaves behind. `present` must match the file;
 * `absent`, when given, must not. A file that is missing fails the check: the
 * package moved it, and the patch no longer applies to anything.
 */
const SCRIPT_PATCHES = [
  {
    script: "patch-callkeep.sh",
    file: "react-native-callkeep/android/src/main/java/io/wazo/callkeep/RNCallKeepModule.java",
    present: /PATCHED-CALLKEEP/,
  },
  {
    script: "patch-expo-dev-launcher.sh",
    file: "expo-dev-launcher/expo-dev-launcher.podspec",
    present: /reactNativeTargetVersion >= 84/,
  },
  {
    script: "patch-insta-story.sh",
    file: "react-native-insta-story/android/build.gradle",
    present: /namespace 'com\.instastory'/,
  },
  ...["", "settings-plugin/", "shared/", "shared-testutil/"].map((dir) => ({
    script: "patch-react-native-gradle-plugin.sh",
    file: `@react-native/gradle-plugin/${dir || "react-native-gradle-plugin/"}build.gradle.kts`,
    present: /maven-central\.storage-download\.googleapis\.com/,
  })),
  {
    script: "patch-vision-camera.sh",
    file: "react-native-vision-camera/ios/Hybrid Objects/Constraints/ResolvableConstraint/ResolvableConstraint+ResolutionBiasConstraint.swift",
    present: /RuntimeError\.error\(withMessage:/,
    absent: /RuntimeError\("/,
  },
];

const failures = [];
let checked = 0;

for (const patch of SCRIPT_PATCHES) {
  checked += 1;
  const path = join(MODULES, patch.file);
  if (!existsSync(path)) {
    failures.push(`${patch.script}: target file is missing (${patch.file})`);
    continue;
  }
  const source = readFileSync(path, "utf8");
  if (!patch.present.test(source) || patch.absent?.test(source)) {
    failures.push(`${patch.script}: not applied to ${patch.file}`);
  }
}

// A patch-package patch is applied exactly when it can be cleanly reversed.
for (const name of readdirSync(join(ROOT, PATCH_DIR)).filter((file) => file.endsWith(".patch"))) {
  checked += 1;
  try {
    execFileSync("git", ["apply", "--check", "--reverse", join(PATCH_DIR, name)], {
      cwd: ROOT,
      stdio: "pipe",
    });
  } catch {
    failures.push(`${PATCH_DIR}/${name}: not applied`);
  }
}

// pnpm applies patchedDependencies on install, but an existing node_modules
// can keep an unpatched copy until the package is rebuilt, so each one is
// checked the same way: applied exactly when it reverses cleanly.
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const patched = manifest.pnpm?.patchedDependencies ?? {};
const referenced = new Set(Object.values(patched));
for (const name of readdirSync(join(ROOT, "pnpm-patches"))) {
  checked += 1;
  if (!referenced.has(`pnpm-patches/${name}`)) {
    failures.push(`pnpm-patches/${name}: not listed in pnpm.patchedDependencies`);
  }
}
/**
 * Every directory that can hold a hoisted or nested copy of a package: the
 * root, each workspace, and one level under each installed package.
 */
function moduleRoots() {
  const roots = ["node_modules"];
  for (const group of ["apps", "packages"]) {
    for (const workspace of readdirSync(join(ROOT, group))) {
      roots.push(join(group, workspace, "node_modules"));
    }
  }
  for (const entry of readdirSync(MODULES)) {
    if (entry.startsWith(".")) continue;
    if (entry.startsWith("@")) {
      for (const scoped of readdirSync(join(MODULES, entry))) {
        roots.push(join("node_modules", entry, scoped, "node_modules"));
      }
    } else {
      roots.push(join("node_modules", entry, "node_modules"));
    }
  }
  return roots;
}

const roots = moduleRoots();
for (const [spec, patchPath] of Object.entries(patched)) {
  checked += 1;
  const at = spec.lastIndexOf("@");
  const name = spec.slice(0, at);
  const version = spec.slice(at + 1);
  const copies = roots
    .map((root) => join(root, name))
    .filter((dir) => {
      const packageJson = join(ROOT, dir, "package.json");
      return (
        existsSync(packageJson) &&
        JSON.parse(readFileSync(packageJson, "utf8")).version === version
      );
    });
  if (copies.length === 0) {
    failures.push(`${patchPath}: ${name}@${version} is not installed`);
    continue;
  }
  for (const packageDir of copies) {
    try {
      execFileSync(
        "git",
        // Some of these patches carry hunks with no context lines.
        [
          "apply",
          "--check",
          "--reverse",
          "--unidiff-zero",
          `--directory=${packageDir}`,
          join(ROOT, patchPath),
        ],
        { cwd: ROOT, stdio: "pipe" },
      );
    } catch {
      failures.push(`${patchPath}: not applied to ${packageDir}`);
    }
  }
}

if (checked === 0) {
  console.error("verify-patches: found no patches to check");
  process.exit(2);
}
if (failures.length) {
  console.error(`verify-patches: ${failures.length} of ${checked} patches are not in effect`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log(`✓ ${checked} patches are applied to the installed packages`);
