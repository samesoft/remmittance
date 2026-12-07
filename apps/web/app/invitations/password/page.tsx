"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { newAccountError } from "../../lib/staff-session";

export default function UpdatePasswordPage() {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") ?? "");
  }, []);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const problem = newAccountError("link", password, confirm);
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError("");
    const result = await apiRequest<{ username: string }>("/invitations/password", "", {
      method: "POST",
      body: JSON.stringify({ token, password }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.message || "This link is not valid.");
      return;
    }
    setPassword("");
    setConfirm("");
    setDone(result.data.username ? `Password updated. Sign in as ${result.data.username}.` : "Password updated. Sign in with your username.");
  }

  return (
    <main>
      <p className="eyebrow">Invitation</p>
      <h1>Update password</h1>
      <p>Choose a new password. This link does not send email.</p>
      {done ? (
        <p>{done}</p>
      ) : (
        <form onSubmit={(event) => void save(event)}>
          <label>
            Password
            <span className="entry-password">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                required
              />
              <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((current) => !current)}>
                {showPassword ? "Hide" : "Show"}
              </button>
            </span>
          </label>
          <label>
            Confirm password
            <input
              type={showPassword ? "text" : "password"}
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending || token.length === 0} aria-busy={pending || undefined}>
            {pending ? "Saving..." : "Update password"}
          </button>
        </form>
      )}
      {error ? <p className="error">{error}</p> : null}
    </main>
  );
}
