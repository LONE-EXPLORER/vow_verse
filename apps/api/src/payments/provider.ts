import { randomUUID } from "node:crypto";

export type PaymentStatus = "requires_payment" | "succeeded" | "failed" | "refunded";

export interface PaymentIntent {
  id: string;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  createdAt: string;
}

export interface CreateIntentInput {
  amountMinor: number;
  currency: string;
}

export interface PaymentProvider {
  readonly name: string;
  createIntent(input: CreateIntentInput): Promise<PaymentIntent>;
  confirm(id: string, opts?: { simulateFailure?: boolean }): Promise<PaymentIntent>;
  refund(id: string): Promise<PaymentIntent>;
  get(id: string): Promise<PaymentIntent | null>;
}

/** Free in-memory provider for local/staging use. Never use in production. */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = "mock";
  private readonly intents = new Map<string, PaymentIntent>();

  async createIntent(input: CreateIntentInput): Promise<PaymentIntent> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error("invalid_amount");
    }
    if (!/^[A-Za-z]{3}$/.test(input.currency)) {
      throw new Error("invalid_currency");
    }
    const intent: PaymentIntent = {
      id: `mock_pi_${randomUUID()}`,
      amountMinor: input.amountMinor,
      currency: input.currency.toUpperCase(),
      status: "requires_payment",
      createdAt: new Date().toISOString(),
    };
    this.intents.set(intent.id, intent);
    return { ...intent };
  }

  private mustGet(id: string): PaymentIntent {
    const intent = this.intents.get(id);
    if (!intent) throw new Error("not_found");
    return intent;
  }

  async confirm(id: string, opts?: { simulateFailure?: boolean }): Promise<PaymentIntent> {
    const intent = this.mustGet(id);
    if (intent.status !== "requires_payment") throw new Error("invalid_state");
    intent.status = opts?.simulateFailure ? "failed" : "succeeded";
    return { ...intent };
  }

  async refund(id: string): Promise<PaymentIntent> {
    const intent = this.mustGet(id);
    if (intent.status !== "succeeded") throw new Error("invalid_state");
    intent.status = "refunded";
    return { ...intent };
  }

  async get(id: string): Promise<PaymentIntent | null> {
    const intent = this.intents.get(id);
    return intent ? { ...intent } : null;
  }
}
