# Navigation

The app and the site draw their primary navigation from one list and one placement policy. This page describes both, and the one device the policy cannot yet identify.

All paths below are under `packages/app`.

## The registry

`lib/navigation/registry.ts` exports `NAV_REGISTRY`, the single list of primary destinations. Array order is display order on every surface.

| Destination | App path | Site path | Surfaces | Signed-out visitor |
| --- | --- | --- | --- | --- |
| Home | `/(protected)/(tabs)` | `/feed` | all four | allowed |
| Events | `/(protected)/(tabs)/events` | `/events` | all four | allowed |
| Create | `/(protected)/(tabs)/create` | `/feed/create` | all four | sign-in gate |
| Blog | none | `/blog` | web rail | allowed |
| Search | `/(protected)/search` | `/feed/search` | web rail | sign-in gate |
| Activity | `/(protected)/(tabs)/activity` | `/notifications` | all four | sign-in gate |
| Messages | `/(protected)/messages` | `/feed/messages` | web rail | sign-in gate |
| Game Night | `/(protected)/game-night` | `/game-night` | web rail | sign-in gate |
| Profile | `/(protected)/(tabs)/profile` | `/feed/profile` | all four | sign-in gate |

The four surfaces are:

- `tab`: the native bottom tabs, on phones.
- `rail`: the native right rail, on tablets and foldables.
- `web-rail`: the site's side rail, at 768px and wider.
- `web-tab`: the site's bottom tab bar, below 768px.

Create is an action, not a tab. Every surface renders it as a button.

To add, rename or reorder a destination, edit `NAV_REGISTRY`. Icons are stored as names, so the file loads under `node --test`; each surface maps the names to its own icon components. Secondary destinations belong to the drawer, in `features/navigation/drawer-destinations.ts`. A test in `lib/navigation/registry.test.ts` keeps the two lists from offering the same place twice on native.

## The device policy

`lib/navigation/adaptive-navigation.ts` decides where the primary navigation sits. It is a pure function with no `react-native` import.

| Device | Placement |
| --- | --- |
| iOS or Android phone | Bottom tabs, in portrait and in landscape. A wide landscape window does not make a phone a tablet. |
| iOS or Android tablet or foldable | A rail on the physical right edge at every window width, including a 320pt split view and a folded cover screen. The chrome does not change sides as the window resizes. |
| Web | The site's own navigation. The policy returns `website-header` and never asks the site for a rail. |
| Any other platform | Falls back to window width: a rail from the `expanded` class up, bottom tabs below it. |

Details that follow from the code:

- The rail is on the physical right in right-to-left locales too. `isRTL` is accepted and ignored on purpose.
- The rail shows labels beside icons only in the `extraLarge` width class. The width classes are in `lib/theme/layout.ts`.
- On iOS, a safe-area inset of 64pt or more on the right edge is treated as a system-reserved column. The rail then sits inside that column instead of beside it.
- On a tablet or foldable the Menu button moves to the foot of the rail. On a phone it stays in the header.

### How a device is classified

`lib/navigation/device-family.ts` derives the family from what React Native reports without a native module:

- **iOS:** `Platform.isPad` identifies a tablet.
- **Android:** there is no tablet flag. A display whose short edge is 600dp or more is a tablet. The policy reads the display, not the window, so a tablet in split-screen keeps its rail.
- **Foldable:** a display that was wide earlier in the session and no longer is can only be a folded foldable. `lib/navigation/device-family-store.ts` remembers that the display has been seen wide.

`lib/navigation/use-adaptive-navigation-placement.ts` feeds the live window, display and safe area into the policy and re-renders on rotation, resize and fold.

## The shell

`lib/navigation/shell-model.ts` turns a placement into what is on screen:

- `shellSurfaces` returns which primary surface is drawn and where Menu lives. On native exactly one of the tab bar and the rail is on screen. On web it draws neither, because the site has its own.
- `selectedEntryId` picks the one selected destination for a path. The deepest match wins, so `/feed/search` selects Search and not Home.
- `navigationBadges` maps unread counts to destinations and drops zero, negative and non-finite values.

The components that render the answer:

| Surface | Component |
| --- | --- |
| Native tabs and rail | `components/adaptive-rail/AdaptiveTabsShell.tsx` and `AdaptiveRail.tsx` |
| Site rail | `components/app-shell.web.tsx` |
| Site tab bar | `components/web-tab-bar.web.tsx` |

`AdaptiveTabsShell` keeps the tab navigator as the first child of the same view in every placement. A rotation or a fold changes a prop and a sibling, so the tabs do not remount. Rail geometry is a pure function in `lib/navigation/rail-layout.ts`.

## Known gap: no native fold detection

The repository has no native module that reports a hinge or a posture. `use-adaptive-navigation-placement.ts` always passes `folds: []`.

The effect: a foldable that has been folded since launch and never opened reports exactly what a phone reports, so it gets bottom tabs until the member unfolds it once. After that the session remembers and the rail stays through later folds.

A test named `KNOWN GAP` in `lib/navigation/device-family.test.ts` pins this behaviour. When a fold module is added, pass its regions as `folds` and rewrite that test.

## Tests

The policy, the registry and the shell model are pure, so you can run their tests without a device. From the repository root:

```bash
node --test packages/app/lib/navigation/*.test.ts
```

## Related

- [features/ticket-routes-and-drawer.md](./features/ticket-routes-and-drawer.md) covers the drawer rows and the ticket routes.
- [features/unread-navigation-badges.md](./features/unread-navigation-badges.md) defines what each badge counts.
