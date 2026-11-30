import assert from 'node:assert/strict'
import test from 'node:test'
import { auditActorTypeForRole, authorizeStudioRole, capabilitiesForAppRole, isAppStaffRole } from './authz.ts'

test('accepts existing staff roles for studio read access', () => {
  assert.equal(isAppStaffRole('Super-Admin'), true)
  assert.equal(isAppStaffRole('Admin'), true)
  assert.equal(isAppStaffRole('Moderator'), true)
  assert.equal(authorizeStudioRole('Super-Admin', 'read'), true)
  assert.equal(authorizeStudioRole('Admin', 'read'), true)
  assert.equal(authorizeStudioRole('Moderator', 'read'), true)
})

test('refuses basic, unknown and missing roles', () => {
  for (const role of ['Basic', 'editor', 'owner', '', null, undefined, 3]) {
    assert.equal(isAppStaffRole(role), false)
    assert.equal(authorizeStudioRole(role, 'read'), false)
  }
})

test('applies the staff capability matrix', () => {
  assert.equal(authorizeStudioRole('Moderator', 'review'), true)
  assert.equal(authorizeStudioRole('Moderator', 'configure'), false)
  assert.equal(authorizeStudioRole('Admin', 'configure'), true)
  assert.equal(authorizeStudioRole('Admin', 'production'), false)
  assert.equal(authorizeStudioRole('Super-Admin', 'production'), true)
  assert.deepEqual(capabilitiesForAppRole('Moderator'), ['read', 'review'])
})

test('maps audit actor types without widening moderator identity', () => {
  assert.equal(auditActorTypeForRole('Moderator'), 'editor')
  assert.equal(auditActorTypeForRole('Admin'), 'owner')
  assert.equal(auditActorTypeForRole('Super-Admin'), 'owner')
})
