// src/auth/betterAuthStrategy.ts
// Payload custom auth strategy that TRUSTS the app's Better Auth session, so an
// app user with a staff role (Super-Admin / Admin / Moderator) lands in /admin
// without a second login. The web app proxies /api/auth through the same origin,
// so the `__Secure-better-auth.session_token` cookie is first-party here.
//
// Flow: read the cookie → validate against public.session → look up
// public.users.role and the Better Auth account's ban/verification state → if
// staff, find/auto-provision the matching admin-users record and authenticate
// as it. Any failure returns null so the built-in local (email+password)
// strategy still applies — this NEVER blocks normal login.
//
// NOT in this strategy (honest scope): it does not check payload.members
// moderation status, and it does not revoke an existing Payload session when
// an account is banned later — only new SSO authentications are refused.
//
// STOP-THE-LINE CHECKS:
//  - No tracked migration creates public."user" or public.users, so
//    "user".banned and users.banned_at are known only from SQL that references
//    them. They are read through to_jsonb(), which yields NULL for a missing
//    column instead of failing the statement; a missing "emailVerified" then
//    reads as unverified. Sign-in cannot crash on schema drift.
import type { AuthStrategy } from 'payload'
import type { AdminUser } from '../payload-types'
import { forceSuperAdminByEmail } from '../access/roles'
import { pgTextIsTrue, resolveStaffSsoRole } from '../access/policy'
import { randomSeatPassword } from '../utilities/secrets'
import { appPool, readBetterAuthSession } from './betterAuthSession'

const isPinnedEmail = (email: string): boolean => Boolean(forceSuperAdminByEmail(email))

export const betterAuthStrategy: AuthStrategy = {
  name: 'better-auth-session',
  authenticate: async ({ headers, payload }) => {
    try {
      const s = await readBetterAuthSession(headers.get('cookie'))
      if (!s) return { user: null }
      const p = await appPool()
      if (!p) return { user: null }

      const ur = await p.query(
        `select u.id, u.email, u.username, u.role,
                to_jsonb(u)->>'banned_at' as banned_at,
                a.email as auth_email,
                to_jsonb(a)->>'emailVerified' as email_verified,
                to_jsonb(a)->>'banned' as auth_banned
           from public.users u
           left join public."user" a on a.id = u.auth_id
          where u.auth_id = $1 limit 1`,
        [s.userId],
      )
      const u = ur.rows[0]
      if (!u?.email) return { user: null }

      const cmsRole = resolveStaffSsoRole(
        {
          profileEmail: u.email,
          authEmail: u.auth_email,
          emailVerified: pgTextIsTrue(u.email_verified),
          banned: Boolean(u.banned_at) || pgTextIsTrue(u.auth_banned),
          appRole: u.role,
        },
        isPinnedEmail,
      )
      if (!cmsRole) return { user: null } // not staff, banned, or an unproven pinned address

      const found = await payload.find({
        collection: 'admin-users',
        where: { email: { equals: u.email } },
        limit: 1,
        overrideAccess: true,
      })
      let adminUser: AdminUser | undefined = found.docs[0]
      if (!adminUser) {
        adminUser = await payload.create({
          collection: 'admin-users',
          data: { email: u.email, name: u.username || u.email, role: cmsRole, password: randomSeatPassword() },
          overrideAccess: true,
        })
      } else if (adminUser.role !== cmsRole) {
        adminUser = await payload.update({
          collection: 'admin-users',
          id: adminUser.id,
          data: { role: cmsRole },
          overrideAccess: true,
        })
      }

      return { user: { ...adminUser, collection: 'admin-users' } }
    } catch (e) {
      payload?.logger?.error?.(`[sso] better-auth strategy error: ${e instanceof Error ? e.message : String(e)}`)
      return { user: null }
    }
  },
}
