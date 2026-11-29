import test from "node:test";
import assert from "node:assert/strict";
import { audit } from "../audit";

test("audit emits structured record under 'audit' key", () => {
  const calls: unknown[][] = [];
  audit({ info: ((...a: unknown[]) => void calls.push(a)) as never }, {
    action: "rsvp.create",
    actorId: "u1",
    reqId: "r1",
  });
  assert.equal(calls.length, 1);
  const obj = calls[0]![0] as { audit: { action: string; at: string; actorId: string } };
  assert.equal(obj.audit.action, "rsvp.create");
  assert.equal(obj.audit.actorId, "u1");
  assert.ok(!Number.isNaN(Date.parse(obj.audit.at)));
});
