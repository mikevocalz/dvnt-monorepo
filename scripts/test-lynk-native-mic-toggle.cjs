/** Runs the shipped native ServerRoom handleToggleMic callback against a fake
 * video room: host mute, Stay off after a host mute (#360), and the OS
 * permission order. No React render, device, relay or live room is used.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const routePath = path.join(__dirname, '../packages/app/features/routes/screens/(protected)/sneaky-lynk/room/[id].tsx');
const ast = ts.createSourceFile(routePath, fs.readFileSync(routePath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const server = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'ServerRoom');
assert.ok(server, 'native ServerRoom exists');

function shippedCallback(name, scope) {
  let callback;
  (function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) callback = node.initializer.arguments[0];
    ts.forEachChild(node, visit);
  })(server);
  assert.ok(callback, `${name} must stay a useCallback in ServerRoom`);
  const js = ts.transpileModule(`(${callback.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } })
    .outputText.trim().replace(/;$/, '');
  return new Function(...Object.keys(scope), `return ${js}`)(...Object.values(scope));
}

function makeScope() {
  const calls = { micRequests: 0, setMic: [] };
  const scope = {
    leaveLifetimeRef: { current: { active: true, epoch: 1 } },
    deviceIntentEpochRef: { current: 0 },
    closedReasonRef: { current: null },
    leavingRef: { current: false },
    micChangeInFlightRef: { current: false },
    desiredMicEnabledRef: { current: false },
    permissionsRef: { current: { hasMicPermission: false, requestMicPermission: async () => { calls.micRequests++; return true; } } },
    HOST_MUTE_COPY: { blocked: 'Muted by host', stayOff: 'Stays off' },
    toasts: [],
    showToast(_tone, title) { scope.toasts.push(title); },
    videoRoomRef: { current: {
      isEjected: false, isMicOn: false, hostMuteLocked: false, micResumesAfterHostMute: false,
      keepMicOffAfterHostMute() {
        const room = scope.videoRoomRef.current;
        if (!room.hostMuteLocked || !room.micResumesAfterHostMute) return false;
        room.micResumesAfterHostMute = false;
        return true;
      },
      async setMicEnabled(enabled) {
        calls.setMic.push(enabled);
        if (enabled && scope.videoRoomRef.current.hostMuteLocked) return false;
        scope.videoRoomRef.current.isMicOn = enabled;
        return true;
      },
    } },
  };
  return { scope, calls };
}

(async () => {
  {
    const { scope, calls } = makeScope();
    const toggleMic = shippedCallback('handleToggleMic', scope);
    scope.videoRoomRef.current.hostMuteLocked = true;
    await toggleMic();
    assert.equal(scope.toasts.at(-1), 'Muted by host');
    assert.equal(calls.micRequests, 0, 'host lock is checked before asking for mic permission');
    assert.deepEqual(calls.setMic, []);

    scope.videoRoomRef.current.micResumesAfterHostMute = true;
    scope.desiredMicEnabledRef.current = true;
    await toggleMic();
    assert.equal(scope.toasts.at(-1), 'Mic stays off');
    assert.equal(scope.videoRoomRef.current.micResumesAfterHostMute, false, 'Stay off cancels the resume');
    assert.equal(scope.desiredMicEnabledRef.current, false, 'reconnect and the mic safety net keep it off');
    assert.equal(calls.micRequests, 0);
    assert.deepEqual(calls.setMic, []);

    await toggleMic();
    assert.equal(scope.toasts.at(-1), 'Muted by host', 'a second tap after Stay off is the plain host-mute notice');
  }
  {
    const { scope, calls } = makeScope();
    const toggleMic = shippedCallback('handleToggleMic', scope);
    scope.permissionsRef.current.requestMicPermission = async () => { calls.micRequests++; return false; };
    await toggleMic();
    assert.equal(calls.micRequests, 1);
    assert.deepEqual(calls.setMic, [], 'denied permission never enables the mic');
    assert.equal(scope.toasts.at(-1), 'Microphone access is off');

    scope.permissionsRef.current.requestMicPermission = async () => { calls.micRequests++; return true; };
    await toggleMic();
    assert.equal(calls.micRequests, 2);
    assert.deepEqual(calls.setMic, [true]);
    assert.equal(scope.desiredMicEnabledRef.current, true);

    await toggleMic();
    assert.equal(calls.micRequests, 2, 'turning the mic off never asks for permission');
    assert.deepEqual(calls.setMic, [true, false]);
    assert.equal(scope.desiredMicEnabledRef.current, false);
  }
  {
    const { scope, calls } = makeScope();
    const toggleMic = shippedCallback('handleToggleMic', scope);
    scope.leavingRef.current = true;
    await toggleMic();
    assert.equal(calls.micRequests, 0, 'leaving the room never turns the mic on');
    assert.deepEqual(calls.setMic, []);
  }
  console.log('native mic toggle: host mute, Stay off and permission order pass');
})().catch((error) => { console.error(error); process.exit(1); });
