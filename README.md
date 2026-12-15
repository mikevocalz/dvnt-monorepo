# DVNT

DVNT is an 18+ social platform with events, ticketing and live video rooms. Members post, message, buy and scan tickets, and join Sneaky Lynk rooms from one iOS and Android app and from the website at `dvntapp.live`. This repository holds the Expo app, the Next.js site with its Payload admin, the shared screens both render, and the Supabase database and Edge Functions behind them.

## What is in the repository

| Path | What it is |
| --- | --- |
| `apps/mobile` | The Expo app (`com.dvnt.app`). Its `app/` routes re-export screens from `packages/app`. Also holds the Supabase project in `apps/mobile/supabase`, the watchOS target in `targets/watch` and the Wear OS module in `wear`. |
| `apps/web` | The Next.js site: member routes in `src/app/(frontend)`, the Payload admin in `src/app/(payload)`, the staff console in `src/app/(console)`. |
| `apps/web-vite` | The Payload CLI runner. It re-exports the config from `packages/cms` and exists to run migrations and type generation. It serves nothing. |
| `packages/app` | Shared screens, features, hooks, stores and navigation, rendered by both apps. |
| `packages/ui` | Shared components: sheets, buttons, video tiles, QR scanner. |
| `packages/cms` | The Payload config and collections, written to the `payload` Postgres schema. |
| `packages/auth` | The Better Auth client, with a native and a web entry. |
| `packages/supabase` | The Supabase client, with a native and a web entry, and the session bridge transport. |
| `packages/api` | The TanStack Query client, query keys and cache persistence. |
| `packages/network` | The one fetch layer (`apiFetch`, streaming, prefetch) and the per-route prewarm registry. |
| `packages/observability` | Sentry setup, redaction and per-feature flow instrumentation. |
| `packages/core` | Feature flags, form defaults and field validation. |
| `packages/functions` | Pure helpers: validation and currency and date formatting. |
| `packages/types` | Shared TypeScript types. |
| `packages/utils` | Class-name helpers `cn` and `cnMerge`. |
| `packages/dvnt-translation` | A native module for on-device translation. |
| `infra/lynk-rtc-ingress` | A Cloudflare Worker that forwards WebRTC signaling for web rooms. |
| `legal` | The privacy policy, terms and FAQ. `pnpm sync-legal` generates the module the screens import. |
| `scripts` | Verifiers, regression tests and their fixtures. CI runs them. |
| `docs` | Reference pages. Start at [docs/README.md](docs/README.md). |

## Prerequisites

- Node and pnpm at the versions in `engines` and `packageManager` in [package.json](package.json). [Corepack](https://nodejs.org/api/corepack.html) installs the right pnpm for you.
- For the mobile app: Xcode or Android Studio, and a development build. The app does not run in Expo Go.
- For Edge Functions: the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) and [Deno](https://deno.com).

## Quick start

Run every command from the repository root.

1. Install dependencies. The install also applies the native patches described in [CONTRIBUTING.md](CONTRIBUTING.md#patches).

   ```bash
   corepack enable
   pnpm install
   ```

2. Set up environment variables. The repository ships two templates:

   ```bash
   cp apps/web-vite/.env.example apps/web-vite/.env
   cp apps/mobile/supabase/functions/.env.example apps/mobile/supabase/functions/.env.local
   ```

   `apps/web` and `apps/mobile` have no template. The site reads the names listed in [docs/release/vercel-deployment.md](docs/release/vercel-deployment.md). The app reads the names under `env` in `apps/mobile/eas.json`.

3. Run the site. It serves on `http://localhost:3000`.

   ```bash
   pnpm web
   ```

4. Run the app. This starts Metro for a development build.

   ```bash
   pnpm mobile
   ```

   Build and install the development build first with `pnpm mobile:ios` or `pnpm mobile:android`.

5. Run the checks. `pnpm check` runs lint, then typecheck, then the tests.

   ```bash
   pnpm check
   ```

## Where each kind of change goes

| You are changing | Edit |
| --- | --- |
| A screen or a feature | `packages/app/features/<feature>`. Add a `.web.tsx` or `.native.tsx` file where the platforms differ. |
| A component used by more than one feature | `packages/ui/src` |
| A route | `apps/mobile/app` for the app, `apps/web/src/app/(frontend)` for the site. Both import the screen from `packages/app`. |
| A primary navigation destination | `packages/app/lib/navigation/registry.ts`. See [docs/navigation.md](docs/navigation.md). |
| A database table, policy or function | A new file in `apps/mobile/supabase/migrations` |
| A server endpoint | `apps/mobile/supabase/functions/<name>`, with a `[functions.<name>]` block in `apps/mobile/supabase/config.toml` |
| An admin collection | `packages/cms/src/collections`, then a migration with `pnpm --filter web-vite migrate:create` |
| A colour, spacing or type token | `packages/app/lib/theme/tokens.ts` |
| Legal text | `legal/*.md`, then `pnpm sync-legal` |

[docs/code-standards.md](docs/code-standards.md) has the rules for feature layout, platform files and stores.

## How releases happen

No workflow in `.github/workflows` deploys. The workflows test; people release.

- **Site.** Vercel builds from the repository root using [vercel.json](vercel.json): `pnpm --filter web build`, output in `apps/web/.next`. A push that touches none of the paths in `ignoreCommand` skips the build. See [docs/release/vercel-deployment.md](docs/release/vercel-deployment.md).
- **App.** [EAS](https://docs.expo.dev/eas/) builds from `apps/mobile/eas.json`, which defines the `development`, `preview`, `apk` and `production` profiles. `pnpm --filter mobile build:ios` and `pnpm --filter mobile build:android` start a build. `pnpm --filter mobile update:preview` and `pnpm --filter mobile update:production` publish an over-the-air update to that channel. The runtime version is a fingerprint of the native project, so an update reaches only builds with matching native code.
- **Database and functions.** Migrations live in `apps/mobile/supabase/migrations` and functions in `apps/mobile/supabase/functions`. You apply and deploy them with the Supabase CLI. Run `pnpm verify:functions` before you deploy a function: it fails when a function has no `verify_jwt` entry in `config.toml`, which would make the gateway reject every Better Auth caller.
- **Admin schema.** Payload writes only to the `payload` schema, and schema sync is off unless `PAYLOAD_PUSH=true`. Run `pnpm --filter web-vite migrate` to apply its migrations.

The release gate that guards all of this is described in [docs/release/release-regression-gate.md](docs/release/release-regression-gate.md).

## Documentation

- [docs/README.md](docs/README.md) is the index of every reference page.
- [docs/architecture/overview.md](docs/architecture/overview.md) explains how the clients, the site, the functions and the database fit together.
- [CONTRIBUTING.md](CONTRIBUTING.md) covers branches, checks, patches and dependency holds.

## License

See [LICENSE](LICENSE).
