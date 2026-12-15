// In-memory stand-in for the five functions of
// 20261203110000_event_lynk_live_notice_delivery.sql, statement for statement,
// for harnesses that fake the database. It keeps its two tables in `tables`.
// scripts/test-event-lynk-live-notice-delivery.cjs runs the notice module
// against the real functions.
const assert = require('node:assert/strict');

function liveNoticeRecord({ tables, isLive, now = Date.now }) {
  tables.event_lynk_live_notices ??= [];
  tables.event_lynk_live_notice_deliveries ??= [];
  const notice = (eventId) => tables.event_lynk_live_notices.find((row) => row.event_id === eventId);
  const delivery = (eventId, recipient) => tables.event_lynk_live_notice_deliveries
    .find((row) => row.event_id === eventId && row.recipient_id === recipient);
  const enroll = (eventId, recipients) => [...new Set(recipients)].forEach((recipient) => {
    if (!delivery(eventId, recipient)) tables.event_lynk_live_notice_deliveries.push({
      event_id: eventId, recipient_id: recipient, in_app_sent_at: null, push_state: 'queued', push_attempts: 0 });
  });
  return {
    begin_event_lynk_live_notice({ p_event_id, p_actor, p_max_attempts, p_window_seconds }) {
      const event = tables.events.find((row) => row.id === p_event_id);
      const applicable = !!event && event.location_type === 'virtual' && event.lynk_room_id != null &&
        !['cancelled', 'deleted'].includes(event.status ?? '') && isLive(p_event_id);
      if (applicable && p_actor && !notice(p_event_id)) tables.event_lynk_live_notices.push({
        event_id: p_event_id, actor: p_actor, state: 'sending', attempts: 0, last_error: null, created_at: now(), updated_at: now() });
      const row = notice(p_event_id);
      if (!row) return { state: 'not_applicable' };
      if (row.state !== 'sending') return { state: row.state, attempts: row.attempts };
      const reason = !applicable ? 'room_no_longer_live' : row.attempts >= p_max_attempts ? 'attempts_exhausted'
        : row.created_at < now() - p_window_seconds * 1000 ? 'window_expired' : null;
      if (reason) {
        Object.assign(row, { state: 'failed', updated_at: now(), last_error: [reason, row.last_error].filter(Boolean).join(': ') });
        return { state: 'failed', gave_up: true, attempts: row.attempts, last_error: row.last_error };
      }
      Object.assign(row, { attempts: row.attempts + 1, updated_at: now() });
      return { state: 'sending', attempts: row.attempts, actor: row.actor };
    },
    deliver_event_lynk_live_in_app({ p_event_id, p_recipients, p_actor_id, p_payload }) {
      if (notice(p_event_id)?.state !== 'sending') return 0;
      enroll(p_event_id, p_recipients);
      const owed = tables.event_lynk_live_notice_deliveries
        .filter((row) => row.event_id === p_event_id && p_recipients.includes(row.recipient_id) && row.in_app_sent_at == null);
      owed.forEach((row) => {
        row.in_app_sent_at = now();
        tables.notifications.push({ recipient_id: row.recipient_id, actor_id: p_actor_id, type: 'event_broadcast',
          entity_type: 'event', entity_id: String(p_event_id), entity_payload: p_payload });
      });
      return owed.length;
    },
    claim_event_lynk_live_pushes({ p_event_id, p_recipients }) {
      if (notice(p_event_id)?.state !== 'sending') return [];
      enroll(p_event_id, p_recipients);
      const owed = tables.event_lynk_live_notice_deliveries
        .filter((row) => row.event_id === p_event_id && p_recipients.includes(row.recipient_id) && row.push_state === 'queued');
      owed.forEach((row) => { row.push_state = 'sending'; row.push_attempts += 1; });
      return owed.map((row) => row.recipient_id);
    },
    complete_event_lynk_live_pushes({ p_event_id, p_recipients, p_outcome }) {
      assert.ok(['sent', 'no_device', 'unconfirmed', 'retry'].includes(p_outcome));
      const claimed = tables.event_lynk_live_notice_deliveries
        .filter((row) => row.event_id === p_event_id && p_recipients.includes(row.recipient_id) && row.push_state === 'sending');
      claimed.forEach((row) => { row.push_state = p_outcome === 'retry' ? 'queued' : p_outcome; });
      return claimed.length;
    },
    settle_event_lynk_live_notice({ p_event_id, p_recipients, p_error }) {
      const row = notice(p_event_id);
      if (!row) return { state: 'not_applicable' };
      const listed = [...new Set(p_recipients ?? [])].map((recipient) => delivery(p_event_id, recipient));
      const inAppOwed = listed.filter((d) => !d || d.in_app_sent_at == null).length;
      const pushOwed = listed.filter((d) => !d || d.push_state === 'queued').length;
      const unconfirmed = listed.filter((d) => d && ['sending', 'unconfirmed'].includes(d.push_state)).length;
      if (row.state === 'sending') {
        if (p_recipients != null && inAppOwed === 0 && pushOwed === 0) Object.assign(row, { state: 'sent', last_error: p_error || null });
        else row.last_error = p_error || row.last_error;
        row.updated_at = now();
      }
      return { state: row.state, attempts: row.attempts, in_app_owed: inAppOwed, push_owed: pushOwed, push_unconfirmed: unconfirmed };
    },
  };
}

module.exports = { liveNoticeRecord };
