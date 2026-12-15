# DVNT documentation

Every reference page is listed once, under the question it answers. To run the project for the first time, start with the [root README](../README.md).

File names are lower-case kebab-case with no dates. Decision records live in [adr/](./adr) with one numbering.

## Start

How do I run it?

- [../README.md](../README.md): what the repository contains, prerequisites, quick start.
- [../CONTRIBUTING.md](../CONTRIBUTING.md): branches, the checks a change must pass, patches, dependency holds.
- [../apps/mobile/README.md](../apps/mobile/README.md): the Expo app and the Supabase project.
- [../apps/web/README.md](../apps/web/README.md): the Next.js site.
- [../apps/web-vite/README.md](../apps/web-vite/README.md): the Payload CLI runner.

## Build

How do I change it?

### Rules and structure

- [code-standards.md](./code-standards.md): feature layout, platform files, stores and the import boundaries lint enforces.
- [engineering-contract.md](./engineering-contract.md): the payments and identity invariants every change must keep.
- [architecture/structure-target.md](./architecture/structure-target.md): the feature-first layout of `packages/app` and how it was reached.
- [navigation.md](./navigation.md): the destination registry, the device policy and the adaptive shell.
- [port-parity-manifest.md](./port-parity-manifest.md): which screens exist on the web and the wiring debt the parity verifier reports.

### Design

- [design/design-system.md](./design/design-system.md): colour, type and spacing tokens for events and ticketing.
- [design/design-language.md](./design/design-language.md): colour roles, surfaces and primitives for onboarding and auth screens.
- [design/landing-page.md](./design/landing-page.md): scroll architecture of the marketing landing page.

### Features

- [features/blog-youtube-embeds.md](./features/blog-youtube-embeds.md): add a YouTube video to a blog article.
- [features/event-color-extraction.md](./features/event-color-extraction.md): how an event's dominant flyer colour is computed and stored.
- [features/member-map-location.md](./features/member-map-location.md): nearby member avatars and the location controls.
- [features/native-live-photo-web-handoff.md](./features/native-live-photo-web-handoff.md): import a Live Photo into a web draft through the iOS app.
- [features/story-share-attribution.md](./features/story-share-attribution.md): share a post or event to a story with attribution.
- [features/ticket-routes-and-drawer.md](./features/ticket-routes-and-drawer.md): ticket routes, drawer rows and tabs.
- [features/unread-navigation-badges.md](./features/unread-navigation-badges.md): what the Activity and Messages badges count.
- [features/web-events-map.md](./features/web-events-map.md): the map view on the web Events page.
- [events/attendee-privacy.md](./events/attendee-privacy.md): which events hide their attendee lists.

### Ticketing

- [ticketing/attendee-search.md](./ticketing/attendee-search.md): organizer roster search and the narrower scanner search.
- [ticketing/automatic-ticket-receipts.md](./ticketing/automatic-ticket-receipts.md): when a receipt email is queued.
- [ticketing/cart-payment-recovery.md](./ticketing/cart-payment-recovery.md): recover a paid cart after a failed payment attempt.
- [ticketing/comp-ticket-quantity.md](./ticketing/comp-ticket-quantity.md): up to three comp tickets per recipient and tier.
- [ticketing/delayed-tier-sale-window-rollout.md](./ticketing/delayed-tier-sale-window-rollout.md): delayed tiers and cart sale windows.
- [ticketing/event-management-permissions.md](./ticketing/event-management-permissions.md): what each event role can do.
- [ticketing/event-widget-release.md](./ticketing/event-widget-release.md): the organizer event widget that links to checkout.
- [ticketing/free-rsvp-financials.md](./ticketing/free-rsvp-financials.md): free RSVPs carry no organizer fee.
- [ticketing/free-ticket-self-service.md](./ticketing/free-ticket-self-service.md): what a holder of a free ticket can do.
- [ticketing/free-units-accounting-release.md](./ticketing/free-units-accounting-release.md): zero-price units incur no flat fee.
- [ticketing/guest-free-atomic-issuance.md](./ticketing/guest-free-atomic-issuance.md): free guest tickets issue in one transaction.
- [ticketing/guest-promo-checkout.md](./ticketing/guest-promo-checkout.md): promo codes in signed-out checkout.
- [ticketing/member-promoter-code-hotfix.md](./ticketing/member-promoter-code-hotfix.md): manual promoter codes in member checkout.
- [ticketing/organizer-count-contract.md](./ticketing/organizer-count-contract.md): what each organizer metric counts.
- [ticketing/organizer-embed-flow.md](./ticketing/organizer-embed-flow.md): organizer-generated ticket embeds.
- [ticketing/organizer-free-ticket-cancellation.md](./ticketing/organizer-free-ticket-cancellation.md): cancel an incorrectly issued free ticket.
- [ticketing/organizer-platform-fees.md](./ticketing/organizer-platform-fees.md): the monthly platform-fee total on the organizer dashboard.
- [ticketing/paid-atomic-issuance.md](./ticketing/paid-atomic-issuance.md): single-tier paid tickets issue in one transaction.
- [ticketing/phone-comps.md](./ticketing/phone-comps.md): why DVNT does not send SMS for phone comps.
- [ticketing/reminder-reliability.md](./ticketing/reminder-reliability.md): pre-event reminder delivery.
- [ticketing/repeat-ticket-service-purchases.md](./ticketing/repeat-ticket-service-purchases.md): repeat purchases and separate service credentials.
- [ticketing/scanner-staff-isolation.md](./ticketing/scanner-staff-isolation.md): who can scan, and the per-session rate limit.
- [ticketing/ticket-wallet-service-purchases.md](./ticketing/ticket-wallet-service-purchases.md): buy a service from the ticket screen.
- [ticketing/transfer-recipient-reliability.md](./ticketing/transfer-recipient-reliability.md): how a transfer resolves its recipient.

### Sneaky Lynk and Game Night

- [lynk/checkout-slot-rollout.md](./lynk/checkout-slot-rollout.md): one checkout slot per host.
- [lynk/discovery-presence.md](./lynk/discovery-presence.md): which rooms discovery shows as live.
- [lynk/room-end-reliability.md](./lynk/room-end-reliability.md): what happens when a host ends a room.
- [lynk/screen-share-host-spotlight.md](./lynk/screen-share-host-spotlight.md): screen share and host pin rules.
- [lynk/shared-links-and-events.md](./lynk/shared-links-and-events.md): room links and event-linked rooms.
- [lynk/tipping-risk-and-plan.md](./lynk/tipping-risk-and-plan.md): the eligibility contract for in-room tipping.
- [game-night/game-rules.md](./game-night/game-rules.md): player-facing rules, as the server enforces them.
- [game-night/rive-hud.md](./game-night/rive-hud.md): the motion contract for the score rail and result panel.
- [game-night/rive-room-reactions.md](./game-night/rive-room-reactions.md): room reactions.
- [game-night/typography.md](./game-night/typography.md): the deck typeface and its licence status.

### Watch

- [watch/app-fit.md](./watch/app-fit.md): the ticket, QR and sync contract the watch reuses.
- [watch/broadcast-fit.md](./watch/broadcast-fit.md): how event broadcasts reach the watch.

## Ship

How do I release it?

### Deploying

- [release/vercel-deployment.md](./release/vercel-deployment.md): deploy the site.
- [watch/eas-signing.md](./watch/eas-signing.md): sign the watch target and extensions on EAS.
- [release/release-regression-gate.md](./release/release-regression-gate.md): the scenarios a release must pass.

### Release checklists and acceptance

- [release/account-map-consent-v3.md](./release/account-map-consent-v3.md): roll out account-wide map consent.
- [release/adult-trust-and-expulsion.md](./release/adult-trust-and-expulsion.md): adult access and repeat-expulsion checks.
- [release/browser-original-image-boundary.md](./release/browser-original-image-boundary.md): what the browser image tests do and do not prove.
- [release/dm-reactions.md](./release/dm-reactions.md): release checklist for DM reactions.
- [release/dvnt-comms-delivery.md](./release/dvnt-comms-delivery.md): verify message, email and comp delivery.
- [release/dvnt-creator-offer-decisions.md](./release/dvnt-creator-offer-decisions.md): creator-offer decisions the owner must record.
- [release/dvnt-media-device-acceptance.md](./release/dvnt-media-device-acceptance.md): device acceptance for media and stories.
- [release/dvnt-private-event-release.md](./release/dvnt-private-event-release.md): acceptance for private events and ticketed rooms.
- [release/dvnt-prod-release-monitoring.md](./release/dvnt-prod-release-monitoring.md): the production evidence gate.
- [release/member-map-backend.md](./release/member-map-backend.md): backend gate for the member map.
- [release/native-live-photo-acceptance.md](./release/native-live-photo-acceptance.md): device acceptance for Live Photos.
- [release/private-follow-compatibility.md](./release/private-follow-compatibility.md): installed-client compatibility for private follows.
- [payments/complimentary-vip-grants.md](./payments/complimentary-vip-grants.md): prepare and apply complimentary membership grants.
- [payments/external-receipt-guard-rollout.md](./payments/external-receipt-guard-rollout.md): roll out the external-payment guard.
- [payments/external-receipt-reconciliation-preflight.md](./payments/external-receipt-reconciliation-preflight.md): reconcile an external promoter receipt before any payout.
- [payments/host-payout-setup-email.md](./payments/host-payout-setup-email.md): the disabled draft of the host payout setup email.
- [payments/test-plan.md](./payments/test-plan.md): the payments test plan.

### Runbooks

- [runbooks/cart-hold-cleanup.md](./runbooks/cart-hold-cleanup.md): the job that releases expired ticket holds.
- [runbooks/notify-sale-open.md](./runbooks/notify-sale-open.md): the job that sends on-sale pushes.
- [runbooks/payouts-release.md](./runbooks/payouts-release.md): the legacy payout endpoint, and why you do not re-run it.
- [runbooks/reconcile-orders.md](./runbooks/reconcile-orders.md): reconcile pending orders against Stripe.
- [runbooks/spotlight-expiry.md](./runbooks/spotlight-expiry.md): expire spotlight campaigns.
- [runbooks/errorrecovery-sigabrt.md](./runbooks/errorrecovery-sigabrt.md): diagnose the iOS `ErrorRecovery.crash()` abort.
- [ticketing/paid-ticket-recovery-runbook.md](./ticketing/paid-ticket-recovery-runbook.md): monitor and recover paid ticket allocation.
- [incidents/didit-verification-unavailable.md](./incidents/didit-verification-unavailable.md): the identity-verification outage and its fix.

### Observability and budgets

- [observability/sentry-budget.md](./observability/sentry-budget.md): the Sentry quota model.
- [observability/operational-patterns.md](./observability/operational-patterns.md): how to verify each Sentry product.
- [perf/bundle-size-baseline.md](./perf/bundle-size-baseline.md): measured bundle sizes behind `pnpm check:bundle`.

## Understand

Why is it this way?

### Architecture

- [architecture/overview.md](./architecture/overview.md): clients, site, functions, database, auth, payments and video.
- [architecture/runtime-topology.md](./architecture/runtime-topology.md): which runtime each workload runs on, and the one network layer.
- [../packages/cms/docs/auth-contract.md](../packages/cms/docs/auth-contract.md): who issues sessions and how the id spaces map.
- [lynk/moq-transport.md](./lynk/moq-transport.md): the room model and the Media over QUIC transport.
- [payments/entitlement-model.md](./payments/entitlement-model.md): two payment rails, one entitlement row.
- [payments/existing-payment-audit.md](./payments/existing-payment-audit.md): the payment functions that predate the entitlement model.
- [payments/integration-matrix.md](./payments/integration-matrix.md): what payment tests prove in CI and what needs a processor account.
- [payments/processor-risk.md](./payments/processor-risk.md): why Stripe is acceptable for the web rail.
- [payments/checkout-outcome-reporting.md](./payments/checkout-outcome-reporting.md): how checkout outcomes and platform fees are reported.
- [payments/promoter-exact-row-reference.md](./payments/promoter-exact-row-reference.md): a test-only reference for exact-row payout reservation.
- [perf/metro-tree-shaking.md](./perf/metro-tree-shaking.md): why Metro tree shaking is off.
- [spikes/rn-runtimes.md](./spikes/rn-runtimes.md): evaluation of secondary React Native runtimes and Nitro fetch.

### Decision records

- [adr/001-video-upload-preparation-and-transport.md](./adr/001-video-upload-preparation-and-transport.md): video upload preparation and transport.
- [adr/002-game-night-dependency-baseline.md](./adr/002-game-night-dependency-baseline.md): Game Night GPU dependencies.
- [adr/003-game-night-table-renderer.md](./adr/003-game-night-table-renderer.md): what draws the card table on the web.
- [adr/004-ticket-addon-ownership-and-units.md](./adr/004-ticket-addon-ownership-and-units.md): who owns ticket add-ons and how they are counted.
- [adr/005-charge-settlement-model.md](./adr/005-charge-settlement-model.md): the charge and settlement model.
- [adr/006-promoter-accounts.md](./adr/006-promoter-accounts.md): payout accounts for promoters.
- [adr/007-promoter-payout-policy.md](./adr/007-promoter-payout-policy.md): commission, attribution and door-access policy.
- [adr/008-barrels-and-startup-time.md](./adr/008-barrels-and-startup-time.md): barrels are optional on hot paths.
- [adr/009-boost-billing-route.md](./adr/009-boost-billing-route.md): how a Home-feed boost is paid for.

### Security

- [security/all-follow-owner-approval.md](./security/all-follow-owner-approval.md): every new follow needs the owner's approval.
- [security/anon-write-inventory.md](./security/anon-write-inventory.md): tables with policies that let anonymous callers write.
- [security/comment-like-access.md](./security/comment-like-access.md): authorization for comment likes.
- [security/comment-update-lockdown.md](./security/comment-update-lockdown.md): who can update a comment.
- [security/notification-privacy-rollout.md](./security/notification-privacy-rollout.md): the notification privacy change and its prerequisites.
- [security/post-cache-access-generation.md](./security/post-cache-access-generation.md): stale cached posts after access is revoked.
- [security/profile-effective-privacy.md](./security/profile-effective-privacy.md): how a profile's effective privacy is derived.
- [security/protected-post-engagement.md](./security/protected-post-engagement.md): who can read likes on a protected post.
- [security/protected-post-media-delivery.md](./security/protected-post-media-delivery.md): authorized delivery of protected post media.

The three `.sql` files in [security/](./security) are read by tests under `scripts/` and `apps/mobile/supabase/functions/toggle-follow`. Do not move them without updating those tests.

## Elsewhere

- `apps/mobile/docs/` holds app-specific guides for calls, universal links, email templates and over-the-air updates.
- `docs/dependencies/` holds the dependency ledger described in [CONTRIBUTING.md](../CONTRIBUTING.md#dependency-holds).
- `internal/` holds records of how changes were built: handoffs, dated QA logs, evidence captures and prompts. It is excluded from archives by `.gitattributes`.
