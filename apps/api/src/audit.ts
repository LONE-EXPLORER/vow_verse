import type { FastifyBaseLogger } from "fastify";

export interface AuditEvent {
  action: string;
  actorId?: string;
  resource?: string;
  reqId?: string;
  meta?: Record<string, unknown>;
}

/** Emit a structured audit record. Never include secrets or OTP values in meta. */
export function audit(log: Pick<FastifyBaseLogger, "info">, event: AuditEvent): void {
  log.info({ audit: { ...event, at: new Date().toISOString() } }, "audit");
}
