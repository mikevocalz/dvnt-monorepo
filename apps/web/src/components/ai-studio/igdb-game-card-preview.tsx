'use client'

import {
  IGDB_ATTRIBUTION_LINK_TEXT,
  IGDB_ATTRIBUTION_TEXT,
  IGDB_MEDIA_RIGHTS_NOTE,
  IgdbGameCard,
  type IgdbGameCardData,
} from '@dvnt/ui/igdb-game-card'
import type { IgdbGameDetail } from '@/lib/ai-studio/igdb'

export function igdbStudioPreviewCardData(game: IgdbGameDetail): IgdbGameCardData | null {
  const igdbUrl = game.url ?? (game.slug ? `https://www.igdb.com/games/${encodeURIComponent(game.slug)}` : null)
  if (!igdbUrl) return null
  const coverAsset = game.media.find((asset) => asset.kind === 'cover')
  const screenshots = game.media.filter((asset) => asset.kind === 'screenshot' || asset.kind === 'artwork')
  return {
    title: game.name,
    igdbUrl,
    ...(game.igdbId ? { igdbId: game.igdbId } : {}),
    ...(game.slug ? { slug: game.slug } : {}),
    ...(game.summary ? { summary: game.summary } : {}),
    ...(game.firstReleaseAt ? { releaseDate: game.firstReleaseAt } : {}),
    ...(coverAsset ? { cover: { url: coverAsset.url, width: coverAsset.width ?? undefined, height: coverAsset.height ?? undefined, alt: `${game.name} cover art` } } : {}),
    screenshots: screenshots.map((asset, index) => ({
      url: asset.url,
      width: asset.width ?? undefined,
      height: asset.height ?? undefined,
      alt: `${game.name} screenshot ${index + 1}`,
    })),
    platforms: game.platforms,
    genres: game.genres,
    mediaRightsConfirmed: game.media.length > 0,
    attribution: {
      text: IGDB_ATTRIBUTION_TEXT,
      linkText: IGDB_ATTRIBUTION_LINK_TEXT,
      url: igdbUrl,
      rightsNote: IGDB_MEDIA_RIGHTS_NOTE,
    },
  }
}

export function IgdbGameCardPreview({ game }: { game: IgdbGameDetail }) {
  const card = igdbStudioPreviewCardData(game)
  if (!card) return null
  return (
    <div className="aistudio-card-preview" aria-label="Reusable feed card preview">
      <div className="aistudio-card-preview-copy">
        <h3>Feed card preview</h3>
        <p className="aistudio-muted aistudio-small">Rendered from the synchronized game row and selected media references. This internal preview does not approve artwork or publish the draft.</p>
      </div>
      <div className="aistudio-card-preview-grid">
        <IgdbGameCard game={card} variant="feed" testID="igdb-studio-feed-preview" />
        <IgdbGameCard game={card} variant="compact" testID="igdb-studio-compact-preview" />
      </div>
    </div>
  )
}
