import assert from "node:assert/strict";
import { test } from "node:test";
import net from "node:net";
import { ResendOtpMailer, SmtpOtpMailer } from "../app";

test("ResendOtpMailer posts the OTP to Resend", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fakeFetch = (async (u: string | URL | Request, i?: RequestInit) => {
    url = String(u);
    init = i;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  const mailer = new ResendOtpMailer("test-key", "noreply@example.com", fakeFetch);
  await mailer.sendOtp("a@example.com", "123456");

  assert.equal(url, "https://api.resend.com/emails");
  assert.equal(init?.method, "POST");
  const headers = init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer test-key");
  const body = JSON.parse(String(init?.body));
  assert.equal(body.from, "noreply@example.com");
  assert.deepEqual(body.to, ["a@example.com"]);
  assert.match(body.text, /123456/);
});

test("ResendOtpMailer throws on provider error", async () => {
  const fakeFetch = (async () =>
    new Response("boom", { status: 500 })) as typeof fetch;
  const mailer = new ResendOtpMailer("k", "f@example.com", fakeFetch);
  await assert.rejects(
    mailer.sendOtp("a@example.com", "123456"),
    /Mail provider error: HTTP 500/,
  );
});

test("SmtpOtpMailer speaks SMTP and delivers the OTP", async () => {
  let data = "";
  const server = net.createServer((sock) => {
    let inData = false;
    sock.write("220 hi\r\n");
    sock.on("data", (c) => {
      const t = c.toString();
      if (inData) {
        data += t;
        if (t.endsWith("\r\n.\r\n")) {
          inData = false;
          sock.write("250 ok\r\n");
        }
        return;
      }
      if (t.startsWith("DATA")) { inData = true; sock.write("354 go\r\n"); }
      else if (t.startsWith("QUIT")) sock.end("221 bye\r\n");
      else sock.write("250 ok\r\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  await new SmtpOtpMailer("127.0.0.1", port, "noreply@vowverse.local").sendOtp("a@example.com", "654321");
  server.close();
  assert.match(data, /654321/);
  assert.match(data, /To: a@example.com/);
});

test("SmtpOtpMailer rejects when the server errors", async () => {
  const server = net.createServer((sock) => sock.write("554 no\r\n"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  await assert.rejects(new SmtpOtpMailer("127.0.0.1", port, "f@x.io").sendOtp("a@b.co", "1"), /Mail provider error/);
  server.close();
});
