"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, saveToken } from "../../lib/api";
import { signInWithPassword } from "../../lib/staff-session";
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

export default function AcceptInvitationPage() {
  const router = useRouter();
  const [invitationToken, setInvitationToken] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    setInvitationToken(token);
  }, []);

  async function supabaseAuth(path: string, body: unknown): Promise<string> {
    const response = await fetch(`${supabaseUrl}${path}`, {
      method: "POST",
      headers: { apikey: supabaseAnonKey, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as { access_token?: string; error_description?: string; msg?: string };
    if (!response.ok || !payload.access_token) {
      throw new Error(payload.error_description || payload.msg || "supabase_rejected");
    }
    return payload.access_token;
  }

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

  async function signIn(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    setError("");
    const signedIn = await signInWithPassword(email, password);
    setPassword("");
    if (!signedIn.ok) {
      setError(
        signedIn.reason === "invalid_credentials"
          ? "The email or password is incorrect."
          : "The sign-in service is unavailable.",
      );
      setPending(false);
      return;
    }
    await accept(signedIn.accessToken);
    setPending(false);
  }

  async function signUp(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const token = await supabaseAuth("/auth/v1/signup", { email, password });
      setPassword("");
      await accept(token);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "supabase_rejected");
    }
    setPending(false);
  }

  return (
    <main>
      <p className="eyebrow">Invitation</p>
      <h1>Accept invitation</h1>
      <p>Create your own Supabase password or sign in. This application never chooses or stores that password.</p>
      {supabaseUrl && supabaseAnonKey ? (
        <>
          <form onSubmit={signUp}>
            <label>
              Email
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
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
            <button type="submit" disabled={pending || invitationToken.length === 0}>
              Create account and accept
            </button>
          </form>
          <form onSubmit={signIn}>
            <button type="submit" disabled={pending || invitationToken.length === 0}>
              Sign in and accept
            </button>
          </form>
        </>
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
