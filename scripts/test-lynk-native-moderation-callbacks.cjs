/** Moderation through the production native room route, rendered in happy-dom.
 * Each case presses the control a person would press: a stage tile, the action
 * sheet, the roster, the hand queue or the bulk microphone control. The media
 * SDK hook, moderation API, alerts, auth and navigation are controlled fakes
 * (scripts/lib/lynk-native-room-fixture.cjs). No device or relay test. */
const assert = require('node:assert/strict');
const { renderNativeRoom, participant } = require('./lib/lynk-native-room-fixture.cjs');

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const tile = (h, name) => h.node.querySelector(`[aria-label^="${name},"]`);
const sheet = (h) => h.node.querySelector('[role="dialog"]');
const roster = (h) => h.node.querySelector('[data-modal]');
const queue = (h) => h.node.querySelector('[data-bottom-sheet]');
const busy = (element) => element?.getAttribute('aria-disabled') === 'true';
const toastText = (h) => JSON.stringify(h.r.toasts);
const handRaised = (h, name) => !!tile(h, name)?.getAttribute('aria-label').includes('hand raised');

// A remote host is present whenever the local member is not the host.
const membersFor = (role) => [
  participant(0, 'host', { username: 'Room Host', displayName: 'Room Host' }),
  participant(1, 'co-host'), participant(2, 'moderator'), participant(3), participant(4),
].filter((member) => role !== 'host' || member.userId !== 'guest-0');

async function enter(role = 'host') {
  const h = await renderNativeRoom({ role, participants: membersFor(role) });
  await h.joinFromPrejoin();
  assert.ok(tile(h, 'Person 3'), 'admitted room renders the stage');
  return h;
}
async function openActions(h, name) {
  await h.longPress(tile(h, name));
  assert.ok(sheet(h), `actions open for ${name}`);
}
const raiseHands = (h, ...ids) => h.emitMembers(ids.map((userId) => ({ userId, status: 'active', handRaised: true })));
async function openQueue(h) {
  await h.click(h.node.querySelector('[aria-label^="Open hand queue"]'));
  assert.ok(queue(h), 'hand queue opens');
}
async function section(name, body) {
  try { await body(); } catch (error) { error.message = `${name}: ${error.message}`; throw error; }
}
const roomState = (h) => h.r.videoRoom.getState();

// Changes that must revoke a confirmation, a token lookup or a late answer.
const staleChanges = {
  'target became host': (h) => h.setRoom({ participants: roomState(h).participants.map((p) => p.userId === 'guest-3' ? { ...p, role: 'host' } : p) }),
  'target left': (h) => h.setRoom({ participants: roomState(h).participants.filter((p) => p.userId !== 'guest-3') }),
  'actor demoted': (h) => h.setRoom({ localUser: { ...roomState(h).localUser, role: 'co-host' } }),
  'leave in progress': async (h) => { h.r.endGate = new Promise(() => {}); await h.click(h.byLabel('End Lynk options')); await h.pressAlert('End for everyone'); },
  'room ended': (h) => h.emitRoomRow({ uuid: h.ROOM_ID, status: 'ended' }),
  'ejected': (h) => h.setRoom({ isEjected: true }),
  'no longer admitted': (h) => h.setRoom({ isAdmitted: false }),
  'SDK room status ended': (h) => h.setRoom({ room: { ...roomState(h).room, status: 'ended' } }),
  'account A to B to A': (h) => h.act(() => { const a = h.r.auth.getState(); h.r.auth.setState({ user: { id: 'other', authId: 'other' } }); h.r.auth.setState(a); }),
  'signed out and in': (h) => h.act(() => { h.r.auth.setState({ isAuthenticated: false, authStatus: 'unauthenticated' }); h.r.auth.setState({ isAuthenticated: true, authStatus: 'authenticated' }); }),
};

(async () => {
  await section('role matrix', async () => {
    for (const role of ['host', 'co-host', 'moderator', 'participant', 'speaker']) {
      const h = await enter(role);
      try {
        const moderator = ['host', 'co-host', 'moderator'].includes(role);
        assert.equal(tile(h, 'host_me').__rn.onLongPress, undefined, `${role}: own tile never opens actions`);
        if (role !== 'host') assert.equal(tile(h, 'Room Host').__rn.onLongPress, undefined, `${role}: host tile is protected`);
        if (!moderator) {
          assert.equal(tile(h, 'Person 3').__rn.onLongPress, undefined, `${role}: no stage moderation`);
          await h.click(h.node.querySelector('[aria-label^="View 6 people"]'));
          assert.ok(roster(h), `${role}: everyone can open the roster`);
          assert.equal(h.byLabel('Mute Person 3', roster(h)), null, `${role}: no roster moderation`);
          assert.equal(h.r.moderation.length, 0);
          continue;
        }
        await openActions(h, 'Person 3');
        await h.click(h.byLabel('Mute Person 3', sheet(h)));
        assert.deepEqual(h.r.dispatched.at(-1), { method: 'mutePeer', params: { roomId: h.ROOM_ID, targetUserId: 'guest-3' } });
        await h.setRoom({ participants: roomState(h).participants.map((p) => p.userId === 'guest-3' ? { ...p, isMicOn: false } : p) });
        await openActions(h, 'Person 3');
        await h.click(h.byLabel('Let Person 3 unmute', sheet(h)));
        assert.equal(h.r.dispatched.at(-1).method, 'unmutePeer');
        await openActions(h, 'Person 3');
        assert.equal(!!h.byLabel('Make Person 3 a co-host', sheet(h)), role === 'host', `${role}: promotion is host-only`);
        await h.click(h.byLabel('Remove Person 3 from the room', sheet(h)));
        assert.equal(h.r.dispatched.at(-1).method, 'unmutePeer', 'removal waits for confirmation');
        await h.pressAlert('Remove');
        assert.deepEqual(h.r.dispatched.at(-1), { method: 'kickUser', params: { roomId: h.ROOM_ID, targetUserId: 'guest-3', reason: 'Removed by host' } });
        await openActions(h, 'Person 2');
        assert.equal(!!h.byLabel('Remove Person 2 from the room', sheet(h)), role !== 'moderator', `${role}: a moderator cannot remove a peer moderator`);
        await h.click(h.byLabel('Close participant actions'));
        if (role === 'host') {
          await openActions(h, 'Person 4');
          await h.click(h.byLabel('Make Person 4 a co-host', sheet(h)));
          assert.deepEqual(h.r.dispatched.at(-1), { method: 'changeRole', params: { roomId: h.ROOM_ID, targetUserId: 'guest-4', newRole: 'co-host' } });
          await openActions(h, 'Person 1');
          assert.equal(h.byLabel('Make Person 1 a co-host', sheet(h)), null, 'an existing co-host is not promoted again');
          await h.click(h.byLabel('Remove co-host from Person 1', sheet(h)));
          assert.deepEqual(h.r.dispatched.at(-1), { method: 'changeRole', params: { roomId: h.ROOM_ID, targetUserId: 'guest-1', newRole: 'participant' } });
        }
      } finally { await h.close(); }
    }
  });

  await section('one operation per target across panels', async () => {
    const h = await enter('host');
    try {
      const gate = deferred(); h.r.responseGate = gate.promise;
      await openActions(h, 'Person 3');
      await h.click(h.byLabel('Mute Person 3', sheet(h)));
      assert.equal(h.r.moderation.length, 1);
      assert.ok(sheet(h), 'action sheet stays open until the server confirms');
      await h.click(h.byLabel('View 5 people in the room'));
      await h.click(h.byLabel('Remove Person 3 from the room', roster(h)));
      await h.pressAlert('Remove');
      await h.click(h.byLabel('Mute all participants'));
      assert.equal(h.r.moderation.length, 1, 'the roster and the bulk control wait for the pending target operation');
      h.r.responseGate = null; await h.act(() => gate.resolve());
      assert.equal(sheet(h), null, 'a confirmed action closes the sheet');
      assert.match(toastText(h), /Muted/);
    } finally { await h.close(); }
  });

  await section('bulk microphone control', async () => {
    const h = await enter('host');
    try {
      const gate = deferred(); h.r.responseGate = gate.promise;
      await h.click(h.byLabel('Mute all participants'));
      assert.deepEqual(h.r.dispatched.at(-1), { method: 'muteAll', params: { roomId: h.ROOM_ID } });
      assert.ok(h.byLabel('Mute all participants'), 'bulk state is not optimistic');
      await h.click(h.byLabel('Mute all participants'));
      await openActions(h, 'Person 3');
      await h.click(h.byLabel('Mute Person 3', sheet(h)));
      assert.equal(h.r.moderation.length, 1, 'a pending bulk change blocks duplicates and every target');
      await h.click(h.byLabel('Close participant actions'));
      h.r.responseGate = null; await h.act(() => gate.resolve());
      assert.ok(h.byLabel('Allow participants to unmute themselves'), 'bulk state follows the server answer');
      await h.click(h.byLabel('Allow participants to unmute themselves'));
      assert.equal(h.r.dispatched.at(-1).method, 'unmuteAll');
      assert.match(h.r.toasts.at(-1)[2], /choose to unmute/);
      assert.doesNotMatch(toastText(h), /have been unmuted/, 'never promises an opened microphone');
      h.r.moderationFailure = 'throw';
      await h.click(h.byLabel('Mute all participants'));
      assert.match(h.r.toasts.at(-1)[2], /Check your connection/);
      assert.doesNotMatch(toastText(h), /SECRET/);
      assert.ok(h.byLabel('Mute all participants'), 'a failed bulk change keeps the previous state');
      h.r.moderationFailure = null;
      await openActions(h, 'Person 3');
      await h.click(h.byLabel('Mute Person 3', sheet(h)));
      assert.equal(h.r.dispatched.at(-1).method, 'mutePeer', 'a failure always releases the operation lock');
    } finally { await h.close(); }
  });

  await section('hand queue promotion waits for confirmation', async () => {
    const h = await enter('host');
    try {
      await raiseHands(h, 'guest-3', 'guest-4');
      await openQueue(h);
      const invite = () => h.byLabel('Make Person 3 a co-host', queue(h));
      await h.click(invite());
      const confirmation = h.alert();
      assert.match(confirmation.message, /co-host controls/);
      assert.ok(queue(h) && invite(), 'queue stays open with the entry while the confirmation is up');
      assert.ok(busy(invite()), 'the entry is busy while the confirmation is pending');
      await h.click(invite());
      assert.equal(h.native.alerts.length, 1, 'repeat press does not stack confirmations');
      await openActions(h, 'Person 3');
      await h.click(h.byLabel('Mute Person 3', sheet(h)));
      assert.equal(h.r.moderation.length, 0, 'the confirmation holds the target lock for other panels');
      await h.click(h.byLabel('Close participant actions'));
      await h.click(h.byLabel('Clear raised hands from your view'));
      assert.ok(invite(), 'local clearing cannot hide a pending role change');
      await h.act(() => confirmation.buttons.find((b) => b.text === 'Cancel').onPress());
      assert.equal(h.r.moderation.length, 0, 'cancel sends nothing');
      assert.ok(invite() && !busy(invite()), 'cancel keeps the raised hand');
      await h.click(invite());
      await h.act(() => h.alert().options.onDismiss());
      assert.equal(h.r.moderation.length, 0, 'dismissing the alert counts as cancel');
      for (const failure of ['error', 'throw']) {
        h.r.moderationFailure = failure;
        await h.click(invite());
        await h.pressAlert('Make co-host');
        assert.ok(invite(), `${failure}: failed promotion keeps the raised hand`);
        assert.doesNotMatch(toastText(h), /SECRET/, 'backend detail stays out of toasts');
      }
      h.r.moderationFailure = null;
      await h.click(invite());
      await h.pressAlert('Make co-host');
      assert.deepEqual(h.r.dispatched.at(-1), { method: 'changeRole', params: { roomId: h.ROOM_ID, targetUserId: 'guest-3', newRole: 'co-host' } });
      assert.ok(queue(h), 'queue is still open after the confirmed promotion');
      assert.equal(invite(), null, 'a confirmed promotion removes the entry');
      assert.ok(h.byLabel('Make Person 4 a co-host', queue(h)), 'other raised hands remain');
      assert.match(toastText(h), /Co-host added/);
      assert.equal(roomState(h).participants.find((p) => p.userId === 'guest-3').role, 'participant', 'roles stay server-authoritative');
    } finally { await h.close(); }
  });

  await section('stale confirmations', async () => {
    for (const [name, change] of Object.entries(staleChanges)) {
      const h = await enter('host');
      try {
        await raiseHands(h, 'guest-3');
        await openQueue(h);
        await h.click(h.byLabel('Make Person 3 a co-host', queue(h)));
        const confirmation = h.native.alerts.find((a) => /co-host controls/.test(a.message));
        assert.ok(confirmation);
        await change(h);
        await h.act(() => confirmation.buttons.find((b) => b.text === 'Make co-host').onPress());
        assert.equal(h.r.moderation.length, 0, `${name}: a stale confirmation never calls the moderation API`);
      } finally { await h.close(); }
    }
  });

  await section('token lookup revocation', async () => {
    for (const name of ['target became host', 'actor demoted', 'account A to B to A', 'signed out and in']) {
      const h = await enter('host');
      try {
        const gate = deferred(); h.r.moderationGate = gate.promise;
        await openActions(h, 'Person 3');
        await h.click(h.byLabel('Mute Person 3', sheet(h)));
        assert.equal(h.r.moderation.length, 1);
        await staleChanges[name](h);
        await h.act(() => gate.resolve());
        assert.equal(h.r.dispatched.length, 0, `${name}: the token lookup cannot dispatch a stale operation`);
      } finally { await h.close(); }
    }
  });

  await section('late responses', async () => {
    for (const name of ['account A to B to A', 'signed out and in', 'leave in progress', 'room ended', 'ejected', 'actor demoted', 'unmounted']) {
      const h = await enter('host');
      try {
        await raiseHands(h, 'guest-3');
        const gate = deferred(); h.r.responseGate = gate.promise;
        await openActions(h, 'Person 3');
        await h.click(h.byLabel('Make Person 3 a co-host', sheet(h)));
        assert.equal(h.r.dispatched.length, 1);
        const toasts = h.r.toasts.length;
        if (name === 'unmounted') await h.act(() => h.root.unmount()); else await staleChanges[name](h);
        await h.act(() => gate.resolve());
        assert.equal(h.r.toasts.length, toasts, `${name}: a late answer shows no stale toast`);
        if (tile(h, 'Person 3')) assert.ok(handRaised(h, 'Person 3'), `${name}: a late answer does not clear the raised hand`);
        if (name === 'unmounted') assert.equal(h.r.auth.liveSubscriptions(), 0, 'unmount releases every auth subscription');
      } finally { await h.close(); }
    }
  });

  console.log('PASS native moderation through the production route: role matrix from stage, sheet and roster; host and self protection; cross-panel and bulk single-flight; non-optimistic bulk state with consent copy; hand queue promotion stays open and awaits confirmation, cancel/dismiss/failure keep the hand; stale confirmations, token lookups and late answers revoked by role, target, leave, end, eject, admission and account changes; unmount releases auth subscriptions. Media SDK, API, alerts and auth are fakes; no device test.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
