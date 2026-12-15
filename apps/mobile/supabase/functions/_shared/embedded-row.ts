/**
 * PostgREST returns a to-one embed (`orders -> events(title)`) as an object,
 * but supabase-js cannot know the cardinality without generated database
 * types, so it types every embed as an array. Read the embed through this
 * helper instead of indexing either shape directly.
 */
export function embeddedOne<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}
