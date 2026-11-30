# AI Studio handoff

## Implemented surface

Routes under `apps/web/src/app/(frontend)/ai-studio`:

- `/ai-studio`
- `/ai-studio/accounts`
- `/ai-studio/accounts/[id]`
- `/ai-studio/create`
- `/ai-studio/queue`
- `/ai-studio/calendar`
- `/ai-studio/sources`
- `/ai-studio/templates`
- `/ai-studio/media`
- `/ai-studio/analytics`
- `/ai-studio/activity`
- `/ai-studio/settings`

## Server authorization

Every page calls `requireStudioAccess` before loading editorial data. Every server action also checks the required capability. The session token is read from Better Auth cookies and resolved against `public.session` and `public.users` server-side.

Capabilities:

- read: `Super-Admin`, `Admin`, `Moderator`
- review: `Super-Admin`, `Admin`, `Moderator`
- configure: `Super-Admin`, `Admin`
- production: `Super-Admin`

## Mutation coverage

Server actions in `actions.ts` cover:

- approve, reject and request changes for queue content
- account status, approval mode, cap, auto publish, sensitive review and disclosure text
- per-account production activation
- source enabled state
- manual draft creation
- budget creation and update
- global system setting toggles when the settings table exists

Every mutation writes `editorial_audit_log` in the same transaction where the schema permits it.

## Data boundary

Server-only modules are in `apps/web/src/lib/ai-studio/server.ts`, `data.ts` and `mutations.ts`. Client components do not import them. Source key values are never selected or returned; the UI receives only `key_present` booleans.

## Verification

- `node --test apps/web/src/lib/ai-studio/*.test.ts`: 17 passing tests
- `pnpm --filter web typecheck`: passed
- HTTP smoke check: all 12 routes returned 200 in a logged-out development session and rendered the server-side sign-in state

## Ownership note

No files under `apps/web/src/app/(frontend)/api/editorial`, `apps/web/src/lib/editorial`, `packages/editorial`, migrations, edge functions or package manifests were edited by the AI Studio workstream.
