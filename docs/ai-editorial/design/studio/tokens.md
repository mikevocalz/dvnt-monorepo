# AI Studio tokens

The implementation reuses DVNT tokens already present in the web app.

## Existing tokens

- Canvas: `--dvnt-bg` `#07090c`
- Surface: `--dvnt-surface` `#0e1318`
- Text: `--dvnt-text` `#fafaf9`
- Dim text: `--dvnt-text-dim`
- Primary blue: `--dvnt-accent` `#379ed8`
- Secondary purple: `--dvnt-accent-2` `#b07ec9`
- Brand gradient: `--dvnt-grad`
- Hairline: `--dvnt-hairline`

## Scoped studio choices

All studio rules live in `apps/web/src/app/(frontend)/ai-studio/studio.css` and use the `aistudio-` prefix.

- Radius: 12 px controls, 16 px inner cards, 22 px major cards
- Surface treatment: translucent near-black panels with a light hairline
- Good: green-tinted border and text for active, approved and present states
- Warning: amber-tinted border and text for paused, review and missing configuration states
- Danger: red-tinted border and text for failed, rejected, missing key and emergency states
- Focus: 3 px `#66d7ff` outline with 3 px offset

No global application CSS was edited.
