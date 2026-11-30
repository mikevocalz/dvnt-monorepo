# AI Studio research

## Product shape

AI Studio is an operations surface for editorial staff, not a chatbot. The densest tasks are account health checks, human review, source rights checks, schedule inspection, budget control and audit review.

## Repository findings

- Better Auth sessions are validated server-side through `public.session` and `public.users.auth_id`, following `apps/web/src/lib/verifyAppUser.ts` and the Payload strategy in `packages/cms/src/auth/betterAuthStrategy.ts`.
- Better Auth does not carry editorial roles in this repo. The existing application staff roles are `Super-Admin`, `Admin`, `Moderator` and `Basic` in `packages/cms/src/collections/Members.ts`.
- The editorial migration draft defines `editorial_accounts`, content, jobs, sources, templates, media, budgets, approvals and audit tables. It does not define `editorial_system_settings` or `editorial_editor_grants`, even though the system design names them.
- The migration seeds eight accounts: Cosmic, Wire, Legacy, Unseen, Multiverse, Culture, Escapes and After Dark. They start paused with production publishing disabled.
- Editorial tables revoke browser access. Reads and writes in the studio therefore use a server-only Postgres connection after application authorization.
- The design language already defines near-black surfaces, blue and purple accents, glass cards, rounded controls and branded focus treatment in `apps/web/src/app/(frontend)/styles/dvnt-theme.css`.

## Authorization decision

Because `editorial_editor_grants` is absent from the current migration, the implementation uses `public.users.role` as the bootstrap staff matrix:

- `Super-Admin`: read, review, configure, production
- `Admin`: read, review, configure
- `Moderator`: read, review
- every other role: no studio access

The decision is encoded beside the capability types in `apps/web/src/lib/ai-studio/types.ts`.

## Data honesty

Local databases may not have the editorial migration. Pages query real tables only. A missing table renders an unavailable state, and an installed table with no rows renders an empty state. No substitute editorial rows are invented.
