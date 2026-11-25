"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";

export default function Login() {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr("");
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <header className="site-header">
        <Link href="/" className="brand-mark">
          Vowverse
        </Link>
        <nav className="site-nav" aria-label="Primary">
          <Link href="/demo">Live Demo</Link>
          <Link href="/dashboard/sites/new">Studio</Link>
        </nav>
      </header>

      <main className="auth-main">
        <div className="auth-card">
          <p className="inv-eyebrow">Couple &amp; Co-host Access</p>
          <h1>Sign in with email</h1>
          <p className="muted">
            We&apos;ll send a 6-digit one-time code to verify your account — no
            password required.
          </p>

          {step === "email" ? (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  await api.requestOtp(email);
                  setStep("code");
                });
              }}
            >
              <label>
                Email address
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="couple@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <button type="submit" disabled={busy}>
                {busy ? "Sending code…" : "Send sign-in code"}
              </button>
            </form>
          ) : (
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  await api.verifyOtp(
                    email,
                    code,
                    name || (email.split("@")[0] ?? ""),
                  );
                  router.push("/dashboard");
                });
              }}
            >
              <p className="muted">
                Enter the 6-digit code sent to <strong>{email}</strong>.
              </p>
              <label>
                Your name
                <input
                  autoComplete="name"
                  placeholder="e.g. Ananya"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                6-digit code
                <input
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  placeholder="123456"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <div className="btn-row">
                <button type="submit" disabled={busy}>
                  {busy ? "Verifying…" : "Verify & continue"}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    setStep("email");
                    setCode("");
                    setErr("");
                  }}
                >
                  Change email
                </button>
              </div>
            </form>
          )}
          {err && (
            <p className="error" role="alert">
              {err}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
