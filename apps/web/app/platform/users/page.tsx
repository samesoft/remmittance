"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Button, DataTable, EmptyState, FormField, InlineAlert, PageHeader, Select, StatusBadge } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { statusTone } from "../../ui/status";

type PlatformUser = {
  appUserId: string;
  name: string;
  username: string;
  email: string;
  role: "PLATFORM_ADMIN" | "PLATFORM_FINANCE";
  roles?: Array<"PLATFORM_ADMIN" | "PLATFORM_FINANCE">;
  accessStatus: string;
  self: boolean;
};

const emptyForm = {
  name: "",
  username: "",
  password: "",
  role: "PLATFORM_FINANCE" as PlatformUser["role"],
};

const emptyProfile = {
  username: "",
  currentPassword: "",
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
  return role;
}

function createError(code: string): string {
  if (code === "conflict") {
    return "That username is already in use.";
  }
  if (code === "forbidden") {
    return "A platform administrator has to create this user.";
  }
  if (code === "invalid_request") {
    return "Enter a name, a username, a password of at least 8 characters, and a platform role.";
  }
  return "The user could not be created.";
}

function profileError(code: string): string {
  if (code === "confirm_password") {
    return "Enter the new password the same way in both fields.";
  }
  if (code === "current_password") {
    return "The current password is incorrect.";
  }
  if (code === "conflict") {
    return "That username is already in use.";
  }
  if (code === "invalid_request") {
    return "Enter a username, the current password, and the same new password twice.";
  }
  return "The profile could not be saved.";
}

export default function PlatformUsersPage() {
  const session = useSession();
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [form, setForm] = useState(emptyForm);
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
      setError(createError(result.error));
      return;
    }
    setUsers(result.data.users);
    setError("");
  }

  useEffect(() => {
    if (entryPreview || !session.token || !admin) {
      return;
    }
    void load();
  }, [session.token, admin]);

  async function createUser(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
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
    setProfile({ ...profile, currentPassword: "", newPassword: "", confirmPassword: "" });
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
      className="ui-list-compact"
      header={
        <PageHeader
          title="Users"
          description="Platform administrators and platform finance users. The password is saved in the sign-in service and is not kept in this app."
        />
      }
    >
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {admin ? (
        <form onSubmit={(event) => void createUser(event)}>
          <FormField id="platform-user-name" label="Name">
            <input
              id="platform-user-name"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              required
              maxLength={200}
            />
          </FormField>
          <FormField id="platform-user-username" label="Username" hint="Letters, numbers, dots, and hyphens. This is the sign-in username.">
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
          <FormField id="platform-user-password" label="Password" hint="At least 8 characters. It is not shown again after you save.">
            <input
              id="platform-user-password"
              type="password"
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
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
                setForm({ ...form, role: event.target.value === "PLATFORM_ADMIN" ? "PLATFORM_ADMIN" : "PLATFORM_FINANCE" })
              }
            >
              <option value="PLATFORM_ADMIN">Platform administrator</option>
              <option value="PLATFORM_FINANCE">Platform finance</option>
            </Select>
          </FormField>
          <Button type="submit" disabled={pending !== ""}>
            {pending === "create" ? "Creating..." : "Create user"}
          </Button>
        </form>
      ) : null}
      {users.length === 0 ? (
        <EmptyState title="No platform users yet" description="A platform administrator creates the first additional user here." />
      ) : (
        <DataTable
          className="ui-users-table"
          caption="Platform users"
          columns={[
            { key: "name", header: "Name" },
            { key: "username", header: "Username" },
            { key: "email", header: "Email" },
            { key: "role", header: "Role" },
            { key: "access", header: "Access" },
            { key: "actions", header: "Actions" },
          ]}
          rows={users.map((person) => ({
            id: person.appUserId,
            cells: {
              name: person.self ? `${person.name} (you)` : person.name,
              username: person.username,
              email: person.email,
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
      )}
      {editing ? (
        <form onSubmit={(event) => void saveProfile(event)}>
          <h2>Edit {editing.name}</h2>
          <FormField id="profile-username" label="Username" hint="Saving changes the sign-in username.">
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
          <FormField id="profile-current-password" label="Current password">
            <input
              id="profile-current-password"
              type="password"
              value={profile.currentPassword}
              onChange={(event) => setProfile({ ...profile, currentPassword: event.target.value })}
              autoComplete="current-password"
              required
              maxLength={72}
            />
          </FormField>
          <FormField id="profile-new-password" label="New password" hint="At least 8 characters.">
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
          <Button type="submit" disabled={pending !== ""}>
            {pending === "save" ? "Saving..." : "Save profile"}
          </Button>
          {editing.self ? (
            <p>You keep your own role.</p>
          ) : (
            <FormField id="assigned-role" label="Platform role" hint="Saving replaces any other platform role for this person.">
              <Select
                id="assigned-role"
                value={assignedRole}
                onChange={(event) =>
                  setAssignedRole(event.target.value === "PLATFORM_ADMIN" ? "PLATFORM_ADMIN" : "PLATFORM_FINANCE")
                }
              >
                <option value="PLATFORM_ADMIN">Platform administrator</option>
                <option value="PLATFORM_FINANCE">Platform finance</option>
              </Select>
            </FormField>
          )}
          {editing.self ? null : (
            <Button disabled={pending !== ""} onClick={() => void saveRole()}>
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
        </form>
      ) : null}
    </ListPage>
  );
}
