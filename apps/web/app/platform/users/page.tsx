"use client";

import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Button, DataTable, EmptyState, FormField, InlineAlert, PageHeader, Select, StatusBadge } from "../../ui/components";
import { LoadingState } from "../../ui/states";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { statusTone } from "../../ui/status";

type PlatformUser = {
  appUserId: string;
  name: string;
  username: string;
  email: string;
  role: "PLATFORM_ADMIN" | "PLATFORM_FINANCE" | "PLATFORM_COMPLIANCE";
  roles?: Array<"PLATFORM_ADMIN" | "PLATFORM_FINANCE" | "PLATFORM_COMPLIANCE">;
  accessStatus: string;
  self: boolean;
};

const emptyForm = {
  name: "",
  username: "",
  password: "",
  role: "PLATFORM_FINANCE" as PlatformUser["role"],
};

const usersCacheKey = "remit.platformUsers";

const emptyProfile = {
  username: "",
  newPassword: "",
  confirmPassword: "",
};

function roleText(person: PlatformUser): string {
  const roles = person.roles && person.roles.length > 0 ? person.roles : [person.role];
  return roles.map((role) => roleLabel(role)).join(", ");
}

function roleLabel(role: string): string {
  if (role === "PLATFORM_ADMIN") {
    return "Platform administrator";
  }
  if (role === "PLATFORM_FINANCE") {
    return "Platform finance";
  }
  if (role === "PLATFORM_COMPLIANCE") {
    return "Compliance";
  }
  return role;
}

function chosenRole(value: string): PlatformUser["role"] {
  if (value === "PLATFORM_ADMIN" || value === "PLATFORM_COMPLIANCE") {
    return value;
  }
  return "PLATFORM_FINANCE";
}

function createError(code: string): string {
  if (code === "conflict") {
    return "That username is already in use.";
  }
  if (code === "forbidden") {
    return "A platform administrator has to create this user.";
  }
  if (code === "confirm_password") {
    return "Enter the password the same way in both fields.";
  }
  if (code === "invalid_request") {
    return "Enter a name, a username, a password of at least 8 characters, and a platform role.";
  }
  return "The user could not be created.";
}

function loadError(code: string): string {
  if (code === "forbidden" || code === "unauthorized") {
    return "A platform administrator has to open this page.";
  }
  if (code === "unavailable") {
    return "The user list could not be loaded. Try again in a moment.";
  }
  return "The user list could not be loaded.";
}

function profileError(code: string): string {
  if (code === "confirm_password") {
    return "Enter the new password the same way in both fields.";
  }
  if (code === "conflict") {
    return "That username is already in use.";
  }
  if (code === "invalid_request") {
    return "Enter a username and the same new password twice.";
  }
  return "The profile could not be saved.";
}

export default function PlatformUsersPage() {
  const session = useSession();
  const [users, setUsers] = useState<PlatformUser[] | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [editing, setEditing] = useState<PlatformUser | null>(null);
  const [profile, setProfile] = useState(emptyProfile);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [assignedRole, setAssignedRole] = useState<PlatformUser["role"]>("PLATFORM_FINANCE");
  const [pending, setPending] = useState<"" | "create" | "save" | "role">("");
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  async function load(): Promise<void> {
    const result = await apiRequest<{ users: PlatformUser[] }>("/platform/users", session.token);
    if (!result.ok) {
      setError(loadError(result.error));
      setUsers((current) => current ?? []);
      return;
    }
    setUsers(result.data.users);
    sessionStorage.setItem(usersCacheKey, JSON.stringify(result.data.users));
    setError("");
  }

  useLayoutEffect(() => {
    const raw = sessionStorage.getItem(usersCacheKey);
    if (!raw) {
      return;
    }
    try {
      const parsed = JSON.parse(raw) as PlatformUser[];
      if (Array.isArray(parsed)) {
        setUsers(parsed);
      }
    } catch {
      sessionStorage.removeItem(usersCacheKey);
    }
  }, []);

  useEffect(() => {
    if (entryPreview || !session.token || !admin) {
      return;
    }
    void load();
  }, [session.token, admin]);

  async function createUser(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (form.password !== confirmPassword) {
      setNotice("");
      setError(createError("confirm_password"));
      return;
    }
    setPending("create");
    setNotice("");
    setError("");
    const result = await apiRequest<{ username: string }>("/platform/users", session.token, {
      method: "POST",
      body: JSON.stringify(form),
    });
    setPending("");
    if (!result.ok) {
      setError(createError(result.error));
      return;
    }
    setForm(emptyForm);
    setConfirmPassword("");
    setShowPassword(false);
    setNotice(`${result.data.username} can sign in with that username and the password you entered.`);
    await load();
  }

  function editProfile(person: PlatformUser): void {
    setEditing(person);
    setAssignedRole(person.role);
    setProfile({ ...emptyProfile, username: person.username });
    setNotice("");
    setError("");
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!editing) {
      return;
    }
    if (profile.newPassword !== profile.confirmPassword) {
      setError(profileError("confirm_password"));
      return;
    }
    setPending("save");
    setNotice("");
    setError("");
    const result = await apiRequest<{ username: string }>(`/platform/users/${editing.appUserId}`, session.token, {
      method: "PATCH",
      body: JSON.stringify(profile),
    });
    setPending("");
    setProfile({ ...profile, newPassword: "", confirmPassword: "" });
    if (!result.ok) {
      setError(profileError(result.error));
      return;
    }
    setEditing(null);
    setProfile(emptyProfile);
    setNotice(`${result.data.username} can sign in with that username and the new password.`);
    await load();
  }

  async function saveRole(): Promise<void> {
    if (!editing || editing.self) {
      return;
    }
    setPending("role");
    setNotice("");
    setError("");
    const result = await apiRequest<{ role: PlatformUser["role"] }>(
      `/platform/users/${editing.appUserId}/role`,
      session.token,
      {
        method: "PUT",
        body: JSON.stringify({ role: assignedRole }),
      },
    );
    setPending("");
    if (!result.ok) {
      setError(result.error === "invalid_request" ? "You keep your own role." : "The role could not be saved.");
      return;
    }
    setNotice(`${editing.name} now has one platform role.`);
    await load();
  }

  return (
    <ListPage
      className="ui-list-compact ui-users-page"
      header={<PageHeader title="Users" description="One platform role per person. Passwords stay in the sign-in service." />}
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {admin ? (
        <form className="ui-users-bar" onSubmit={(event) => void createUser(event)}>
          <FormField id="platform-user-name" label="Name">
            <input
              id="platform-user-name"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              required
              maxLength={200}
            />
          </FormField>
          <FormField id="platform-user-username" label="Username">
            <input
              id="platform-user-username"
              value={form.username}
              onChange={(event) => setForm({ ...form, username: event.target.value })}
              autoComplete="off"
              required
              minLength={2}
              maxLength={32}
            />
          </FormField>
          <FormField id="platform-user-password" label="Password">
            <span className="ui-password">
              <input
                id="platform-user-password"
                type={showPassword ? "text" : "password"}
                value={form.password}
                onChange={(event) => setForm({ ...form, password: event.target.value })}
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={72}
              />
              <Button
                type="button"
                variant="secondary"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((current) => !current)}
              >
                {showPassword ? "Hide" : "Show"}
              </Button>
            </span>
          </FormField>
          <FormField id="platform-user-confirm" label="Re-enter password">
            <input
              id="platform-user-confirm"
              type={showPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={72}
            />
          </FormField>
          <FormField id="platform-user-role" label="Role">
            <Select
              id="platform-user-role"
              value={form.role}
              onChange={(event) =>
                setForm({ ...form, role: chosenRole(event.target.value) })
              }
            >
              <option value="PLATFORM_ADMIN">Platform administrator</option>
              <option value="PLATFORM_FINANCE">Platform finance</option>
              <option value="PLATFORM_COMPLIANCE">Compliance</option>
            </Select>
          </FormField>
          <Button type="submit" pending={pending === "create"} disabled={pending !== ""}>
            {pending === "create" ? "Creating..." : "Create user"}
          </Button>
        </form>
      ) : null}
      {users === null ? <LoadingState label="Loading users." /> : null}
      {users && users.length === 0 ? (
        <EmptyState title="No platform users yet" description="A platform administrator creates the first additional user here." />
      ) : null}
      {users && users.length > 0 ? (
        <DataTable
          className="ui-users-table"
          caption="Platform users"
          columns={[
            { key: "name", header: "Name" },
            { key: "username", header: "Username" },
            { key: "role", header: "Role" },
            { key: "access", header: "Access" },
            { key: "actions", header: "Actions" },
          ]}
          rows={users.map((person) => ({
            id: person.appUserId,
            cells: {
              name: person.self ? `${person.name} (you)` : person.name,
              username: person.username,
              role: roleText(person),
              access: <StatusBadge tone={statusTone(person.accessStatus)}>{person.accessStatus}</StatusBadge>,
              actions: (
                <Button variant="secondary" disabled={pending !== ""} onClick={() => editProfile(person)}>
                  Edit
                </Button>
              ),
            },
          }))}
        />
      ) : null}
      {editing ? (
        <form className="ui-users-bar" onSubmit={(event) => void saveProfile(event)}>
          <h2>Edit {editing.name}</h2>
          <FormField id="profile-username" label="Username">
            <input
              id="profile-username"
              value={profile.username}
              onChange={(event) => setProfile({ ...profile, username: event.target.value })}
              autoComplete="off"
              required
              minLength={2}
              maxLength={32}
            />
          </FormField>
          <FormField id="profile-new-password" label="New password">
            <input
              id="profile-new-password"
              type="password"
              value={profile.newPassword}
              onChange={(event) => setProfile({ ...profile, newPassword: event.target.value })}
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={72}
            />
          </FormField>
          <FormField id="profile-confirm-password" label="Confirm new password">
            <input
              id="profile-confirm-password"
              type="password"
              value={profile.confirmPassword}
              onChange={(event) => setProfile({ ...profile, confirmPassword: event.target.value })}
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={72}
            />
          </FormField>
          <div className="ui-users-actions">
            <Button type="submit" pending={pending === "save"} disabled={pending !== ""}>
              {pending === "save" ? "Saving..." : "Save profile"}
            </Button>
          </div>
          {editing.self ? (
            <p>You keep your own role.</p>
          ) : (
            <FormField id="assigned-role" label="Platform role">
              <Select
                id="assigned-role"
                value={assignedRole}
                onChange={(event) =>
                  setAssignedRole(chosenRole(event.target.value))
                }
              >
                <option value="PLATFORM_ADMIN">Platform administrator</option>
                <option value="PLATFORM_FINANCE">Platform finance</option>
                <option value="PLATFORM_COMPLIANCE">Compliance</option>
              </Select>
            </FormField>
          )}
          <div className="ui-users-actions">
            {editing.self ? null : (
              <Button pending={pending === "role"} disabled={pending !== ""} onClick={() => void saveRole()}>
                {pending === "role" ? "Saving..." : "Save role"}
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={pending !== ""}
              onClick={() => {
                setEditing(null);
                setProfile(emptyProfile);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </ListPage>
  );
}
