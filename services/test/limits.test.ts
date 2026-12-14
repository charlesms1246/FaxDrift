import { test } from "node:test";
import assert from "node:assert/strict";
import { DailyCap, networkKey } from "../src/limits.ts";

test("daily caps reset at midnight and never forget a key to make room", () => {
  const cap = new DailyCap(2, 1);
  const monday = new Date("2026-01-05T10:00:00Z");
  assert.deepEqual([cap.take("a", monday), cap.take("a", monday), cap.take("a", monday), cap.take("b", monday)], [true, true, false, false]);
  assert.equal(cap.take("a", new Date("2026-01-06T00:00:01Z")), true);
});

test("addresses in one IPv6 /64 share a key", () => {
  assert.equal(networkKey("2001:db8:1:2:aaaa::1"), networkKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff"));
  assert.notEqual(networkKey("2001:db8:1:2::1"), networkKey("2001:db8:1:3::1"));
  assert.equal(networkKey("::ffff:10.1.2.3"), "10.1.2.3");
  assert.equal(networkKey("10.1.2.3"), "10.1.2.3");
});
