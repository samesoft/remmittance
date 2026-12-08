"use client";

import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { apiRequest, clearToken, readToken, saveCachedPrincipal, saveToken, transientApiStatus, type Principal } from "../lib/api";
import { loadCurrentPrincipal, logSessionDiag, resetPrincipalLoad } from "../lib/session-bootstrap";
import { signInWithPassword, workspaceChoices, type WorkspaceChoice } from "../lib/staff-session";
import { saveMembershipId, saveWorkspaceId } from "../lib/workspace";
import { releaseMark } from "../lib/release";
import { StaffPortalLayout } from "../ui/staff-portal-layout";

type Phase =
  | { kind: "form" }
  | { kind: "credentials" }
  | { kind: "unavailable" }
  | { kind: "denied" }
  | { kind: "unassigned" }
  | { kind: "password"; notice: string }
  | { kind: "choose"; choices: WorkspaceChoice[] };

const preview = process.env.NEXT_PUBLIC_ENTRY_PREVIEW === "demo";

const demoChoices: WorkspaceChoice[] = [
  {
    id: "demo-operator",
    kind: "operator",
    label: "Operator desk",
    summary: "Customers, transfers, and payouts.",
    detail: "Harbor Exchange · Northwind Correspondent Services and International Settlement Desk Limited",
    href: "/desk",
    membershipId: null,
  },
  {
    id: "demo-main",
    kind: "main-agent",
    label: "Main-agent administration",
    summary: "Branches, legal profile, and agent setup.",
    detail: "Harbor Exchange · Central Branch",
    href: "/agent",
    membershipId: null,
  },
  {
    id: "demo-branch",
    kind: "branch",
    label: "Branch administration",
    summary: "People who work at this branch.",
    detail: "Harbor Exchange · Westlands Desk",
    href: "/branch",
    membershipId: null,
  },
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [needCurrent, setNeedCurrent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  // Same first paint on server and client. sessionStorage is read only after mount.
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [restoring, setRestoring] = useState(false);
  const bootstrapGeneration = useRef(0);

  function openWorkspace(choice: WorkspaceChoice): void {
    saveWorkspaceId(choice.id);
    if (choice.membershipId) {
      saveMembershipId(choice.membershipId);
    }
    router.replace(choice.href);
  }

  function routePrincipal(principal: Principal): void {
    const choices = workspaceChoices(principal);
    const only = choices.length === 1 ? choices[0] : undefined;
    if (only) {
      openWorkspace(only);
      return;
    }
    if (choices.length === 0) {
      setPhase({ kind: "unassigned" });
      return;
    }
    setPhase({ kind: "choose", choices });
  }

  async function continueWithToken(accessToken: string, options: { fresh?: boolean } = {}): Promise<void> {
    const trimmed = accessToken.replace(/\s+/g, "");
    if (!trimmed) {
      setRestoring(false);
      setPhase({ kind: "form" });
      return;
    }
    if (options.fresh) {
      resetPrincipalLoad();
    }
    const mine = ++bootstrapGeneration.current;
    saveToken(trimmed);
    setRestoring(true);
    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    const load = await loadCurrentPrincipal(trimmed);
    if (mine !== bootstrapGeneration.current) {
      return;
    }
    setRestoring(false);
    logSessionDiag("login_me", {
      status: load.result.status,
      durationMs: load.durationMs,
      meDurationMs: load.meDurationMs || undefined,
      membershipQueryMs: load.membershipQueryMs || undefined,
      requestId: load.requestId || undefined,
      shared: load.shared,
      apiBase: load.apiBase,
      initMs: Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started),
    });
    if (!load.result.ok) {
      if (transientApiStatus(load.result.status)) {
        setPhase({ kind: "unavailable" });
        return;
      }
      clearToken();
      setPhase(load.result.status === 403 ? { kind: "denied" } : { kind: "form" });
      return;
    }
    saveCachedPrincipal(trimmed, load.result.data);
    if (load.result.data.mustChangePassword) {
      setNeedCurrent(password.length === 0);
      setPhase({ kind: "password", notice: "" });
      return;
    }
    setPassword("");
    routePrincipal(load.result.data);
  }

  useLayoutEffect(() => {
    if (preview) {
      const view = new URLSearchParams(window.location.search).get("view");
      if (view === "workspaces") {
        setPhase({ kind: "choose", choices: demoChoices });
        return;
      }
      setPhase(view === "error" ? { kind: "credentials" } : { kind: "form" });
      return;
    }
    const existing = readToken();
    if (!existing) {
      return;
    }
    void continueWithToken(existing);
    return () => {
      bootstrapGeneration.current += 1;
    };
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    const signedIn = await signInWithPassword(email, password);
    setPending(false);
    if (!signedIn.ok) {
      setPassword("");
      setPhase(signedIn.reason === "invalid_credentials" ? { kind: "credentials" } : { kind: "unavailable" });
      return;
    }
    await continueWithToken(signedIn.accessToken);
  }

  async function changePassword(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (nextPassword.length < 8 || nextPassword !== confirmPassword) {
      setPhase({ kind: "password", notice: "Enter a new password of at least 8 characters, the same way in both fields." });
      return;
    }
    if (needCurrent && password.length === 0) {
      setPhase({ kind: "password", notice: "Enter the temporary password." });
      return;
    }
    setPending(true);
    const result = await apiRequest<{ changed: boolean }>("/me/password", readToken(), {
      method: "POST",
      body: JSON.stringify({ currentPassword: password, newPassword: nextPassword }),
    });
    setPending(false);
    if (!result.ok) {
      setPhase({
        kind: "password",
        notice: result.error === "current_password" ? "The temporary password is incorrect." : "The password could not be changed.",
      });
      return;
    }
    setPassword("");
    setNextPassword("");
    setConfirmPassword("");
    setNeedCurrent(false);
    await continueWithToken(readToken(), { fresh: true });
  }

  function signOut(): void {
    bootstrapGeneration.current += 1;
    setRestoring(false);
    clearToken();
    setEmail("");
    setPassword("");
    setNextPassword("");
    setConfirmPassword("");
    setPhase({ kind: "form" });
  }

  if (phase.kind === "choose") {
    return (
      <StaffPortalLayout>
      <main className="entry entry-workspaces">
        <header className="entry-top">
          <Brand />
          <button type="button" className="entry-quiet" onClick={signOut}>
            Sign out
          </button>
        </header>
        <section className="entry-workspace-body">
          <h1>Choose your workspace</h1>
          <ul className="workspace-list">
            {phase.choices.map((choice) => (
              <li key={choice.id}>
                <button type="button" onClick={() => openWorkspace(choice)}>
                  <RoleIcon kind={choice.kind} />
                  <span className="workspace-title">{choice.label}</span>
                  <span className="workspace-place">{choice.detail}</span>
                  <span className="workspace-summary">{choice.summary}</span>
                  <span className="workspace-open">Open workspace →</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </main>
      </StaffPortalLayout>
    );
  }

  const showForm =
    phase.kind === "form" ||
    phase.kind === "credentials" ||
    phase.kind === "denied" ||
    (phase.kind === "unavailable" && !readToken());

  return (
    <StaffPortalLayout>
    <main className="entry">
      <section className="entry-brand-panel">
        <Brand />
        <div className="entry-brand-copy">
          <h1>Remittance operations</h1>
          <p>Manage agents, transfers, and payouts in one place.</p>
        </div>
        <RouteMark />
      </section>
      <section className="entry-sign">
        <div className="entry-form">
          <h2>Staff sign-in</h2>
          {restoring ? <p role="status">Checking the session.</p> : null}
          {phase.kind === "password" ? (
            <form onSubmit={changePassword}>
              <h2>Change your temporary password</h2>
              <p>This password was set for you. Choose a new one before opening a workspace.</p>
              {needCurrent ? (
                <>
                  <label htmlFor="current-password">Temporary password</label>
                  <input
                    id="current-password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </>
              ) : null}
              <label htmlFor="new-password">New password</label>
              <input
                id="new-password"
                type="password"
                value={nextPassword}
                onChange={(event) => setNextPassword(event.target.value)}
                autoComplete="new-password"
                required
              />
              <label htmlFor="confirm-password">Confirm new password</label>
              <input
                id="confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                required
              />
              {phase.notice ? <p className="error">{phase.notice}</p> : null}
              <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending} aria-busy={pending || undefined}>
                {pending ? "Saving..." : "Save password"}
              </button>
            </form>
          ) : null}
          {showForm ? (
            <form onSubmit={signIn}>
              <label htmlFor="staff-email">Email or username</label>
              <input
                id="staff-email"
                type="text"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="username"
                required
              />
              <label htmlFor="staff-password">Password</label>
              <div className="entry-password">
                <input
                  id="staff-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              {phase.kind === "credentials" ? <p className="error">The email or password is incorrect.</p> : null}
              {phase.kind === "denied" ? <p className="error">This account cannot open the staff app.</p> : null}
              {phase.kind === "unavailable" ? <p className="error">The sign-in service is unavailable.</p> : null}
              <button type="submit" className={pending ? "is-pending" : undefined} disabled={pending} aria-busy={pending || undefined}>
                {pending ? "Signing in..." : "Sign in"}
              </button>
            </form>
          ) : null}
          {phase.kind === "unavailable" && readToken() ? (
            <>
              <h2>The service is unavailable.</h2>
              <p>The API did not confirm this session. Retry when it is reachable, or sign out and sign in again.</p>
              <button
                type="button"
                onClick={() => {
                  const current = readToken();
                  if (current) {
                    void continueWithToken(current, { fresh: true });
                  } else {
                    setPhase({ kind: "form" });
                  }
                }}
              >
                Retry
              </button>
              <button type="button" className="entry-quiet" onClick={signOut}>
                Sign out
              </button>
            </>
          ) : null}
          {phase.kind === "unassigned" ? (
            <>
              <p>This account is signed in and has no active membership.</p>
              <button type="button" className="entry-quiet" onClick={signOut}>
                Sign out
              </button>
            </>
          ) : null}
          <p className="entry-release">{releaseMark}</p>
        </div>
      </section>
    </main>
    </StaffPortalLayout>
  );
}

function Brand() {
  return (
    <div className="entry-brand">
      <span className="entry-mark" aria-hidden="true">
        S
      </span>
      <span>Same Soft</span>
    </div>
  );
}

function RouteMark() {
  return (
    <svg className="entry-route" viewBox="0 0 360 180" aria-hidden="true" focusable="false">
      <path d="M28 128 C 88 128, 108 42, 176 52 S 268 146, 332 78" fill="none" stroke="#087F76" strokeWidth="2" />
      <path d="M48 150 H 312" fill="none" stroke="#1E3346" strokeWidth="1" />
      <circle cx="28" cy="128" r="5" fill="#F5F7F8" />
      <circle cx="176" cy="52" r="5" fill="#087F76" />
      <circle cx="332" cy="78" r="5" fill="#F5F7F8" />
    </svg>
  );
}

function RoleIcon({ kind }: { kind: WorkspaceChoice["kind"] }) {
  const props = {
    viewBox: "0 0 24 24",
    width: 24,
    height: 24,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    "aria-hidden": true as const,
    focusable: false as const,
  };
  const paths: Record<WorkspaceChoice["kind"], ReactNode> = {
    organization: <path d="M4 20h16M6 20V6h8v14M14 10h4v10M9 9h2M9 13h2" />,
    "main-agent": <path d="M4 19h16M7 19V8l5-3 5 3v11M10 19v-4h4v4" />,
    branch: <path d="M4 20h16M6 20V9l6-4 6 4v11M10 20v-5h4v5" />,
    operator: <path d="M4 18h16M7 18V8h10v10M9 11h6M12 8V5" />,
    review: <path d="M7 3h7l4 4v14H7zM14 3v5h5M9 13h6M9 17h4" />,
    compliance: <path d="M7 3h7l4 4v14H7zM14 3v5h5M9 13l2 2 4-4" />,
    funding: <path d="M4 8h16v10H4zM4 12h16M8 8V6h8v2" />,
  };
  return (
    <span className="workspace-icon" aria-hidden="true">
      <svg {...props}>{paths[kind]}</svg>
    </span>
  );
}
