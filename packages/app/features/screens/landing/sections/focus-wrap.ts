/**
 * Where Tab should land when it would otherwise leave a modal surface.
 *
 * Returns the item to focus, or `null` to let the browser move focus normally.
 * Focus that has escaped the list entirely is pulled back to an edge.
 */
export function wrapFocus<T>(
  items: readonly T[],
  active: T | null,
  backwards: boolean,
): T | null {
  if (items.length === 0) return null;
  const first = items[0];
  const last = items[items.length - 1];
  if (active === null || !items.includes(active)) {
    return backwards ? last : first;
  }
  if (backwards && active === first) return last;
  if (!backwards && active === last) return first;
  return null;
}

/** A nav item is current on its own route and on routes nested under it. */
export function isNavItemCurrent(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
