// src/collections/AdminUsers.ts — staff who log into the admin.
// Roles: super_admin | admin | moderator. The two known super-admins are pinned
// by email so an edit can't silently demote them.
import { Forbidden, type CollectionConfig } from 'payload'
import type { AdminUser } from '../payload-types'
import { isSuperAdmin, isStaff, fieldSuperAdmin, forceSuperAdminByEmail } from '../access/roles'
import { deniedStaffIdentityField, firstRegisterRefused } from '../access/policy'
import { betterAuthStrategy } from '../auth/betterAuthStrategy'

export const AdminUsers: CollectionConfig = {
  slug: 'admin-users',
  dbName: 'admin_users',
  // Local (email+password) login stays enabled; the custom strategy lets an app
  // user with a staff role into /admin via their existing Better Auth session
  // (no second login). A failing strategy returns null → local login unaffected.
  auth: {
    strategies: [betterAuthStrategy],
  },
  access: {
    read: isStaff,
    create: isSuperAdmin, // only super-admins mint new staff
    update: ({ req, id }) => (req.user as AdminUser | null)?.role === 'super_admin' || req.user?.id === id, // self or super
    delete: isSuperAdmin,
  },
  admin: {
    group: 'Access',
    description: 'Console/CMS staff accounts and roles.', useAsTitle: 'email', defaultColumns: ['email', 'name', 'role'] },
  hooks: {
    beforeOperation: [
      ({ operation, req }) => {
        // Payload's first-register creates with overrideAccess, so the create
        // access above never runs for it. Without this an empty table lets an
        // anonymous caller register as super_admin.
        if (
          operation === 'create' &&
          firstRegisterRefused({ user: req.user, payloadAPI: req.payloadAPI }, process.env.PAYLOAD_ALLOW_FIRST_REGISTER)
        ) {
          throw new Forbidden(req.t)
        }
      },
    ],
    beforeChange: [
      ({ data, originalDoc, operation, req }) => {
        // Self-update is allowed for profile fields only. Changing the email to
        // a pinned address would be promoted by the hook below, and the role is
        // the privilege itself. Enforced here as well as in field access because
        // field access is skipped by any caller that overrides access.
        if (
          operation === 'update' &&
          deniedStaffIdentityField({ user: req.user, payloadAPI: req.payloadAPI }, { data, original: originalDoc })
        ) {
          throw new Forbidden(req.t)
        }
        return data
      },
      ({ data }) => {
        // Pin the two canonical super-admins regardless of submitted role.
        const forced = forceSuperAdminByEmail(data?.email)
        if (forced) data.role = forced
        return data
      },
    ],
  },
  fields: [
    { name: 'authorProfile', type: 'ui', admin: { components: { Field: '@dvnt/cms/components/AuthorProfileLink' } } },
    { name: 'name', type: 'text' },
    // Merged into Payload's own auth email field (same name), adding only the
    // access rule: the address is the seat's identity, so staff cannot repoint
    // their own seat at another one.
    { name: 'email', type: 'email', access: { update: fieldSuperAdmin } },
    // Mirrored from the app user (public.users) when promoted, so the console
    // Team list can show the same avatar. Rounded-square per DVNT.
    { name: 'avatarUrl', type: 'text', admin: { description: "App avatar (copied at promotion)" } },
    {
      name: 'role',
      type: 'select',
      required: true,
      defaultValue: 'moderator',
      options: [
        { label: 'Super Admin', value: 'super_admin' },
        { label: 'Admin', value: 'admin' },
        { label: 'Moderator', value: 'moderator' },
      ],
      // Only super-admins can set or change roles; others see it read-only.
      access: { create: fieldSuperAdmin, update: fieldSuperAdmin },
    },
  ],
}
