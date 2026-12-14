// Checks a deployed ingress against the handshake rules in worker.mjs.
// Usage: node infra/lynk-rtc-ingress/probe.mjs https://<worker host> <fishjam app id>
// Sends no peer token: Fishjam answers the upgrade before authentication, so a
// 101 proves the route and the token stays inside the socket.
import tls from "node:tls";

const [ingress, appId] = process.argv.slice(2);
if (!ingress || !appId) {
  console.error("usage: probe.mjs <ingress origin> <fishjam app id>");
  process.exit(2);
}
const host = new URL(ingress).host;
const path = `/api/v1/connect/${appId}/socket/peer/websocket`;

const status = (origin, target) => new Promise((resolve) => {
  const socket = tls.connect(443, host, { servername: host }, () => socket.write(
    `GET ${target} HTTP/1.1\r\nHost: ${host}\r\nOrigin: ${origin}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
    + "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"));
  const timer = setTimeout(() => { socket.destroy(); resolve(0); }, 8000);
  socket.once("data", (data) => { clearTimeout(timer); socket.destroy(); resolve(Number(String(data).split(" ")[1])); });
  socket.once("error", () => { clearTimeout(timer); resolve(0); });
});

const cases = [
  ["web", "https://dvntapp.live", path, 101],
  ["web www", "https://www.dvntapp.live", path, 101],
  ["app (own-origin socket)", `https://${host}`, path, 101],
  ["foreign site", "https://evil.test", path, 403],
  ["another Fishjam app", "https://dvntapp.live", "/api/v1/connect/other/socket/peer/websocket", 404],
  ["token in the URL", "https://dvntapp.live", `${path}?peer_token=x`, 404],
];
let failed = false;
for (const [name, origin, target, want] of cases) {
  const got = await status(origin, target);
  console.log(`${got === want ? "ok  " : "FAIL"} ${name}: ${got} (want ${want})`);
  if (got !== want) failed = true;
}
process.exit(failed ? 1 : 0);
