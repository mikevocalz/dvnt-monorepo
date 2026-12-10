# Device checks for the one-room finish (lynk/one-room-finish)

Nothing in this file has been run on a simulator, emulator, phone or browser. Every row is NOT VERIFIED and waits for the final device pass. The code behind each row is proven only by unit tests, React-adapter harnesses, typecheck and the web build, as listed in the PR.

| # | Platform | Scenario | Expected | Result |
|---|---|---|---|---|
| D-1 | iPhone (390 x 844) | Join a Lynk with 9 or more people, camera on for all. Open View, pick Grid | 2 x 4 tiles, page band reads "People 1 to 8 of 50" (with 50 people), previous button dimmed on page 1 | NOT VERIFIED |
| D-2 | iPhone, VoiceOver on | From D-1, tap Next page | VoiceOver says "People 9 to 16 of 50" once; no tile video restarts | NOT VERIFIED |
| D-3 | Android, TalkBack on | As D-2 | TalkBack reads the page text through the live region once per change | NOT VERIFIED |
| D-4 | Mid-range Android | Grid, "More tiles" is not wired yet, so use page 2+ with 25 or more cameras on | At most 12 tiles draw video; the rest show the avatar with "video paused to save data" in their label and their audio keeps playing | NOT VERIFIED |
| D-5 | iPhone + second device | Second device talks for 2 s | Speaking ring on the talker's tile from Fishjam `useVAD`; in Speaker view the main tile moves to the talker after about 1.5 s and back after 1 s of quiet | NOT VERIFIED |
| D-6 | Any phone, 2 hosts + 5 guests | View: Hosts | Both hosts side by side in the top half, guests below in pages of 6 | NOT VERIFIED |
| D-7 | Web 1440 x 900 | 2 hosts + 10 guests, View: Hosts | Both hosts in one row; guest pages with "Guests 1 to n of 10" | NOT VERIFIED |
| D-8 | Web, network panel | 30 cameras on, Grid page 1 | Remote camera tracks outside the decode list request the low simulcast layer (`setReceivedQuality`); check inbound video bitrate drops for those tracks | NOT VERIFIED |
| D-9 | iPhone | Remote talker on another page in Grid | "Ana is speaking" chip appears above the tiles; tapping it goes to their page | NOT VERIFIED |
| D-10 | iPhone | Chat sheet: swipe down to close | Chat closes and the chat flag clears (`onDidDismiss`) | NOT VERIFIED |
| D-11 | Android | Guest refused with the full-room sheet | No heartbeat requests while the sheet is up (network log) | NOT VERIFIED |
| D-12 | iPhone | Each control in the bar: tap once | One haptic per tap, never two | NOT VERIFIED |
| D-13 | iPhone, Accessibility Inspector | Room controls and page buttons | Every hit area is at least 44 x 44 pt | NOT VERIFIED |
