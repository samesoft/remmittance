"use client";

import { useState, type FormEvent } from "react";
import { Button } from "./components";

const roleLabels: Record<string, string> = {
  MAIN_ADMIN: "Main-agent administrator",
  MAIN_AGENT_ADMIN: "Main-agent administrator",
  BRANCH_ADMIN: "Branch administrator",
  SUB_AGENT_ADMIN: "Branch administrator",
  OPERATOR: "Operator",
  DOCUMENT_REVIEWER: "Document reviewer",
};

const roleChoices = ["MAIN_AGENT_ADMIN", "SUB_AGENT_ADMIN", "OPERATOR"] as const;

export function roleLabel(role: string): string {
  return roleLabels[role] ?? role;
}

export function staffError(code: string): string {
  if (code === "forbidden") {
    return "That role cannot be changed.";
  }
  if (code === "conflict") {
    return "This person already has that role in the branch.";
  }
  if (code === "password_reset_unavailable") {
    return "The password reset email could not be sent.";
  }
  if (code === "not_found") {
    return "That user was not found.";
  }
  return "The user could not be saved.";
}

function selectedRole(role: string): string {
  if (role === "MAIN_ADMIN") {
    return "MAIN_AGENT_ADMIN";
  }
  if (role === "BRANCH_ADMIN") {
    return "SUB_AGENT_ADMIN";
  }
  return role;
}

export function StaffEditor({
  name,
  role,
  canEditRole,
  pending,
  onCancel,
  onSave,
}: {
  name: string;
  role: string;
  canEditRole: boolean;
  pending: boolean;
  onCancel: () => void;
  onSave: (input: { name: string; role?: string }) => void;
}) {
  const [nextName, setNextName] = useState(name);
  const [nextRole, setNextRole] = useState(selectedRole(role));
  const roleEditable = canEditRole && roleChoices.includes(nextRole as (typeof roleChoices)[number]);

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onSave({ name: nextName, role: roleEditable ? nextRole : undefined });
  }

  return (
    <form className="ui-form" onSubmit={submit}>
      <fieldset>
        <legend>Edit user</legend>
        <label>
          Name
          <input value={nextName} onChange={(event) => setNextName(event.target.value)} required maxLength={200} />
        </label>
        {roleEditable ? (
          <label>
            Role
            <select value={nextRole} onChange={(event) => setNextRole(event.target.value)}>
              {roleChoices.map((choice) => (
                <option key={choice} value={choice}>
                  {roleLabel(choice)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p>Role {roleLabel(role)}</p>
        )}
        <p>Reset password sends an email. The new password is chosen by that person and is not entered here.</p>
      </fieldset>
      <div className="ui-form-actions">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" pending={pending} disabled={pending}>
          {pending ? "Saving..." : "Save"}
        </Button>
      </div>
    </form>
  );
}
