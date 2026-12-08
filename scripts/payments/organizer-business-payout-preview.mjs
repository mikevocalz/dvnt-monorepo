import {
  assessOrganizerPayoutOrder,
  evaluateFuturePromoterSchedule,
} from './promoter-preflight.mjs';

const MAX_EVIDENCE_AGE_MS = 300_000;
const present = value => typeof value === 'string' && value.trim().length > 0;

/**
 * Offline policy preview. No scheduler, provider client, credentials or writes.
 * The existing date evaluator is the shared event-local two-business-day rule.
 * A ready result is not authorization to transfer money.
 */
export function previewOrganizerBusinessPayout(snapshot, policy, now) {
  const event = snapshot?.event;
  const schedule = evaluateFuturePromoterSchedule(event, policy, now);
  const result = (status, reason = null) => ({
    status, reason, localReleaseDate: schedule.localReleaseDate,
    executionAllowed: false, bankArrivalDate: null,
  });

  if (schedule.status === 'blocked') return result('blocked', schedule.blocker);
  if (schedule.status === 'scheduled') return result('scheduled');

  const observed = Date.parse(snapshot.observedAt);
  if (!Number.isFinite(observed) || observed > now || now - observed > MAX_EVIDENCE_AGE_MS) {
    return result('blocked', 'fresh_evidence_required');
  }
  const business = snapshot.business;
  const source = snapshot.source;
  if (!present(event.organizerBusinessId) || business?.businessId !== event.organizerBusinessId ||
      business.ownershipVerified !== true || !present(business.connectedAccountId)) {
    return result('blocked', 'organizer_business_destination_unverified');
  }
  if (source?.eventId !== event.id || source.reconciled !== true ||
      source.priorOperationResolved !== true) {
    return result('blocked', 'source_or_prior_operation_unverified');
  }
  if (source.state === 'already_allocated') {
    if (source.allocatedAccountId !== business.connectedAccountId) {
      return result('blocked', 'prior_allocation_destination_mismatch');
    }
    return result('already_allocated_check_stripe');
  }
  if (source.state === 'no_net_due') return result('nothing_due');
  if (source.state !== 'platform_funded' || source.availableForOrganizerNet !== true) {
    return result('blocked', 'available_source_funds_unverified');
  }
  if (business.transferCapabilityActive !== true || business.bankPayoutDetailsReady !== true) {
    return result('blocked', 'business_stripe_not_ready');
  }
  const order = assessOrganizerPayoutOrder(snapshot.promoterOrder, event.id, now);
  if (!order.promoterFirstSatisfied) return result('blocked', order.blocker);

  // No extra reserve clock, approval-delay field, or waiting period is applied.
  return result('eligible_for_verified_worker');
}
