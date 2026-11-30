# IGDB

- Terms or docs: https://api-docs.igdb.com/
- Date checked: 2026-11-30
- Correspondence status: On 2026-11-30, Christian Frithiof authorized DVNT to proceed with production integration. Per that correspondence, local storage and display of IGDB data are permitted for DVNT production use. The commercial partnership is waitlisted and is not final. Do not describe DVNT as a finalized IGDB data partner.
- Commercial-use verdict: Production API integration is authorized by the written correspondence, but the package still requires the explicit operator confirmation gate `IGDB_COMMERCIAL_APPROVED=true` before any live request. Cover art, screenshots, artwork, videos and publisher-controlled assets remain rights-conscious uses. Verify asset rights before display or republication.
- Launch state: production-authorized, operator confirmation required
- Required attribution: Use accessible wording such as "Game data provided by IGDB" and link with text such as "View on IGDB.com".
- Adapter behavior: validates responses, uses Twitch OAuth client credentials, renews access tokens before expiry, rate limits requests, retries transient failures, caches centrally, records licence and usage metadata per item, skips on failure, and never invents replacement content.

## Required environment variables

- `TWITCH_CLIENT_ID`: Twitch application client ID for the confidential application used with IGDB.
- `TWITCH_CLIENT_SECRET`: Twitch application client secret. Never print, log or commit this value.
- `IGDB_COMMERCIAL_APPROVED`: Must be exactly lowercase `true`. This is DVNT's explicit operator confirmation gate even though production integration was authorized in the 2026-11-30 correspondence.
- `IGDB_DATA_DUMPS_ENABLED`: Optional and must remain unset or false unless formal data partner access exists. Code treats only exactly lowercase `true` as enabled.
- `DVNT_EDITORIAL_CONTACT`: Optional contact string used in the identifying user agent.

## Operational limits and behavior

- IGDB publishes a limit of 4 requests per second and up to 8 open requests. The package uses the 4 requests per second ceiling with a 250 ms minimum interval and one open request, which is more conservative than the published concurrency ceiling.
- Twitch OAuth tokens are cached and renewed with a 60 second expiry margin. Token values must not appear in logs, error messages, cache keys or editorial output.
- Requests retry HTTP 408, 425, 429, 500, 502, 503 and 504 with bounded exponential backoff and jitter. `Retry-After` is honored when present.
- Standard v4 endpoint coverage in the package includes `games`, `covers`, `screenshots`, `artworks`, `platforms`, `genres`, `franchises`, `collections`, `characters`, `companies`, `release_dates`, `game_videos`, `themes`, `game_modes`, `external_games`, `websites` and `search`.
- Query construction is server-side only. Search strings are escaped, control characters and statement separators are removed, clauses are validated, limits are capped at 500 and IDs are normalized for dedupe-friendly cache keys.
- Responses are validated before use. Invalid payloads fail closed rather than falling back to invented game facts.
- Cache metadata records stable query hashes, raw response hashes, backend keys and expiry metadata. The default package TTL is 24 hours.

## Data dumps

IGDB data dumps are documented as partner-only functionality through `GET /v4/dumps` and `GET /v4/dumps/{endpoint}`. DVNT is not a finalized data partner. Formal data dumps remain disabled until partner access is granted. Setting `IGDB_DATA_DUMPS_ENABLED=true` only enables the client pathway; it does not grant or bypass IGDB partner access, and operators must not enable it until formal access is confirmed.
