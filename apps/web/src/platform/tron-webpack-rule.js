// The webpack rule that gives NYC-Tron UI its own `react-native`.
//
// CommonJS (apps/web has no "type": "module") and dependency-free, so
// next.config.ts and scripts/test-tron-next-bridge.cjs load the same object:
// the proof script would prove nothing if it rebuilt the rule by hand.
const path = require('node:path');

/** Matches a module file inside any installed @nyc-tron package. */
const TRON_MODULE = /[\\/]node_modules[\\/]@nyc-tron[\\/]/;

/**
 * `resolve` on a rule applies to the imports made BY the matched modules, and
 * its alias is merged over the global one, so `react-native` resolves to the
 * class-forwarding build only when a Tron file asks for it.
 *
 * @param {string} webAppDir Absolute path of apps/web.
 * @returns {{ test: RegExp, resolve: { alias: Record<string, string> } }}
 */
function tronReactNativeRule(webAppDir) {
  return {
    test: TRON_MODULE,
    resolve: {
      alias: {
        'react-native$': path.resolve(webAppDir, 'src/platform/react-native-web.tron.ts'),
      },
    },
  };
}

module.exports = { TRON_MODULE, tronReactNativeRule };
