import test from 'node:test'
import assert from 'node:assert/strict'
import {
  deniedStaffIdentityField,
  firstRegisterRefused,
  isPrivilegedActor,
  pgTextIsTrue,
  resolveStaffSsoRole,
  seatNeedsReconcile,
  superAdminRoleChangeRefused,
  type Actor,
  type StaffSsoFacts,
} from './policy.ts'

const anonymousHttp: Actor = { user: null, payloadAPI: 'REST' }
const serverCode: Actor = { user: null, payloadAPI: 'local' }
const superAdmin: Actor = { user: { role: 'super_admin' }, payloadAPI: 'REST' }
const admin: Actor = { user: { role: 'admin' }, payloadAPI: 'REST' }
const moderator: Actor = { user: { role: 'moderator' }, payloadAPI: 'REST' }

test('an anonymous first-register is refused unless the operator opted in', () => {
  for (const flag of [undefined, '', 'false', '1', 'TRUE', 'yes']) {
    assert.equal(firstRegisterRefused(anonymousHttp, flag), true, String(flag))
    assert.equal(firstRegisterRefused({ user: null, payloadAPI: 'GraphQL' }, flag), true, String(flag))
  }
  assert.equal(firstRegisterRefused(anonymousHttp, 'true'), false)
})

test('seat provisioning by server code and by a signed-in super admin is never mistaken for first-register', () => {
  assert.equal(firstRegisterRefused(serverCode, undefined), false)
  assert.equal(firstRegisterRefused(superAdmin, undefined), false)
})

test('only a super admin or server code is privileged; a missing API marker is not', () => {
  assert.equal(isPrivilegedActor(superAdmin), true)
  assert.equal(isPrivilegedActor(serverCode), true)
  assert.equal(isPrivilegedActor(admin), false)
  assert.equal(isPrivilegedActor(anonymousHttp), false)
  assert.equal(isPrivilegedActor({ user: null, payloadAPI: undefined }), false)
  assert.equal(isPrivilegedActor({ user: { role: 'super_admin' }, payloadAPI: 'local' }), true)
  assert.equal(isPrivilegedActor({ user: { role: 'moderator' }, payloadAPI: 'local' }), false)
})

test('staff cannot repoint their own seat at another email or raise their own role', () => {
  const original = { email: 'mod@example.invalid', role: 'moderator' }
  assert.equal(deniedStaffIdentityField(moderator, { data: { email: 'mike@deviant.live' }, original }), 'email')
  assert.equal(deniedStaffIdentityField(moderator, { data: { role: 'super_admin' }, original }), 'role')
  assert.equal(deniedStaffIdentityField(admin, { data: { role: 'super_admin' }, original }), 'role')
  assert.equal(deniedStaffIdentityField(anonymousHttp, { data: { email: 'x@example.invalid' }, original }), 'email')
})

test('a self-update that leaves email and role as they were still saves', () => {
  const original = { email: 'mod@example.invalid', role: 'moderator' }
  assert.equal(deniedStaffIdentityField(moderator, { data: {}, original }), null)
  assert.equal(deniedStaffIdentityField(moderator, { data: { email: ' Mod@Example.invalid ', role: 'moderator' }, original }), null)
})

test('a super admin and server code may change a seat email and role', () => {
  const change = { data: { email: 'new@example.invalid', role: 'admin' }, original: { email: 'old@example.invalid', role: 'moderator' } }
  assert.equal(deniedStaffIdentityField(superAdmin, change), null)
  assert.equal(deniedStaffIdentityField(serverCode, change), null)
})

test('password reset by an anonymous caller is not a seat identity change', () => {
  // Payload's forgot-password updates only the reset token through the HTTP request.
  const data: { email?: unknown; role?: unknown } = {}
  assert.equal(deniedStaffIdentityField(anonymousHttp, { data, original: { email: 'a@example.invalid', role: 'admin' } }), null)
})

test('only a super admin may grant or remove the Super-Admin app role', () => {
  for (const actor of [admin, moderator, anonymousHttp]) {
    assert.equal(superAdminRoleChangeRefused(actor, 'Super-Admin', 'Basic'), true)
    assert.equal(superAdminRoleChangeRefused(actor, 'Super-Admin', undefined), true)
    assert.equal(superAdminRoleChangeRefused(actor, 'Basic', 'Super-Admin'), true)
  }
  assert.equal(superAdminRoleChangeRefused(superAdmin, 'Super-Admin', 'Basic'), false)
  assert.equal(superAdminRoleChangeRefused(superAdmin, 'Basic', 'Super-Admin'), false)
  assert.equal(superAdminRoleChangeRefused(serverCode, 'Super-Admin', 'Basic'), false)
})

test('an admin can still move members between the lower roles and save a Super-Admin row untouched', () => {
  assert.equal(superAdminRoleChangeRefused(admin, 'Moderator', 'Basic'), false)
  assert.equal(superAdminRoleChangeRefused(admin, 'Admin', 'Moderator'), false)
  assert.equal(superAdminRoleChangeRefused(admin, 'Super-Admin', 'Super-Admin'), false)
  assert.equal(superAdminRoleChangeRefused(moderator, undefined, 'Super-Admin'), false)
})

test('a seat is reconciled only when the role changed, including when it was cleared', () => {
  assert.equal(seatNeedsReconcile('Admin', 'Admin'), false)
  assert.equal(seatNeedsReconcile('Basic', 'Basic'), false)
  assert.equal(seatNeedsReconcile(null, undefined), false)
  assert.equal(seatNeedsReconcile('Admin', 'Basic'), true)
  assert.equal(seatNeedsReconcile('Basic', 'Admin'), true)
  assert.equal(seatNeedsReconcile(null, 'Admin'), true)
})

const pinned = (email: string) => email.toLowerCase() === 'mike@deviant.live'
const facts = (over: Partial<StaffSsoFacts>): StaffSsoFacts => ({
  profileEmail: 'staff@example.invalid',
  authEmail: 'staff@example.invalid',
  emailVerified: true,
  banned: false,
  appRole: 'Basic',
  ...over,
})

test('an unverified account holding a pinned address gets no console access from the address', () => {
  const claim = { profileEmail: 'mike@deviant.live', authEmail: 'mike@deviant.live' }
  assert.equal(resolveStaffSsoRole(facts({ ...claim, emailVerified: false }), pinned), null)
  assert.equal(resolveStaffSsoRole(facts({ ...claim, emailVerified: false, appRole: 'Moderator' }), pinned), null)
  assert.equal(resolveStaffSsoRole(facts({ ...claim, emailVerified: false, appRole: 'Admin' }), pinned), null)
})

test('a verified pinned address is super admin whatever the app role says', () => {
  const claim = { profileEmail: 'Mike@Deviant.live', authEmail: 'mike@deviant.live' }
  assert.equal(resolveStaffSsoRole(facts({ ...claim, appRole: 'Basic' }), pinned), 'super_admin')
})

test('verification of a different address does not prove the pinned one', () => {
  assert.equal(
    resolveStaffSsoRole(facts({ profileEmail: 'mike@deviant.live', authEmail: 'other@example.invalid' }), pinned),
    null,
  )
  assert.equal(
    resolveStaffSsoRole(facts({ profileEmail: 'mike@deviant.live', authEmail: null }), pinned),
    null,
  )
})

test('a pinned owner whose app role is Super-Admin is not locked out by an unverified email', () => {
  assert.equal(
    resolveStaffSsoRole(
      facts({ profileEmail: 'mike@deviant.live', authEmail: 'mike@deviant.live', emailVerified: false, appRole: 'Super-Admin' }),
      pinned,
    ),
    'super_admin',
  )
})

test('ordinary staff keep access by app role without email verification', () => {
  assert.equal(resolveStaffSsoRole(facts({ appRole: 'Super-Admin', emailVerified: false }), pinned), 'super_admin')
  assert.equal(resolveStaffSsoRole(facts({ appRole: 'Admin', emailVerified: false }), pinned), 'admin')
  assert.equal(resolveStaffSsoRole(facts({ appRole: 'Moderator' }), pinned), 'moderator')
  assert.equal(resolveStaffSsoRole(facts({ appRole: 'Basic' }), pinned), null)
  assert.equal(resolveStaffSsoRole(facts({ appRole: undefined }), pinned), null)
})

test('a banned account is refused even with a staff role or a verified pinned address', () => {
  assert.equal(resolveStaffSsoRole(facts({ appRole: 'Super-Admin', banned: true }), pinned), null)
  assert.equal(
    resolveStaffSsoRole(facts({ profileEmail: 'mike@deviant.live', authEmail: 'mike@deviant.live', banned: true }), pinned),
    null,
  )
})

test('an account with no profile email is refused', () => {
  assert.equal(resolveStaffSsoRole(facts({ profileEmail: null, appRole: 'Admin' }), pinned), null)
})

test('a column missing from the row reads as false, never as true', () => {
  for (const value of [null, undefined, '', 'false', 'f', '0', 0, false]) assert.equal(pgTextIsTrue(value), false)
  for (const value of ['true', 't', true]) assert.equal(pgTextIsTrue(value), true)
})
