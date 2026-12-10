# DVNT identity contract

This document describes identity as the code implements it. Paths are relative to the repository root. Each statement cites the file and line it rests on. Citations of the form `starter:` refer to the `universal-spatial-starter` repository, and `node_modules/` citations refer to the installed dependency.

## 1. Who issues sessions

There are two session issuers.

**Better Auth issues every member session.** It runs inside the `auth` Supabase Edge function, which calls itself the only auth server for the app (`apps/mobile/supabase/functions/auth/index.ts:4`). It is constructed over a `pg` pool with base path `/api/auth` (`apps/mobile/supabase/functions/auth/index.ts:198-202`). Its plugins are `expo`, `username` and `magicLink` (`apps/mobile/supabase/functions/auth/index.ts:237-242`). Sessions last 30 days (`apps/mobile/supabase/functions/auth/index.ts:504`). Email and password sign-in does not require a verified email (`apps/mobile/supabase/functions/auth/index.ts:317`). Magic-link, Google and Apple sign-in cannot create accounts (`apps/mobile/supabase/functions/auth/index.ts:249`, `:275`, `:294`). Google and Apple are trusted providers for account linking (`apps/mobile/supabase/functions/auth/index.ts:508-510`).

The web app reaches the function through a same-origin proxy: Next rewrites `/api/auth/:path*` to the function (`apps/web/next.config.ts:185`), so the session cookie is first-party on the web origin.

**Payload issues console sessions for the `admin-users` collection.** That collection is the admin user collection (`packages/cms/src/payload.config.ts:74`) and keeps Payload's local email and password strategy alongside one custom strategy (`packages/cms/src/collections/AdminUsers.ts:16-18`). Payload's REST API is mounted at `/payload-api` (`packages/cms/src/payload.config.ts:130`). Payload refuses to initialise without a signing secret (`node_modules/payload/dist/index.js:317-318`); a blank `PAYLOAD_SECRET` is passed to it as an empty string so that check applies (`packages/cms/src/utilities/secrets.ts:37-39`, `packages/cms/src/payload.config.ts:163`).

**A third token is derived, not issued independently.** `mint-supabase-jwt` validates a Better Auth session and signs a one-hour Supabase JWT with role `authenticated` and `sub` set to the Better Auth user id (`apps/mobile/supabase/functions/mint-supabase-jwt/index.ts:45`, `:114`, `:131-133`). Row-level security reads that claim (`apps/mobile/supabase/migrations/20261011203000_legacy_adult_access.sql:49`).

## 2. The three id spaces

| Id | Where it lives | Type | Used as |
| --- | --- | --- | --- |
| Better Auth user id | `public."user".id`, `public.session."userId"` | text | JWT `sub`; `public.users.auth_id` |
| App profile id | `public.users.id` | integer | `payload.members.app_user_id` (as text); app foreign keys |
| Console seat | `payload.admin_users` | serial id, matched by email | Payload session subject |

**Better Auth text id.** Better Auth's tables are singular with camelCase columns: the function reads `"email"` and `"emailVerified"` from `"user"` by `"id"` (`apps/mobile/supabase/functions/auth/index.ts:429`), and the console reads `"userId"` and `"expiresAt"` from `public.session` (`packages/cms/src/auth/betterAuthSession.ts:32`). The id is passed as text in SQL (`apps/mobile/supabase/migrations/20261011203000_legacy_adult_access.sql:15`) and becomes the JWT `sub` (`apps/mobile/supabase/functions/mint-supabase-jwt/index.ts:133`).

**Numeric `public.users.id`.** The app profile row links to the Better Auth user through `auth_id` (`apps/mobile/supabase/migrations/20261011203000_legacy_adult_access.sql:20-21`). Console write-backs address the row by its numeric id (`packages/cms/src/collections/hooks/role.ts:160`), and the mirror stores that id as text in `members.appUserId` (`packages/cms/src/endpoints/appData.ts:376`, `:382`).

**`admin_users`, keyed by email.** The collection is stored as `admin_users` (`packages/cms/src/collections/AdminUsers.ts:12`) in the `payload` schema (`packages/cms/src/payload.config.ts:155`). Nothing in the row refers to a Better Auth id or a `public.users.id`: the bridge finds the seat by email (`packages/cms/src/auth/betterAuthStrategy.ts:67-72`), and so do the role hook (`packages/cms/src/collections/hooks/role.ts:179-181`) and the promote endpoint (`packages/cms/src/endpoints/appData.ts:289-291`).

## 3. Which component owns each write

| Data | Writer | Citation |
| --- | --- | --- |
| `public."user"`, `public.session`, `public.account` | Better Auth in the `auth` function | `apps/mobile/supabase/functions/auth/index.ts:198-199` |
| `public.users` row creation, and `auth_id` linking | `auth-sync` function | `apps/mobile/supabase/functions/auth-sync/index.ts:337-338`, `:271-275` |
| `public.users.role` | Members role hook; promote endpoint | `packages/cms/src/collections/hooks/role.ts:157-160`; `packages/cms/src/endpoints/appData.ts:282` |
| `public.users` profile columns and avatar | Members profile and avatar hooks | `packages/cms/src/collections/hooks/role.ts:124`, `:68-70` |
| `payload.members` | App sync endpoint (mirror of `public.users`) | `packages/cms/src/endpoints/appData.ts:399`, `:404-408` |
| `payload.admin_users` | SSO strategy; Members role hook; promote endpoint; a super admin in the admin UI | `packages/cms/src/auth/betterAuthStrategy.ts:75-86`; `packages/cms/src/collections/hooks/role.ts:185-195`; `packages/cms/src/endpoints/appData.ts:292-302`; `packages/cms/src/collections/AdminUsers.ts:21-23` |
| Supabase JWT | `mint-supabase-jwt` | `apps/mobile/supabase/functions/mint-supabase-jwt/index.ts:131-133` |

`auth-sync` links an existing unlinked `public.users` row to a Better Auth account by email only when Better Auth reports that email as verified (`apps/mobile/supabase/functions/auth-sync/index.ts:262-266`), and never replaces an existing link (`apps/mobile/supabase/functions/auth-sync/index.ts:257-259`).

The app sync skips the role and profile write-back hooks by setting `skipRoleWriteBack` (`packages/cms/src/endpoints/appData.ts:399`, `:408`; `packages/cms/src/collections/hooks/role.ts:143`). It never overwrites a member's moderation status on update; status is set only when the mirror row is created (`packages/cms/src/endpoints/appData.ts:396-399`, `:406`).

Rules on console-side writes:

- A member's `email` and `appUserId` can be changed only by a super admin (`packages/cms/src/collections/Members.ts:60`, `:102`). The role field is editable by admin and above (`packages/cms/src/collections/Members.ts:71`).
- Granting or removing the `Super-Admin` member role requires a super admin or trusted server code (`packages/cms/src/collections/Members.ts:42-52`, `packages/cms/src/access/policy.ts:71-79`).
- A console seat is reconciled from a member row only when the member's role changed (`packages/cms/src/collections/hooks/role.ts:174`, `packages/cms/src/access/policy.ts:86-88`).
- A seat's `email` and `role` can be changed only by a super admin or trusted server code (`packages/cms/src/collections/AdminUsers.ts:43-55`, `:70`, `:85`; `packages/cms/src/access/policy.ts:58-67`).
- "Trusted server code" means a Local API call with no user; an HTTP request with no user is anonymous (`packages/cms/src/access/policy.ts:30-33`).
- Seat passwords created by code are 32 random bytes (`packages/cms/src/utilities/secrets.ts:9-11`). The legacy `public.users` password hash is not copied into a seat (`packages/cms/src/endpoints/appData.ts:231-236`).

## 4. The staff bridge

The bridge is the custom Payload strategy `better-auth-session` (`packages/cms/src/auth/betterAuthStrategy.ts:32-33`). On each request it:

1. Reads the Better Auth session cookie, under either supported name, and looks the token up in `public.session`, rejecting expired rows (`packages/cms/src/auth/betterAuthSession.ts:18`, `:32`, `:47`).
2. Loads the `public.users` row whose `auth_id` is the session's user id, joined to the Better Auth `"user"` row (`packages/cms/src/auth/betterAuthStrategy.ts:41-51`).
3. Resolves a console role from those facts (`packages/cms/src/auth/betterAuthStrategy.ts:55-65`).
4. Finds the seat by email, creates it if missing, or updates its role if it differs (`packages/cms/src/auth/betterAuthStrategy.ts:67-86`).
5. Returns the seat as the authenticated Payload user (`packages/cms/src/auth/betterAuthStrategy.ts:89`).

Role resolution (`packages/cms/src/access/policy.ts:115-126`):

- A banned account gets no role (`packages/cms/src/access/policy.ts:119`). Banned means `public.users.banned_at` is set or `"user".banned` is true (`packages/cms/src/auth/betterAuthStrategy.ts:60`).
- An app role of `Super-Admin`, `Admin` or `Moderator` maps to `super_admin`, `admin` or `moderator`; any other role maps to no access (`packages/cms/src/access/policy.ts:90-94`, `:120-121`).
- Three email addresses are pinned to super admin (`packages/cms/src/access/roles.ts:11`). The pin applies only when Better Auth has verified that same address (`packages/cms/src/access/policy.ts:122-123`).
- An account that holds a pinned address without verification is admitted only if its app role is already `Super-Admin`; otherwise it is refused (`packages/cms/src/access/policy.ts:124`).

The ban and verification columns are read through `to_jsonb()`, so a missing column reads as null rather than failing the query (`packages/cms/src/auth/betterAuthStrategy.ts:43-46`); a null verification flag counts as unverified (`packages/cms/src/access/policy.ts:128-130`).

Any error in the strategy returns no user, which leaves Payload's local strategy to decide (`packages/cms/src/auth/betterAuthStrategy.ts:90-93`).

The bridge does not consult `payload.members.status`, and it does not end a Payload session that already exists when an account is banned later (`packages/cms/src/auth/betterAuthStrategy.ts:13-15`).

## 5. Staff recovery (break-glass local login)

Local email and password login on `admin-users` stays enabled (`packages/cms/src/collections/AdminUsers.ts:13-18`). The login page presents the app sign-in first and describes the form as being for emergency legacy accounts (`packages/cms/src/components/BeforeLogin.tsx:22-40`).

The local form is reached at `/admin/login?local=1`. The middleware does not redirect that URL to the app login (`apps/web/src/middleware.ts:76`), and the admin page skips the SSO entry check for it (`packages/app/lib/auth/admin-entry.ts:5`, `:11`; `apps/web/src/app/(payload)/admin/[[...segments]]/page.tsx:33`). A request that already carries a Payload session cookie is not redirected either (`apps/web/src/middleware.ts:78`).

A seat created by code has a random password that nobody knows (`packages/cms/src/auth/betterAuthStrategy.ts:77`, `packages/cms/src/collections/hooks/role.ts:189`, `packages/cms/src/endpoints/appData.ts:300`). Its holder gets a usable local password through Payload's forgot-password flow, which updates only the reset token on the seat (`node_modules/payload/dist/auth/operations/forgotPassword.js:79-86`).

Payload's first-register endpoint creates the first `admin-users` row with access checks overridden (`node_modules/payload/dist/auth/operations/registerFirstUser.js:37-42`). It is refused unless `PAYLOAD_ALLOW_FIRST_REGISTER` is exactly `true` (`packages/cms/src/collections/AdminUsers.ts:29-41`, `packages/cms/src/access/policy.ts:40-43`). With the flag unset, the first seat on an empty table is created by the bridge when a staff member signs in (`packages/cms/src/auth/betterAuthStrategy.ts:75-79`) or by the seed script (`apps/web-vite/scripts/seed-admins.ts:39-43`).

## 6. Status codes: role denied versus invalid credentials

| Situation | Response | Citation |
| --- | --- | --- |
| Wrong email or password on Better Auth sign-in | 401 `INVALID_EMAIL_OR_PASSWORD` | `node_modules/better-auth/dist/api/routes/sign-in.mjs:291`, `:297` |
| Wrong email or password on Payload local login | 401 | `node_modules/payload/dist/errors/AuthenticationError.js:4-7` |
| Missing, unknown or expired session at `mint-supabase-jwt` | 401 `Unauthorized` | `apps/mobile/supabase/functions/mint-supabase-jwt/index.ts:114-121` |
| Valid app session, account is not staff (or is banned, or holds an unproven pinned address) | No Payload user: the strategy returns `user: null`, and `/payload-api/admin-users/me` answers with `user: null` | `packages/cms/src/auth/betterAuthStrategy.ts:65`; `scripts/fixtures/admin-session/integration.ts:157` |
| Same, on an `/admin` page | No redirect to app login; Payload's own denial is shown | `packages/app/lib/auth/admin-entry.ts:25-27` |
| No session of either kind on an `/admin` page | Redirect to `/auth/login` with `returnTo` | `apps/web/src/middleware.ts:84-87` |
| Signed-in staff calling a custom endpoint above their role | 403 `Forbidden` | `packages/cms/src/endpoints/appData.ts:193-194`, `:248-249`, `:542-543` |
| No user on a custom endpoint | 403 `Forbidden` (the same body as a role denial) | `packages/cms/src/endpoints/appData.ts:53`, `:109`, `:157` |
| Staff changing a seat's email or role, or the `Super-Admin` member role, without being super admin | 403 | `packages/cms/src/collections/AdminUsers.ts:52`; `packages/cms/src/collections/Members.ts:49`; `node_modules/payload/dist/errors/Forbidden.js:4-7` |
| Anonymous first-register without the flag | 403 | `packages/cms/src/collections/AdminUsers.ts:38` |
| Sync endpoint without a matching `x-sync-key` and without a super admin | 403 | `packages/cms/src/endpoints/appData.ts:350-352` |
| Unhandled error in the `auth` function | 500 with a fixed message; the detail is logged | `apps/mobile/supabase/functions/auth/index.ts:701-708` |

The custom endpoints do not distinguish "not signed in" from "signed in without the role": both are 403 (`packages/cms/src/endpoints/appData.ts:53`, `:193-194`).

## 7. Browser origins

The `auth` function answers credentialed CORS only for allowlisted origins; any other origin receives no `Access-Control-Allow-Origin` header (`apps/mobile/supabase/functions/_shared/cors-origin.ts:101-112`, `:118-128`). The allowlist is the first-party web origins (`apps/mobile/supabase/functions/_shared/email-link.ts:12-19`), the origins in `WEB_TRUSTED_ORIGINS`, and the app schemes (`apps/mobile/supabase/functions/_shared/cors-origin.ts:24`, `:63-75`). Vercel preview hosts are allowed only when `WEB_PREVIEW_ORIGIN_SUFFIX` holds a suffix of three or more labels (`apps/mobile/supabase/functions/_shared/cors-origin.ts:53-60`). Better Auth's `trustedOrigins` uses the same suffix for its preview pattern (`apps/mobile/supabase/functions/auth/index.ts:227`, `apps/mobile/supabase/functions/_shared/cors-origin.ts:135-138`).

The health route returns `{ ok }` and nothing else (`apps/mobile/supabase/functions/auth/index.ts:559`).

## 8. Adopting the starter's payload-better-auth plugin

The starter runs Better Auth inside Payload through `@delmaredigital/payload-better-auth`: Better Auth's database is the plugin's Payload adapter (`starter:packages/payload/src/payload.config.ts:261`), and the plugin generates Payload collections for Better Auth's models (`starter:packages/payload/src/payload.config.ts:218-228`).

The plugin cannot adopt DVNT's existing tables as they are. The reasons are structural:

1. **Serial ids versus text ids.** The starter configures Better Auth to use serial integer ids because Payload's Postgres ids are serial (`starter:packages/payload/src/auth/options.ts:184-185`), and its tables have `"id" serial` with an integer `"user_id"` (`starter:packages/payload/src/migrations/20261129_154419_initial.ts:87`, `:92`). DVNT's Better Auth ids are text, and that text is the JWT `sub` that row-level security compares against (`apps/mobile/supabase/functions/mint-supabase-jwt/index.ts:133`, `apps/mobile/supabase/migrations/20261011203000_legacy_adult_access.sql:49`). Changing the id type would change every `sub`.
2. **`payload` schema versus `public`.** The starter's auth tables are created in the `payload` schema (`starter:packages/payload/src/payload.config.ts:273`, `starter:packages/payload/src/migrations/20261129_154419_initial.ts:86`). DVNT's are in `public` (`packages/cms/src/auth/betterAuthSession.ts:32`), and tracked SQL joins them there (`apps/mobile/supabase/migrations/20261011203000_legacy_adult_access.sql:21`).
3. **Plural snake_case versus singular camelCase.** The starter's tables are `users`, `sessions`, `accounts` and `verifications` with columns such as `email_verified` and `expires_at` (`starter:packages/payload/src/migrations/20261129_154419_initial.ts:7-10`, `:86-88`, `:97`, `:113`). DVNT's are `"user"`, `session` and `"account"` with `"emailVerified"`, `"expiresAt"` and `"userId"` (`apps/mobile/supabase/functions/auth/index.ts:429`, `:470`; `packages/cms/src/auth/betterAuthSession.ts:32`).
4. **`users` as the auth collection versus `admin-users`.** In the starter the Better Auth user model is the Payload `users` collection, which is also the admin user collection, with the local strategy disabled (`starter:packages/payload/src/collections/Users.ts:90-93`, `starter:packages/payload/src/payload.config.ts:88`). In DVNT the admin collection is `admin-users`, separate from members, with local login kept for recovery (`packages/cms/src/payload.config.ts:74`, `packages/cms/src/collections/AdminUsers.ts:13-18`). DVNT's `public.users` is the app profile table with an integer id, not a Better Auth model (`packages/cms/src/collections/hooks/role.ts:157-160`).
5. **Base path `/payload-api/auth` versus `/api/auth`.** The starter mounts Better Auth under Payload's API route (`starter:packages/payload/src/auth/options.ts:24-26`, `:170`). DVNT's Better Auth base path is `/api/auth` (`apps/mobile/supabase/functions/auth/index.ts:202`), the web proxy forwards that path (`apps/web/next.config.ts:185`), and Google's registered redirect URI uses it (`apps/mobile/supabase/functions/auth/index.ts:285-287`).

**The adapter path.** Adopt the plugin's ideas without moving data:

- Keep Better Auth on the `pg` adapter over the `public` tables, with ids unchanged (`apps/mobile/supabase/functions/auth/index.ts:198-199`).
- Add an `auth_id` column to `admin_users` holding the Better Auth user id, and match the seat on it instead of on email. Today the match is by email in three places (`packages/cms/src/auth/betterAuthStrategy.ts:67-72`, `packages/cms/src/collections/hooks/role.ts:179-181`, `packages/cms/src/endpoints/appData.ts:289-291`). This needs a Payload migration, because schema push is off (`packages/cms/src/payload.config.ts:152`).
- Keep `mint-supabase-jwt` as the source of the RLS token, so `sub` stays the Better Auth text id (`apps/mobile/supabase/functions/mint-supabase-jwt/index.ts:131-133`).

## 9. Facts that need a live database to settle

No tracked migration creates `public."user"` or `public.users`; the columns below are known only from SQL and code that reference them.

1. Whether `public."user".banned` exists. It is referenced in tracked SQL (`apps/mobile/supabase/migrations/20261011203000_legacy_adult_access.sql:23`) and listed as a private column (`apps/mobile/supabase/migrations/20261003150400_users_contact_columns_private.sql:48`), but the `auth` function registers no plugin that would create it (`apps/mobile/supabase/functions/auth/index.ts:237-242`).
2. Whether `public.users.banned_at` exists. It is read directly by the sync (`packages/cms/src/endpoints/appData.ts:367`) and by tracked SQL (`apps/mobile/supabase/migrations/20261011203000_legacy_adult_access.sql:23`), while later migrations read it defensively through `to_jsonb` (`apps/mobile/supabase/migrations/20261109114000_post_follow_read_gate.sql:143`).
3. Whether the Better Auth accounts for the three pinned addresses have `"emailVerified" = true`. If not, each keeps console access through SSO only while its `public.users.role` is `Super-Admin` (`packages/cms/src/access/policy.ts:122-124`). A tracked migration records that most accounts were unverified at the time it was written (`apps/mobile/supabase/migrations/20260917000000_verification_email_backfill.sql:6`).
4. Whether `public.users.email` equals `public."user".email` for those three accounts. The pin requires the two to match (`packages/cms/src/access/policy.ts:122`).
5. Which `payload.admin_users` rows carry a `hash` and `salt` copied from `public.users` by the earlier promote path. New promotions no longer copy them (`packages/cms/src/endpoints/appData.ts:231-236`), but rows written before keep the copied password until it is rotated.
6. Whether `payload.admin_users` is empty in any environment. First-register is refused by default (`packages/cms/src/collections/AdminUsers.ts:29-41`), so an empty table is filled by SSO or the seed script.
7. Whether Better Auth rate limiting is active in the deployed function. The function sets no `rateLimit` option (`apps/mobile/supabase/functions/auth/index.ts:198-513`), and the default enables it only when Better Auth detects production (`node_modules/better-auth/dist/context/create-context.mjs:171`).
8. Whether `APP_SYNC_KEY` is set where the console runs. Without it only a super admin can run the sync (`packages/cms/src/endpoints/appData.ts:349-352`, `packages/cms/src/utilities/secrets.ts:19-20`).
9. Which Vercel preview origins sign in today. They stop being trusted until `WEB_PREVIEW_ORIGIN_SUFFIX` is set (`apps/mobile/supabase/functions/auth/index.ts:227`).
