// src/access/policy.ts
// Privilege decisions for staff identity, kept free of Payload and database
// imports so each rule is testable on its own.
//
// NOT in this module (honest scope): it does not read sessions, query a
// database or know which emails are pinned — callers pass those facts in.
//
// STOP-THE-LINE CHECKS:
//  - Payload's first-register runs `payload.create` with `overrideAccess: true`
//    and the HTTP request (payload/dist/auth/operations/registerFirstUser.js),
//    so collection and field access never see it; only a hook can refuse it.
//  - A Local API call made without a `req` gets `payloadAPI: 'local'` and a
//    null user (payload/dist/utilities/createLocalReq.js). An HTTP request is
//    'REST' or 'GraphQL' (payload/dist/utilities/createPayloadRequest.js).
//    If trusted server code starts forwarding the HTTP `req` into a seat
//    write, `isPrivilegedActor` will treat it as the signed-in user.

export type CmsRole = 'super_admin' | 'admin' | 'moderator'
export type PayloadApi = 'local' | 'REST' | 'GraphQL'

export interface Actor {
  user: { role?: string | null } | null | undefined
  payloadAPI: PayloadApi | undefined
}

/**
 * A super admin, or trusted server code. Server code reaches the Local API
 * with no user; an HTTP request with no user is an anonymous caller.
 */
export function isPrivilegedActor({ user, payloadAPI }: Actor): boolean {
  if (user) return user.role === 'super_admin'
  return payloadAPI === 'local'
}

/**
 * The only anonymous HTTP create that reaches an auth collection whose create
 * access needs a super admin is Payload's first-register. It stays refused
 * unless the operator opted in for a one-time bootstrap.
 */
export function firstRegisterRefused(actor: Actor, allowFlag: string | undefined): boolean {
  if (actor.user || actor.payloadAPI === 'local') return false
  return allowFlag !== 'true'
}

const sameEmail = (a: unknown, b: unknown): boolean =>
  String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()

export interface StaffIdentityChange {
  data: { email?: unknown; role?: unknown }
  original: { email?: unknown; role?: unknown } | null | undefined
}

/**
 * The seat's email decides who may sign in as it and whether it is pinned to
 * super admin, and its role is the privilege itself. Returns the first of the
 * two that a non-privileged actor is trying to change, or null.
 */
export function deniedStaffIdentityField(
  actor: Actor,
  { data, original }: StaffIdentityChange,
): 'email' | 'role' | null {
  if (isPrivilegedActor(actor)) return null
  if (data.email !== undefined && !sameEmail(data.email, original?.email)) return 'email'
  if (data.role !== undefined && data.role !== original?.role) return 'role'
  return null
}

const TOP_MEMBER_ROLE = 'Super-Admin'

/** Granting or removing the top app role is reserved for super admins. */
export function superAdminRoleChangeRefused(
  actor: Actor,
  nextRole: unknown,
  previousRole: unknown,
): boolean {
  if (nextRole === undefined || nextRole === previousRole) return false
  if (nextRole !== TOP_MEMBER_ROLE && previousRole !== TOP_MEMBER_ROLE) return false
  return !isPrivilegedActor(actor)
}

/**
 * A console seat is created, changed or removed only as the consequence of a
 * role change. Saving any other member field must leave seats alone, or a
 * profile edit would mint a seat for whatever email the row carries.
 */
export function seatNeedsReconcile(nextRole: unknown, previousRole: unknown): boolean {
  return (nextRole ?? null) !== (previousRole ?? null)
}

const CMS_ROLE_BY_APP_ROLE: Record<string, CmsRole> = {
  'Super-Admin': 'super_admin',
  Admin: 'admin',
  Moderator: 'moderator',
}

export interface StaffSsoFacts {
  /** public.users.email — the address the console seat is keyed by. */
  profileEmail: string | null | undefined
  /** public."user".email — the address Better Auth verified, if it did. */
  authEmail: string | null | undefined
  emailVerified: boolean
  banned: boolean
  appRole: string | null | undefined
}

/**
 * The console role an app session may assume, or null for no access.
 *
 * Better Auth lets an address sign up without proving ownership, so the
 * pinned-email grant counts only when that same address is verified. An
 * unverified pinned address may still enter on an app role of Super-Admin,
 * which a super admin assigned to the account itself; any lower app role is
 * refused, because honouring it would rewrite the pinned seat's role.
 */
export function resolveStaffSsoRole(
  facts: StaffSsoFacts,
  isPinnedEmail: (email: string) => boolean,
): CmsRole | null {
  if (facts.banned || !facts.profileEmail) return null
  const byRole = CMS_ROLE_BY_APP_ROLE[String(facts.appRole)] ?? null
  if (!isPinnedEmail(facts.profileEmail)) return byRole
  const proven = facts.emailVerified && sameEmail(facts.authEmail, facts.profileEmail)
  if (proven) return 'super_admin'
  return byRole === 'super_admin' ? 'super_admin' : null
}

/** Postgres returns these through `to_jsonb(row)->>'col'`, so they are text. */
export function pgTextIsTrue(value: unknown): boolean {
  return value === true || value === 'true' || value === 't'
}
