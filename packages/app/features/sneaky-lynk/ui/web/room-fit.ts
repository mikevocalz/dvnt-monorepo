/**
 * Height floor for the web room's stage section.
 *
 * The floor keeps the stage usable when notices sit above it: the room content
 * scrolls before the tiles collapse. A landscape viewport 500px or shorter (a
 * phone on its side) has no height to spare for it once the header and control
 * dock are drawn, so there the stage takes whatever height is left and the
 * measured gallery shrinks its tiles to fit. The query is the one that puts the
 * header and dock into their short-landscape form.
 */
export function stageFloorClass(tileCount: number): string {
  return tileCount > 2
    ? "min-h-80 [@media(max-height:500px)_and_(orientation:landscape)]:min-h-0"
    : "min-h-40 [@media(max-height:500px)_and_(orientation:landscape)]:min-h-0";
}
