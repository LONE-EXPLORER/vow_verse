import assert from "node:assert/strict";
import test from "node:test";
import { MockPaymentProvider } from "../payments/provider";

test("create, confirm, refund lifecycle", async () => {
  const p = new MockPaymentProvider();
  const i = await p.createIntent({ amountMinor: 5000, currency: "inr" });
  assert.equal(i.status, "requires_payment");
  assert.equal(i.currency, "INR");
  assert.equal((await p.confirm(i.id)).status, "succeeded");
  assert.equal((await p.refund(i.id)).status, "refunded");
  assert.equal((await p.get(i.id))?.status, "refunded");
});

test("simulated failure and invalid transitions", async () => {
  const p = new MockPaymentProvider();
  const i = await p.createIntent({ amountMinor: 100, currency: "USD" });
  assert.equal((await p.confirm(i.id, { simulateFailure: true })).status, "failed");
  await assert.rejects(() => p.confirm(i.id), /invalid_state/);
  await assert.rejects(() => p.refund(i.id), /invalid_state/);
});

test("validates input and unknown ids", async () => {
  const p = new MockPaymentProvider();
  await assert.rejects(() => p.createIntent({ amountMinor: 0, currency: "USD" }), /invalid_amount/);
  await assert.rejects(() => p.createIntent({ amountMinor: 1.5, currency: "USD" }), /invalid_amount/);
  await assert.rejects(() => p.createIntent({ amountMinor: 10, currency: "US" }), /invalid_currency/);
  await assert.rejects(() => p.confirm("nope"), /not_found/);
  assert.equal(await p.get("nope"), null);
});
