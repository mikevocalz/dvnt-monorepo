import { assertEquals } from "jsr:@std/assert@1.0.19";
import { embeddedOne } from "./embedded-row.ts";

Deno.test("embeddedOne reads a to-one embed in either shape", () => {
  assertEquals(embeddedOne({ title: "Launch" }), { title: "Launch" });
  assertEquals(embeddedOne([{ title: "Launch" }]), { title: "Launch" });
  assertEquals(embeddedOne([]), null);
  assertEquals(embeddedOne(null), null);
  assertEquals(embeddedOne(undefined), null);
});
