"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { apiRequest, type Principal } from "../lib/api";
import { useSession } from "../lib/session";
import { accountUpdateError } from "../lib/staff-session";
import { entryPreview } from "./preview-principals";
import { Button, FormField } from "./components";

export function AccountMenu({
  principal,
  roleLabel,
  place,
  onSignOut,
  onSaved,
}: {
  principal: Principal;
  roleLabel: string;
  place: string;
  onSignOut: () => void;
  onSaved: () => Promise<void>;
}) {
  const session = useSession();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState(principal.username ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const label = principal.displayName?.trim() || principal.username?.trim() || "Account";
  const meta = [principal.username?.trim(), roleLabel, place].filter((part) => part && part.length > 0).join(" · ");

  useEffect(() => {
    setUsername(principal.username ?? "");
  }, [principal.username]);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const problem = accountUpdateError(username, currentPassword, nextPassword, confirm);
    if (problem) {
      setNotice("");
      setError(problem);
      return;
    }
    if (entryPreview) {
      setNotice("");
      setError("This preview does not change the account.");
      return;
    }
    setPending(true);
    setError("");
    setNotice("");
    const result = await apiRequest<{ username: string; passwordChanged: boolean }>("/me/sign-in", session.token, {
      method: "PATCH",
      body: JSON.stringify({
        username: username.trim().toLowerCase(),
        currentPassword,
        ...(nextPassword.length > 0 ? { newPassword: nextPassword } : {}),
      }),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.message || "The account could not be updated.");
      return;
    }
    setCurrentPassword("");
    setNextPassword("");
    setConfirm("");
    setUsername(result.data.username);
    setNotice(
      result.data.passwordChanged
        ? `Saved. Sign in next time as ${result.data.username} with the new password.`
        : `Saved. Sign in next time as ${result.data.username}.`,
    );
    await onSaved();
  }

  return (
    <div className="workspace-account">
      <Button variant="quiet" aria-expanded={open} aria-controls={menuId} title={label} onClick={() => setOpen((current) => !current)}>
        {label}
      </Button>
      {open ? (
        <div id={menuId} className="workspace-account-menu">
          <p className="workspace-account-name">{principal.displayName?.trim() || label}</p>
          {meta ? <p className="workspace-account-meta">{meta}</p> : null}
          <form onSubmit={(event) => void save(event)}>
            <FormField id={`${menuId}-username`} label="Username" required>
              <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
            </FormField>
            <FormField id={`${menuId}-current`} label="Current password" required>
              <input
                type={showPassword ? "text" : "password"}
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </FormField>
            <FormField id={`${menuId}-next`} label="New password">
              <span className="ui-password">
                <input
                  id={`${menuId}-next`}
                  type={showPassword ? "text" : "password"}
                  value={nextPassword}
                  onChange={(event) => setNextPassword(event.target.value)}
                  autoComplete="new-password"
                />
                <Button type="button" variant="secondary" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((current) => !current)}>
                  {showPassword ? "Hide" : "Show"}
                </Button>
              </span>
            </FormField>
            <FormField id={`${menuId}-confirm`} label="Confirm new password">
              <input
                type={showPassword ? "text" : "password"}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
              />
            </FormField>
            {error ? <p className="error">{error}</p> : null}
            {notice ? <p>{notice}</p> : null}
            <Button type="submit" pending={pending} disabled={pending}>
              {pending ? "Saving..." : "Save"}
            </Button>
          </form>
          <Button variant="secondary" onClick={onSignOut}>
            Sign out
          </Button>
        </div>
      ) : null}
    </div>
  );
}
