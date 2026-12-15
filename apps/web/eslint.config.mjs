import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
 
const eslintConfig = defineConfig([
  ...nextVitals,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Vendored upstream build, not authored here: postinstall copies it
    // unmodified from react-native-audio-api (setup-rn-audio-api-web).
    'public/signalsmithStretch.mjs',
  ]),
])
 
export default eslintConfig