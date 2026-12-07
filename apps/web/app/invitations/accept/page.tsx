"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, saveToken } from "../../lib/api";
import { newAccountError, signInWithPassword } from "../../lib/staff-session";
import { saveMembershipId } from "../../lib/workspace";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

function homeForRole(role: string): string {
  if (role === "OPERATOR") {
    return "/desk";
  }
  if (role === "MAIN_ADMIN" || role === "MAIN_AGENT_ADMIN") {
    return "/agent";
  }
  if (role === "BRANCH_ADMIN" || role === "SUB_AGENT_ADMIN") {
    return "/branch";
  }
  return "/desk";
}

function accountFailure(error: string): string {
  if (error === "conflict") {
    return "That username is already in use. Sign in and accept instead.";
  }
  if (error === "not_found") {
    return "This invitation link is not valid.";
  }
  if (error === "expired") {
    return "This invitation link has expired. Ask for a new link.";
  }
  if (error === "forbidden") {
    return "This invitation can no longer be accepted.";
  }
  if (error === "invalid_request") {
    return "Use 2 to 32 characters: letters, numbers, and . _ -. Enter a password of at most 72 characters.";
  }
  return "The account service is unavailable.";
}

export default function AcceptInvitationPage() {
  const router = useRouter();
  const [invitationToken, setInvitationToken] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    setInvitationToken(token);
  }, []);

  async function accept(token: string): Promise<void> {
    const result = await apiRequest<{ membershipId: string; role: string }>("/invitations/accept", token, {
      method: "POST",
      body: JSON.stringify({ token: invitationToken }),
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    saveToken(token);
    saveMembershipId(result.data.membershipId);
    router.push(homeForRole(result.data.role));
  }

  async function signIn(): Promise<void> {
    setPending(true);
    setError("");
    const signedIn = await signInWithPassword(username, password);
    setPassword("");
    setConfirm("");
    if (!signedIn.ok) {
      setError(signedIn.reason === "invalid_credentials" ? "The username or password is incorrect." : "The sign-in service is unavailable.");
      setPending(false);
      return;
    }
    await accept(signedIn.accessToken);
    setPending(false);
  }

  async function signUp(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const problem = newAccountError(username, password, confirm);
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError("");
    const created = await apiRequest<{ membershipId: string; role: string }>("/invitations/account", "", {
      method: "POST",
      body: JSON.stringify({ token: invitationToken, username: username.trim().toLowerCase(), password }),
    });
    if (!created.ok) {
      setError(created.message || accountFailure(created.error));
      setPending(false);
      return;
    }
    const signedIn = await signInWithPassword(username, password);
    if (!signedIn.ok) {
      setError("The account was created. Sign in with this username and password.");
      setPending(false);
      return;
    }
    setPassword("");
    setConfirm("");
    saveToken(signedIn.accessToken);
    saveMembershipId(created.data.membershipId);
    router.push(homeForRole(created.data.role));
    setPending(false);
  }

  return (
    <main>
      <p className="eyebrow">Invitation</p>
      <h1>Accept invitation</h1>
      <p>Choose a username and password. The username is not an email address.</p>
      {supabaseUrl && supabaseAnonKey ? (
        <form onSubmit={(event) => void signUp(event)}>
          <label>
            Username
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              required
            />
          </label>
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
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((current) => !current)}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </span>
          </label>
          <label>
            Confirm password
            <span className="entry-password">
              <input
                type={showPassword ? "text" : "password"}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
                required
              />
            </span>
          </label>
          <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending || invitationToken.length === 0} aria-busy={pending || undefined}>
            {pending ? "Saving..." : "Create account and accept"}
          </button>
          <button type="button" className={pending ? "is-pending" : undefined} disabled={pending || invitationToken.length === 0} aria-busy={pending || undefined} onClick={() => void signIn()}>
            {pending ? "Saving..." : "Sign in and accept"}
          </button>
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setPending(true);
            void accept(accessToken.replace(/\s+/g, "")).finally(() => setPending(false));
          }}
        >
          <label>
            Supabase access token
            <textarea value={accessToken} onChange={(event) => setAccessToken(event.target.value)} required rows={4} />
          </label>
          <button type="submit" disabled={pending || invitationToken.length === 0}>
            Accept invitation
          </button>
        </form>
      )}
      {error ? <p className="error">{error}</p> : null}
    </main>
  );
}
