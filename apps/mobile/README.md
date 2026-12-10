# apps/mobile

The DVNT Expo app for iOS and Android (`com.dvnt.app`), plus the Supabase project the whole platform uses.

Run these from the repository root.

```bash
pnpm mobile            # start Metro for a development build
pnpm mobile:ios        # start Metro and open the app on a connected iPhone
pnpm mobile:android    # build and run the Android app
```

The app needs a development build. It does not run in Expo Go.

## Layout

| Path | Contents |
| --- | --- |
| `app/` | Expo Router routes. Each file re-exports a screen from `packages/app`. |
| `app.config.js` | Expo config: plugins, entitlements, update policy. |
| `eas.json` | EAS build profiles and the environment variable names each reads. |
| `metro.config.js` | Metro config for the workspace. |
| `global.css` | NativeWind theme variables. |
| `patches/`, `scripts/patch-*.sh` | Patches applied at install. See [CONTRIBUTING.md](../../CONTRIBUTING.md#patches). |
| `supabase/migrations/` | SQL migrations for the `public` schema. |
| `supabase/functions/` | Deno Edge Functions. |
| `supabase/config.toml` | Per-function gateway settings. |
| `targets/watch/` | The watchOS companion. |
| `wear/` | The Wear OS companion. |
| `docs/` | App-specific guides: calls, universal links, deploy checklists. |

Releases are described in the root [README](../../README.md#how-releases-happen).
