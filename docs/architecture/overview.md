# Architecture overview

This page maps what runs where. Each claim names the file that shows it. For which thread or runtime a workload belongs on inside a client, read [runtime-topology.md](./runtime-topology.md).

## Topology

```text
 Expo app (iOS, Android)          Next.js site (browser)
 apps/mobile                      apps/web
        \                            /
         \--- shared screens: packages/app, packages/ui ---/
                          |
        Supabase Edge Functions (Deno)      Payload admin + console
        apps/mobile/supabase/functions      apps/web (packages/cms)
                          |                          |
                Postgres: schema `public`     Postgres: schema `payload`
                          (one Supabase database)
        Third parties: Stripe, RevenueCat, Fishjam, Bunny, Resend, Sentry
```

## Clients

- **The app** is an Expo Router project. Each file under `apps/mobile/app` re-exports a screen from `packages/app/features/routes/screens`, for example `apps/mobile/app/(protected)/(tabs)/events.tsx`.
- **The site** is a Next.js App Router project. Pages under `apps/web/src/app/(frontend)` load the same feature screens from `packages/app`, client-side, for example `apps/web/src/app/(frontend)/events/page.tsx`.
- **Platform differences** live in `.web.tsx` and `.native.tsx` files next to the shared code. [code-standards.md](../code-standards.md) defines the pattern.
- **Navigation** is one registry that every shell reads. See [navigation.md](../navigation.md).
- **Watch companions** are a watchOS target in `apps/mobile/targets/watch` and a Wear OS module in `apps/mobile/wear`. See [watch/app-fit.md](../watch/app-fit.md).

## The site and the admin

`apps/web` serves three things from one deployment:

| Route group | Serves |
| --- | --- |
| `src/app/(frontend)` | Member routes, the marketing pages and the blog |
| `src/app/(payload)` | The Payload admin at `/admin` and its REST API at `/payload-api` |
| `src/app/(console)` | The staff moderation console at `/console` |

The Payload config and collections live in `packages/cms/src/payload.config.ts`. `apps/web-vite/src/payload.config.ts` re-exports that config so the Payload CLI can run migrations from an ESM project; it serves nothing.

`apps/web/src/middleware.ts` routes the blog host separately from the app origin and sends staff to the right login. It reads cookies as a routing hint only; Payload verifies the session.

## Edge Functions

Every server endpoint the clients call is a Deno function under `apps/mobile/supabase/functions/<name>`. Shared code is in `apps/mobile/supabase/functions/_shared`.

- The site reaches functions through same-origin rewrites in `apps/web/next.config.ts`: `/api/auth/*` goes to the auth function and `/api/fn/*` goes to `/functions/v1/*`.
- `apps/mobile/supabase/config.toml` sets `verify_jwt = false` per function. Members authenticate with Better Auth tokens, not Supabase JWTs, so a function without an entry rejects every caller at the gateway. `scripts/verify-edge-functions.mjs` fails when an entry is missing.
- Functions verify the caller themselves through `apps/mobile/supabase/functions/_shared/verify-session.ts`.

## Database

One Supabase Postgres database holds two schemas.

| Schema | Owner | Changed by |
| --- | --- | --- |
| `public` | The app: profiles, posts, events, tickets, orders, rooms, and the Better Auth tables | SQL files in `apps/mobile/supabase/migrations` |
| `payload` | The admin: staff users, moderation records, blog posts | Payload migrations, run with `pnpm --filter web-vite migrate` |

`packages/cms/src/payload.config.ts` sets `schemaName: 'payload'`, and `push` is on only when `PAYLOAD_PUSH=true`. Payload therefore stays out of `public`, and its schema changes through reviewed migrations.

Scheduled work runs in the database with `pg_cron`. The [runbooks](../README.md#ship) describe each job.

## Authentication

[packages/cms/docs/auth-contract.md](../../packages/cms/docs/auth-contract.md) is the reference. In short:

- Better Auth issues every member session. It runs inside the `auth` Edge Function (`apps/mobile/supabase/functions/auth/index.ts`).
- `mint-supabase-jwt` turns a valid Better Auth session into a short-lived Supabase JWT, so PostgREST and Realtime treat the caller as `authenticated` (`apps/mobile/supabase/functions/mint-supabase-jwt/index.ts`). `packages/supabase/src/bridge-transport.ts` attaches that token on both platforms.
- Payload issues staff sessions for the admin and the console.
- The clients are `packages/auth/src/client.native.ts` and `packages/auth/src/client.web.ts`.

## Payments

Two rails write to one entitlement table, so a member who subscribes on the web is entitled in the app without a second purchase. [engineering-contract.md](../engineering-contract.md) states the invariants and [payments/entitlement-model.md](../payments/entitlement-model.md) the schema.

| Rail | Where | Entry point |
| --- | --- | --- |
| Stripe, memberships on the web | Checkout Sessions in subscription mode | `apps/mobile/supabase/functions/membership-checkout/index.ts` |
| Stripe, tickets | Checkout Sessions on the web, PaymentSheet in the app; the webhook issues tickets | `apps/mobile/supabase/functions/stripe-webhook/index.ts` |
| Stripe Connect, organizer payouts | Express accounts | `apps/mobile/supabase/functions/organizer-connect/index.ts` |
| RevenueCat, memberships in the app | App Store and Play purchases; the webhook writes the same `membership_subscriptions` table | `apps/mobile/supabase/functions/revenuecat-webhook/index.ts` |

The decisions behind the charge model are in [ADR 005](../adr/005-charge-settlement-model.md), [ADR 006](../adr/006-promoter-accounts.md) and [ADR 007](../adr/007-promoter-payout-policy.md).

## Realtime and video

- **Realtime data** (chat, presence, typing) uses Supabase Realtime channels from `packages/app/lib/supabase/realtime.ts`. `packages/supabase/src/realtime-auth.ts` authenticates the socket before any private subscription opens.
- **Sneaky Lynk rooms and calls** use Fishjam. `video_join_room` checks room access and mints the media token (`apps/mobile/supabase/functions/video_join_room/index.ts`). Personal calls are created by `call_create` with a four-person limit (`apps/mobile/supabase/functions/call_create/index.ts`).
- **Media over QUIC** tokens for live rooms come from `apps/mobile/supabase/functions/lynk-moq-token/index.ts`. [lynk/moq-transport.md](../lynk/moq-transport.md) records the role model.
- **WebRTC signaling ingress.** `infra/lynk-rtc-ingress/worker.mjs` is a Cloudflare Worker that forwards the browser's signaling socket to Fishjam for networks that block the provider's hostname.

## Media and email

- Uploads go through the `media-upload` function to Bunny CDN; storage credentials stay on the server (`apps/mobile/supabase/functions/media-upload/index.ts`). [ADR 001](../adr/001-video-upload-preparation-and-transport.md) covers video preparation.
- Transactional email is sent with Resend from templates in `apps/mobile/supabase/functions/_shared/email`.

## Observability

`packages/observability` wraps Sentry for both clients and redacts sensitive fields before anything is sent. See [observability/sentry-budget.md](../observability/sentry-budget.md) and [observability/operational-patterns.md](../observability/operational-patterns.md).
