# apps/web

The DVNT Next.js site. One deployment serves the member routes, the blog, the Payload admin and the staff console.

Run these from the repository root.

```bash
pnpm web          # dev server on http://localhost:3000
pnpm web:build    # production build
pnpm web:start    # serve the production build
```

## Layout

| Path | Contents |
| --- | --- |
| `src/app/(frontend)/` | Member routes, marketing pages and the blog. Pages load screens from `packages/app`. |
| `src/app/(payload)/` | The Payload admin at `/admin`. The config comes from `packages/cms`. |
| `src/app/(console)/` | The staff console at `/console`. |
| `src/middleware.ts` | Host routing for the blog and login redirects for staff. |
| `next.config.ts` | React Native Web aliasing, and the rewrites that proxy `/api/auth/*` and `/api/fn/*` to the Edge Functions. |
| `e2e/`, `playwright.config.ts` | Playwright tests. |
| `vercel.json` | Region and headers. The build settings are in the root `vercel.json`. |

Deployment is described in [docs/release/vercel-deployment.md](../../docs/release/vercel-deployment.md).
