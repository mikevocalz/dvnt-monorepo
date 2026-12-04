import 'server-only'

import { cookies } from 'next/headers'
import pg from 'pg'
import { authorizeStudioRole, auditActorTypeForRole, isAppStaffRole } from './authz.ts'
import { redactSensitiveValue } from './redaction.ts'
import { APP_ROLE_CAPABILITIES, type AccessResult, type AppStaffRole, type StudioCapability, type StudioUser } from './types.ts'

let pool: pg.Pool | null = null

export function getStudioPool(): pg.Pool | null {
  if (!process.env.APP_DATABASE_URL) return null
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.APP_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: true } : { rejectUnauthorized: false },
      max: 4,
    })
  }
  return pool
}

export function studioDatabaseConfigured(): boolean {
  return Boolean(process.env.APP_DATABASE_URL)
}

export async function studioTableExists(tableName: string): Promise<boolean> {
  const db = getStudioPool()
  if (!db) return false
  if (!/^[a-z][a-z0-9_]*$/.test(tableName)) return false
  try {
    const result = await db.query<{ reg: string | null }>('select to_regclass($1) as reg', [`public.${tableName}`])
    return Boolean(result.rows[0]?.reg)
  } catch {
    return false
  }
}

export async function studioQuery<T>(
  sql: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  const db = getStudioPool()
  if (!db) throw new Error('database_unconfigured')
  const result = await db.query(sql, [...params])
  return result.rows as T[]
}

const SESSION_COOKIE_NAMES = [
  '__Secure-better-auth.session_token',
  'better-auth.session_token',
  'dvnt-session',
  'session_token',
] as const

export async function readStudioSessionToken(): Promise<string | null> {
  const jar = await cookies()
  for (const name of SESSION_COOKIE_NAMES) {
    const value = jar.get(name)?.value
    if (value) return value
  }
  return null
}

type SessionRow = {
  id: number
  email: string | null
  username: string | null
  role: string | null
}

async function getSessionRowFromToken(token: string | null | undefined): Promise<SessionRow | null> {
  if (!token) return null
  const bareToken = token.split('.')[0]
  if (!bareToken) return null
  try {
    const rows = await studioQuery<SessionRow>(
      `select u.id, u.email, u.username, u.role
         from public.session s
         join public.users u on u.auth_id = s."userId"
        where s.token = $1 and s."expiresAt" > now()
        limit 1`,
      [bareToken],
    )
    return rows[0] ?? null
  } catch {
    return null
  }
}

function studioUserFromSessionRow(row: SessionRow): StudioUser | null {
  if (!isAppStaffRole(row.role)) return null
  const appRole = row.role as AppStaffRole
  return {
    id: Number(row.id),
    email: row.email,
    username: row.username,
    appRole,
    capabilities: APP_ROLE_CAPABILITIES[appRole],
  }
}

export async function getStudioUserFromToken(token: string | null | undefined): Promise<StudioUser | null> {
  const row = await getSessionRowFromToken(token)
  return row ? studioUserFromSessionRow(row) : null
}

export async function getStudioUser(): Promise<StudioUser | null> {
  return getStudioUserFromToken(await readStudioSessionToken())
}

export async function requireStudioAccess(capability: StudioCapability): Promise<AccessResult> {
  const row = await getSessionRowFromToken(await readStudioSessionToken())
  if (!row) return { ok: false, status: 401, reason: 'unauthenticated' }
  const user = studioUserFromSessionRow(row)
  if (!user || !authorizeStudioRole(user.appRole, capability)) {
    return { ok: false, status: 403, reason: 'forbidden' }
  }
  return { ok: true, user }
}

export async function writeStudioAudit(
  client: pg.Pool | pg.PoolClient,
  input: {
    actor: StudioUser
    action: string
    entityTable: string
    entityId?: string | number | null
    before?: unknown
    after?: unknown
    metadata?: unknown
  },
): Promise<void> {
  await client.query(
    `insert into public.editorial_audit_log(
       actor_type, actor_id, action, entity_table, entity_id, before, after, metadata
     ) values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)`,
    [
      auditActorTypeForRole(input.actor.appRole),
      String(input.actor.id),
      input.action.slice(0, 120),
      input.entityTable.slice(0, 120),
      input.entityId == null ? null : String(input.entityId),
      JSON.stringify(redactSensitiveValue(input.before ?? null)),
      JSON.stringify(redactSensitiveValue(input.after ?? null)),
      JSON.stringify(redactSensitiveValue(input.metadata ?? {})),
    ],
  )
}
