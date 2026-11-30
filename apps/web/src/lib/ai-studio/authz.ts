import { APP_ROLE_CAPABILITIES, APP_STAFF_ROLES, type AppStaffRole, type StudioCapability } from './types.ts'

export function isAppStaffRole(role: unknown): role is AppStaffRole {
  return typeof role === 'string' && (APP_STAFF_ROLES as readonly string[]).includes(role)
}

export function capabilitiesForAppRole(role: unknown) {
  if (!isAppStaffRole(role)) return []
  return APP_ROLE_CAPABILITIES[role]
}

export function authorizeStudioRole(role: unknown, capability: StudioCapability): boolean {
  return capabilitiesForAppRole(role).includes(capability)
}

export function auditActorTypeForRole(role: AppStaffRole): 'owner' | 'editor' {
  return role === 'Moderator' ? 'editor' : 'owner'
}
