# Deploy the site to Vercel

One Vercel project serves the site. It builds `apps/web`, which contains the member routes, the blog, the Payload admin at `/admin` and the staff console at `/console`. `apps/web-vite` is not deployed: it has no `build` script and only runs the Payload CLI.

## Project settings

The settings live in two files. Change them there, not in the dashboard.

| Setting | Value | File |
| --- | --- | --- |
| Root directory | the repository root | — |
| Framework | `nextjs` | `vercel.json` |
| Install command | `pnpm install` | `vercel.json` |
| Build command | `pnpm --filter web build` | `vercel.json` |
| Output directory | `apps/web/.next` | `vercel.json` |
| Region | `iad1` | `apps/web/vercel.json` |

`ignoreCommand` in `vercel.json` skips the build when a push changes nothing under `apps/web`, `packages`, `pnpm-patches`, the lockfile, the workspace file, `package.json`, `vercel.json`, `.vercelignore` or the two build scripts it names. A docs-only push does not deploy.

`git.deploymentEnabled` turns deployments off for the branches it lists.

## Headers

`vercel.json` sets these on every response:

- `X-Content-Type-Options: nosniff` and `X-XSS-Protection: 1; mode=block`.
- `Cache-Control: no-store, max-age=0` on `/api/*`.
- `X-Frame-Options: DENY` on every path except `tickets/embed/` and `embed/tickets/`, which organizers embed in their own sites.

## Environment variables

Set these in the Vercel project. Never commit them; `.gitignore` excludes every `.env*` file except `.env.example`.

The site and the admin run in the same process, so the project needs both groups.

**Site**

```bash
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
EXPO_PUBLIC_AUTH_URL=
RESEND_API_KEY=
RESEND_FROM_EMAIL=
RESEND_AUDIENCE_ID=
```

**Admin (Payload)**

`apps/web-vite/.env.example` documents each of these.

```bash
PAYLOAD_SECRET=
DATABASE_URI=
APP_DATABASE_URL=
NEXT_PUBLIC_SERVER_URL=
FRONTEND_ORIGIN=
BLOG_ORIGIN=
PREVIEW_SECRET=
BAN_LIST_SALT=
COMMENT_SERVICE_TOKEN=
```

Media storage reads `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` in `packages/cms/src/payload.config.ts`.

### Which backend the site talks to

`packages/supabase/src/web-backend.cjs` resolves the backend at build time.

- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` take precedence over the `EXPO_PUBLIC_` pair. Set the URL and the key together.
- A blank or malformed explicit value fails the build. Only an absent value falls back to the production default.
- Auth defaults to the resolved backend's `/functions/v1/auth`. `NEXT_PUBLIC_AUTH_URL` takes precedence over `EXPO_PUBLIC_AUTH_URL`. An auth URL on a different Supabase project is rejected.
- Never put a service-role key in a `NEXT_PUBLIC_` or `EXPO_PUBLIC_` variable.

A preview hostname does not isolate data by itself. The preview uses whichever backend these variables resolve to.

## After a deployment

1. Open `/feed` signed out and confirm events load.
2. Open `/admin` and sign in as staff.
3. Open `/blog` and confirm a post renders.

## When the build fails

- A message about a blank or malformed Supabase value: an explicit variable is set to an empty string. Remove it or give it a value.
- A missing `canvaskit.wasm` or scanner WASM file: the `postinstall` script in `apps/web/package.json` copies them into `apps/web/public`. Check that the install ran with scripts enabled.
