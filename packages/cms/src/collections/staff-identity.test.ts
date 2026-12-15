// Run with: node --import tsx --test packages/cms/src/collections/staff-identity.test.ts
// Exercises the hooks and field access exactly as the collections register
// them. No database: the role hook's Local API is a recording stub and
// APP_DATABASE_URL is unset, so no pool is ever created.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Forbidden } from 'payload'
import { AdminUsers } from './AdminUsers.ts'
import { Members } from './Members.ts'
import { onMemberRoleChange } from './hooks/role.ts'

delete process.env.APP_DATABASE_URL

type Hook = (args: Record<string, unknown>) => unknown
const hooksOf = (list: unknown): Hook[] => (Array.isArray(list) ? (list as Hook[]) : [])
const t = (key: string): string => key
const httpReq = (role?: string) => ({ user: role ? { id: 7, role } : null, payloadAPI: 'REST', t })
const localReq = () => ({ user: null, payloadAPI: 'local', t })

async function runAll(hooks: Hook[], args: Record<string, unknown>): Promise<void> {
  for (const hook of hooks) await hook(args)
}

const fieldNamed = (config: typeof AdminUsers, name: string) => {
  const field = config.fields.find((f) => 'name' in f && f.name === name)
  assert.ok(field && 'access' in field, `${name} field`)
  return field
}
const fieldAllows = (config: typeof AdminUsers, name: string, op: 'create' | 'update', role?: string): unknown => {
  const access = fieldNamed(config, name).access as Record<string, ((a: { req: unknown }) => unknown) | undefined> | undefined
  const rule = access?.[op]
  assert.equal(typeof rule, 'function', `${name}.${op} access is declared`)
  return rule!({ req: httpReq(role) })
}

test('anonymous first-register on admin-users is forbidden by default and allowed only with the flag', async () => {
  const before = hooksOf(AdminUsers.hooks?.beforeOperation)
  const args = { operation: 'create', req: httpReq(), args: {} }
  delete process.env.PAYLOAD_ALLOW_FIRST_REGISTER
  await assert.rejects(runAll(before, args), Forbidden)
  process.env.PAYLOAD_ALLOW_FIRST_REGISTER = 'false'
  await assert.rejects(runAll(before, args), Forbidden)
  process.env.PAYLOAD_ALLOW_FIRST_REGISTER = 'true'
  await assert.doesNotReject(runAll(before, args))
  delete process.env.PAYLOAD_ALLOW_FIRST_REGISTER
})

test('seat provisioning through the Local API and other operations are not blocked', async () => {
  const before = hooksOf(AdminUsers.hooks?.beforeOperation)
  await assert.doesNotReject(runAll(before, { operation: 'create', req: localReq(), args: {} }))
  await assert.doesNotReject(runAll(before, { operation: 'create', req: httpReq('super_admin'), args: {} }))
  await assert.doesNotReject(runAll(before, { operation: 'login', req: httpReq(), args: {} }))
  await assert.doesNotReject(runAll(before, { operation: 'forgotPassword', req: httpReq(), args: {} }))
})

test('admin-users role and email are super-admin-only in field access, on create and update', () => {
  assert.equal(fieldAllows(AdminUsers, 'role', 'create', 'super_admin'), true)
  assert.equal(fieldAllows(AdminUsers, 'role', 'create'), false)
  assert.equal(fieldAllows(AdminUsers, 'role', 'create', 'admin'), false)
  assert.equal(fieldAllows(AdminUsers, 'role', 'update', 'admin'), false)
  assert.equal(fieldAllows(AdminUsers, 'email', 'update', 'moderator'), false)
  assert.equal(fieldAllows(AdminUsers, 'email', 'update', 'super_admin'), true)
})

test('a staff member cannot self-promote by changing their seat email to a pinned address', async () => {
  const change = hooksOf(AdminUsers.hooks?.beforeChange)
  const originalDoc = { id: 7, email: 'mod@example.invalid', role: 'moderator' }
  await assert.rejects(
    runAll(change, { operation: 'update', req: httpReq('moderator'), originalDoc, data: { email: 'mike@deviant.live' } }),
    Forbidden,
  )
  await assert.rejects(
    runAll(change, { operation: 'update', req: httpReq('admin'), originalDoc, data: { role: 'super_admin' } }),
    Forbidden,
  )
  const profileOnly = { name: 'New name' }
  await assert.doesNotReject(runAll(change, { operation: 'update', req: httpReq('moderator'), originalDoc, data: profileOnly }))
  assert.deepEqual(profileOnly, { name: 'New name' })
})

test('a super admin and server code can still change a seat, and pinned addresses stay super admin', async () => {
  const change = hooksOf(AdminUsers.hooks?.beforeChange)
  const originalDoc = { id: 9, email: 'old@example.invalid', role: 'moderator' }
  const bySuper = { email: 'mike@deviant.live', role: 'moderator' }
  await runAll(change, { operation: 'update', req: httpReq('super_admin'), originalDoc, data: bySuper })
  assert.equal(bySuper.role, 'super_admin')
  await assert.doesNotReject(runAll(change, { operation: 'update', req: localReq(), originalDoc, data: { role: 'admin' } }))
})

test('members email and appUserId are super-admin-only on update', () => {
  for (const name of ['email', 'appUserId']) {
    assert.equal(fieldAllows(Members, name, 'update', 'moderator'), false, name)
    assert.equal(fieldAllows(Members, name, 'update', 'admin'), false, name)
    assert.equal(fieldAllows(Members, name, 'update', 'super_admin'), true, name)
  }
})

test('only a super admin can set or clear the Super-Admin member role', async () => {
  const change = hooksOf(Members.hooks?.beforeChange)
  await assert.rejects(
    runAll(change, { operation: 'update', req: httpReq('admin'), originalDoc: { role: 'Basic' }, data: { role: 'Super-Admin' } }),
    Forbidden,
  )
  await assert.rejects(
    runAll(change, { operation: 'update', req: httpReq('admin'), originalDoc: { role: 'Super-Admin' }, data: { role: 'Basic' } }),
    Forbidden,
  )
  await assert.rejects(
    runAll(change, { operation: 'create', req: httpReq('admin'), originalDoc: undefined, data: { role: 'Super-Admin' } }),
    Forbidden,
  )
  await assert.doesNotReject(
    runAll(change, { operation: 'update', req: httpReq('admin'), originalDoc: { role: 'Basic' }, data: { role: 'Moderator' } }),
  )
  await assert.doesNotReject(
    runAll(change, { operation: 'update', req: httpReq('super_admin'), originalDoc: { role: 'Basic' }, data: { role: 'Super-Admin' } }),
  )
  // The app sync mirrors public.users.role through the Local API.
  await assert.doesNotReject(
    runAll(change, { operation: 'update', req: localReq(), originalDoc: { role: 'Basic' }, data: { role: 'Super-Admin' } }),
  )
})

function recordingPayload(existing: Array<{ id: number }> = []) {
  const calls: Array<{ op: string; args: Record<string, unknown> }> = []
  const record = (op: string, result: unknown) => async (args: Record<string, unknown>) => {
    calls.push({ op, args })
    return result
  }
  return {
    calls,
    payload: {
      find: record('find', { docs: existing }),
      create: record('create', { id: 1 }),
      update: record('update', { id: 1 }),
      delete: record('delete', { id: 1 }),
      logger: { info() {}, warn() {}, error() {} },
    },
  }
}
// Reflect.apply lets the stubbed request stand in for Payload's full hook args.
const roleHook: Hook = (args) => Reflect.apply(onMemberRoleChange, undefined, [args])

test('saving a member without changing the role never touches console seats', async () => {
  const { calls, payload } = recordingPayload()
  const doc = { id: 3, email: 'anyone@example.invalid', role: 'Admin', appUserId: '42', status: 'warned' }
  await roleHook({ doc, previousDoc: { ...doc, status: 'active' }, operation: 'update', req: { payload }, context: {} })
  assert.deepEqual(calls, [])
})

test('a role change provisions the seat with a random password that is not derived from Math.random', async () => {
  const realRandom = Math.random
  Math.random = () => 0
  try {
    const { calls, payload } = recordingPayload()
    const doc = { id: 3, email: 'New.Staff@example.invalid', role: 'Moderator', username: 'newstaff' }
    await roleHook({ doc, previousDoc: { ...doc, role: 'Basic' }, operation: 'update', req: { payload }, context: {} })
    assert.deepEqual(calls.map((c) => c.op), ['find', 'create'])
    const data = calls[1].args.data as { email: string; role: string; password: string }
    assert.equal(data.email, 'new.staff@example.invalid')
    assert.equal(data.role, 'moderator')
    assert.match(data.password, /^[A-Za-z0-9_-]{43}$/)
    assert.notEqual(data.password, 'a'.repeat(48))
  } finally {
    Math.random = realRandom
  }
})

test('a role change to Basic still revokes the seat', async () => {
  const { calls, payload } = recordingPayload([{ id: 11 }])
  const doc = { id: 3, email: 'former@example.invalid', role: 'Basic' }
  await roleHook({ doc, previousDoc: { ...doc, role: 'Admin' }, operation: 'update', req: { payload }, context: {} })
  assert.deepEqual(calls.map((c) => c.op), ['find', 'delete'])
  assert.equal(calls[1].args.id, 11)
})
