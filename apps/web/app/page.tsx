"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiRequest, saveToken, type Principal } from "./lib/api";

export default function HomePage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const result = await apiRequest<Principal>("/me", token.trim());
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    saveToken(token);
    router.push("/desk");
  }

  return (
    <main>
      <p className="eyebrow">Remittance desk</p>
      <h1>Sign in</h1>
      <p>
        Paste the Supabase Auth access token. The desk sends that token on every request. A role
        typed here is not used.
      </p>
      <form onSubmit={signIn}>
        <label>
          Access token
          <textarea
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
            required
            rows={5}
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" disabled={pending}>
          Continue
        </button>
      </form>
    </main>
  );
}
