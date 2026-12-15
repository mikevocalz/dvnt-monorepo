// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

// The fetch-ban that this package exists to enforce lives in packages/app's
// ESLint config (see docs/architecture/runtime-topology.md §2), NOT here: this
// package is the ONE place allowed to call the platform fetch primitive.
module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'node_modules/**', '*.config.js'],
  },
]);
