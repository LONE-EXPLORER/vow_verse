import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { BoundedConcurrencyQueue } from "./processor";

const PubSubPushBody = z.object({
  message: z.object({
    data: z.string().min(1),
    messageId: z.string().optional(),
  }),
});

const DirectTriggerBody = z.object({
  photoId: z.string().uuid(),
  tenantId: z.string().uuid(),
  galleryId: z.string().uuid(),
});

function verifyWorkerSecret(
  provided: string | string[] | undefined,
  expected: string | undefined,
): boolean {
  if (!expected) return false;
  if (typeof provided !== "string" || provided.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

async function readJsonBody(req: IncomingMessage, maxBytes = 65_536): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("payload_too_large");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

export interface WorkerServerOptions {
  port?: number;
  host?: string;
  sharedSecret?: string;
  concurrency?: number;
  onJob: (job: {
    photoId: string;
    tenantId: string;
    galleryId: string;
  }) => Promise<{ status: "ready" | "failed" | "skipped"; reason?: string }>;
}

/**
 * Cloud Run / Eventarc HTTP push receiver for photo processing jobs.
 * Accepts either a direct JSON trigger or a base64-encoded Pub/Sub push envelope.
 */
export function createWorkerServer(options: WorkerServerOptions) {
  const queue = new BoundedConcurrencyQueue(options.concurrency ?? 2);

  return createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      return sendJson(res, 200, {
        status: "ok",
        inFlight: queue.inFlight,
        queued: queue.queued,
      });
    }

    if (req.method === "POST" && req.url === "/internal/process-photo") {
      if (
        !verifyWorkerSecret(req.headers["x-worker-secret"], options.sharedSecret)
      ) {
        return sendJson(res, 401, { error: "unauthorized" });
      }

      let rawBody: unknown;
      try {
        rawBody = await readJsonBody(req);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "invalid_json";
        return sendJson(res, msg === "payload_too_large" ? 413 : 400, {
          error: msg,
        });
      }

      let candidate: unknown = rawBody;
      const pubsub = PubSubPushBody.safeParse(rawBody);
      if (pubsub.success) {
        try {
          candidate = JSON.parse(
            Buffer.from(pubsub.data.message.data, "base64").toString("utf8"),
          );
        } catch {
          return sendJson(res, 400, { error: "invalid_pubsub_payload" });
        }
      }

      const parsed = DirectTriggerBody.safeParse(candidate);
      if (!parsed.success) {
        return sendJson(res, 400, { error: "validation_error" });
      }

      try {
        const outcome = await queue.run(() => options.onJob(parsed.data));
        return sendJson(res, 200, { ok: true, ...outcome });
      } catch {
        return sendJson(res, 500, { error: "worker_error" });
      }
    }

    return sendJson(res, 404, { error: "not_found" });
  });
}
