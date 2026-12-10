const { getDefaultConfig } = require("expo/metro-config");
const { withNativewind } = require("nativewind/metro");

const path = require("path");

const config = getDefaultConfig(__dirname);

// Watch the repo root so Metro sees workspace package source (packages/*), and
// resolve modules from both the app and the hoisted root node_modules
// (node-linker=hoisted moves most deps to the root).
const monorepoRoot = path.resolve(__dirname, "../..");
config.watchFolders = [monorepoRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, "node_modules"),
  path.resolve(monorepoRoot, "node_modules"),
];

config.resolver.assetExts.push("riv");

// react-native-pager-view ships both CommonJS and ESM builds and only its
// exports map says which one Metro should load.
config.resolver.unstable_enablePackageExports = true;

module.exports = withNativewind(config, { input: "./global.css" });
