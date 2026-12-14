import { test } from "node:test";
import assert from "node:assert/strict";
import { lynkConnectBase, lynkRtcIngressOrigin } from "./rtc-ingress.ts";

const APP = "28026441819941d78c40584fb830f851";
const INGRESS = "https://dvnt-lynk-rtc-ingress.mikefacesny.workers.dev";

test("a configured ingress becomes the Fishjam connect base for the app id", () => {
  assert.equal(lynkConnectBase(APP, INGRESS), `${INGRESS}/api/v1/connect/${APP}`);
  assert.equal(lynkConnectBase(APP, `${INGRESS}/`), `${INGRESS}/api/v1/connect/${APP}`);
  assert.equal(lynkConnectBase(APP, `  ${INGRESS}  `), `${INGRESS}/api/v1/connect/${APP}`);
});

test("no ingress keeps the direct Fishjam route", () => {
  for (const raw of [undefined, null, "", "   "]) assert.equal(lynkConnectBase(APP, raw), APP);
});

test("a value the ingress would refuse falls back to the direct route instead of a dead socket", () => {
  for (const raw of [
    "http://dvnt-lynk-rtc-ingress.mikefacesny.workers.dev",
    `${INGRESS}/api/v1/connect/${APP}`,
    `${INGRESS}?token=x`,
    `${INGRESS}#x`,
    "https://user:pass@dvnt-lynk-rtc-ingress.mikefacesny.workers.dev",
    "dvnt-lynk-rtc-ingress.mikefacesny.workers.dev",
    "not a url",
  ]) {
    assert.equal(lynkRtcIngressOrigin(raw), undefined, raw);
    assert.equal(lynkConnectBase(APP, raw), APP, raw);
  }
});
