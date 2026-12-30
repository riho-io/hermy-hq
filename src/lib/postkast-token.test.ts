import test from "node:test";
import assert from "node:assert/strict";
import { postkastToken } from "./postkast-token";
import { guestMayUse } from "./access";

test("token matches the format the Argo server verifies", () => {
  const { token, expires } = postkastToken("k".repeat(64), 1_800_000_000_000);
  assert.equal(expires, 1_800_000_300);
  // Same value as Python: hmac.new(b"k"*64, b"postkast:1800000300", sha256)
  assert.equal(token, "1800000300.d856f020ba4c3462960fe2e90437a8258ed8c2686f54b1e218872aa7326866e5");
});

test("weak secret is refused", () => {
  assert.throws(() => postkastToken("short"));
});

test("bill guest reaches neither the page nor the token", () => {
  assert.equal(guestMayUse("/postkast", "GET"), false);
  assert.equal(guestMayUse("/api/postkast/token", "GET"), false);
});
