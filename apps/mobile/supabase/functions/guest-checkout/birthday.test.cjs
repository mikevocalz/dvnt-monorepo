const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./discounts-fixture.cjs');
const eventId = 133;
const now = Date.parse('2026-12-04T16:00:00Z');

function afterPlay(event = {}) {
  return fixture({ now, projectSelect: true,
    event: { id: eventId, nsfw: true, age_restriction: '21+', ...event },
    tier: { event_id: eventId },
  });
}

test('AFTER PLAY supports account-free 21+ purchase without storing or forwarding the birthday', async () => {
  const f = afterPlay();
  const quote = await f.quote({ event_id: eventId });
  assert.equal(quote.data.ok, true);
  assert.equal(f.writes.length, 0);
  const dob = '2005-12-04';
  const result = await f.pay({ event_id: eventId, guest_birthday: dob, expected_quote_key: quote.data.quote.quote_key });
  assert.equal(result.data.ok, true, JSON.stringify(result.data));
  assert.equal(f.stripe.length, 1);
  assert.deepEqual(f.profileCalls, []);
  assert.ok(!JSON.stringify([f.tables.orders, f.writes, f.stripe, f.emails, f.logs]).includes(dob));
});

test('missing, invalid, future and underage birthdays stop before a hold or charge', async () => {
  for (const date of [undefined, '', '2005-12-05', '2005-02-30', '2028-01-01']) {
    const f = afterPlay();
    const r = await f.pay({ event_id: eventId, guest_birthday: date });
    assert.match(r.data.error.code, /^birthday_/);
    assert.equal(f.writes.length, 0);
    assert.equal(f.stripe.length, 0);
  }
});

test('an unrelated Spicy, hidden or private event does not gain guest access', async () => {
  const cases = [
    [1, fixture({ event: { nsfw: true, age_restriction: '21+' }, projectSelect: true })],
    [133, afterPlay({ visibility: 'private' })], [133, afterPlay({ is_hidden: true })],
    [133, afterPlay({ publish_at: '2099-01-02' })], [133, afterPlay({ age_restriction: '18+' })],
  ];
  for (const [id, f] of cases) {
    assert.equal((await f.quote({ event_id: id })).status, 404);
    assert.equal((await f.pay({ event_id: id })).status, 404);
    assert.equal(f.writes.length, 0);
  }
});

test('other public events require a valid birthday and enforce only their configured age threshold', async () => {
  const f = fixture({ now, event: { age_restriction: '18+' } });
  assert.equal((await f.pay({ guest_birthday: undefined })).data.error.code, 'birthday_required');
  assert.equal((await f.pay({ guest_birthday: '2008-12-05' })).data.error.code, 'birthday_age_restricted');
  assert.equal((await f.pay({ guest_birthday: '2008-12-04' })).data.ok, true);
});
