export const MAX_POST_LINK_LENGTH = 2048;
export const POST_LINK_ERROR = "Add one full link that starts with https:// or http://. Leave out any username or password.";

export function parsePostLink(value: unknown): { valid: true; href: string | null } | { valid: false; error: string } {
  const invalid = { valid: false, error: POST_LINK_ERROR } as const;
  if (value == null) return { valid: true, href: null };
  if (typeof value !== "string") return invalid;
  const input = value.trim();
  if (!input) return { valid: true, href: null };
  // The authority must be explicit and must not include credentials, even empty ones.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(input)?.[1];
  if (!authority || authority.includes("@") || /[\s\x00-\x1f\x7f\\]/.test(input) || input.length > MAX_POST_LINK_LENGTH) return invalid;
  try {
    const url = new URL(input);
    if ((url.protocol !== "http:" && url.protocol !== "https:") ||
        !url.hostname || url.username || url.password || url.href.length > MAX_POST_LINK_LENGTH) return invalid;
    return { valid: true, href: url.href };
  } catch {
    return invalid;
  }
}
