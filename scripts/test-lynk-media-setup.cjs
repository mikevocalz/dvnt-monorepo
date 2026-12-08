const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { pathToFileURL } = require("node:url");
const { resolve } = require("node:path");
const load = (name) => import(pathToFileURL(require.resolve(name, { paths: [process.env.LYNK_SDK_DEPS || process.cwd()] })).href);

(async () => {
  const net = await load("@moq/net");
  const Qmux = (await load("@moq/qmux")).default;
  const { WebSocketServer } = require(require.resolve("ws", { paths: [process.env.LYNK_SDK_DEPS || process.cwd()] }));
  const server = createServer();
  const sockets = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) => protocols.has("qmux-01") ? "qmux-01" : false,
  });
  const sessions = new Set();
  const ingress = new net.Origin.Producer();
  const egress = new net.Origin.Producer();
  const relayRequests = [];
  const halfOpen = [];
  globalThis.WebTransport = class {
    protocol = "";
    ready = Promise.resolve();
    closed = new Promise(resolve => { this.resolveClosed = resolve; });
    constructor() { halfOpen.push(this); }
    createBidirectionalStream() { return new Promise(() => {}); }
    close() { this.wasClosed = true; this.resolveClosed(); }
  };
  server.on("upgrade", (request, socket, head) => {
    if (request.url === "/absent") return socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
    sockets.handleUpgrade(request, socket, head, ws => sockets.emit("connection", ws, request));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = new URL(`http://127.0.0.1:${server.address().port}`);
  sockets.on("connection", (ws, request) => {
    const transport = Qmux.accept(ws);
    void net.Connection.accept({ transport, url: new URL(request.url, local), publish: egress.consume(), consume: ingress }).then(session => sessions.add(session), () => transport.close());
  });
  const awaitValue = async (read, message) => {
    const deadline = Date.now() + 4000;
    while (true) {
      const value = read();
      if (value) return value;
      if (Date.now() > deadline) throw Error(message);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  const forwarding = egress.dynamic(net.Path.from("lynk-fixture"));
  void (async () => {
    for await (const ask of forwarding.requested()) {
      const path = ask.path.startsWith("lynk-fixture/") ? ask.path : `lynk-fixture/${ask.path}`;
      const route = ingress.request(net.Path.from(path), { announced: true });
      relayRequests.push(route);
      try { ask.accept(await awaitValue(() => route.active.peek(), "missing source " + path)); }
      catch (error) { ask.reject(error); }
    }
  })();
  const connect = (pathname, options = {}) => net.Connection.connect({
    url: new URL("https://localhost.invalid"),
    // WebTransport is stubbed before any dial; the WebSocket relay is real and loopback-only.
    websocket: { url: new URL(pathname, local), delay: 15, setupRaceTimeout: 350 },
    signal: AbortSignal.timeout(1400),
    ...options,
  });
  try {
    const connected = await connect("/working");
    assert.equal(connected.transport, "websocket");
    assert.equal(halfOpen.length, 1);
    assert.equal(halfOpen[0].wasClosed, true, "the losing partial attempt must be closed");
    connected.close();
    await assert.rejects(connect("/absent"), /timed out/i);
    assert.equal(halfOpen[1].wasClosed, true, "a timeout must close the partial attempt");
    const cancel = new AbortController();
    const attempt = connect("/absent", { signal: cancel.signal });
    setTimeout(() => cancel.abort(new Error("caller abandoned join")), 35);
    await assert.rejects(attempt, /caller abandoned join/);
    assert.equal(halfOpen[2].wasClosed, true, "caller cancellation must close the partial attempt");
    const clients = [];
    try {
      for (const id of ["host", "guest-one", "guest-two"]) {
        if (id === "guest-two") globalThis.WebTransport = undefined; // WebSocket-only iPhone path
        const origin = new net.Origin.Producer();
        const broadcast = origin.createBroadcast(net.Path.from(`lynk-fixture/${id}`));
        const track = broadcast.createTrack("fixture-media");
        broadcast.announce();
        clients.push({ id, origin, broadcast, track });
        clients.at(-1).connection = await connect("/working", { publish: origin.consume(), consume: origin });
        assert.equal(clients.at(-1).connection.transport, "websocket");
      }
      const operations = [];
      for (const source of clients) {
        let receivers = 0;
        for (const viewer of clients) {
          if (viewer === source) continue;
          const request = viewer.origin.request(net.Path.from(`lynk-fixture/${source.id}`), { announced: true });
          const active = await awaitValue(() => request.active.peek(), `no route ${source.id} to ${viewer.id}`);
          const sub = active.track("fixture-media").subscribe({ priority: 0 }).ordered();
          receivers++;
          operations.push({ source, viewer, request, sub, reached: sub.readString() });
        }
        assert.equal(receivers, 2);
      }
      for (const source of clients) {
        await awaitValue(() => source.track.used.peek(), "no subscriber received demand");
        source.track.writeString(`live-sample-${source.id}`);
      }
      let timeout;
      try {
        await Promise.race([
          Promise.all(operations.map(async ({ source, viewer, reached }) =>
            assert.equal(await reached, `live-sample-${source.id}`, `${source.id} to ${viewer.id}`))),
          new Promise((_, reject) => { timeout = setTimeout(() => reject(Error("directional payload read timed out")), 3000); }),
        ]);
      } finally {
        clearTimeout(timeout);
        for (const { request, sub } of operations) { sub.close(); request.close(); }
      }
    } finally {
      for (const { origin, connection } of clients) { connection?.close(); origin.close(); }
    }
    console.log("PASS relay setup race, stalled and abandoned handshake cleanup, WebSocket-only join and all six live payload directions.");
  } finally {
    for (const session of sessions) session.close();
    forwarding.close();
    for (const request of relayRequests) request.close();
    ingress.close();
    egress.close();
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
