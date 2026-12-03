"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, saveToken } from "../../lib/api";
import { newAccountError, signInIdentity, signInWithPassword } from "../../lib/staff-session";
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

function signupMessage(payload: { error_description?: string; msg?: string; error_code?: string; code?: string }): string {
  const code = payload.error_code || payload.code || "";
  const text = `${payload.error_description ?? ""} ${payload.msg ?? ""}`.toLowerCase();
  if (code === "user_already_exists" || text.includes("already")) {
    return "That username is already in use. Sign in and accept instead.";
  }
  if (text.includes("invalid")) {
    return "Use 2 to 32 characters: letters, numbers, and . _ -.";
  }
  return "The account could not be created.";
}

export default function AcceptInvitationPage() {
  const router = useRouter();
  const [invitationToken, setInvitationToken] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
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
    try {
      const response = await fetch(`${supabaseUrl}/auth/v1/signup`, {
        method: "POST",
        headers: { apikey: supabaseAnonKey, "content-type": "application/json" },
        body: JSON.stringify({ email: signInIdentity(username), password }),
      });
      const payload = (await response.json()) as {
        access_token?: string;
        error_description?: string;
        msg?: string;
        error_code?: string;
        code?: string;
      };
      if (!response.ok || !payload.access_token) {
        setError(signupMessage(payload));
        setPending(false);
        return;
      }
      setPassword("");
      setConfirm("");
      await accept(payload.access_token);
    } catch {
      setError("The account could not be created.");
    }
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
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          <label>
            Confirm password
            <input
              type="password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          <button type="submit" disabled={pending || invitationToken.length === 0}>
            Create account and accept
          </button>
          <button type="button" disabled={pending || invitationToken.length === 0} onClick={() => void signIn()}>
            Sign in and accept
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
