"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Button, FormField, InlineAlert, PageHeader, Select } from "../../ui/components";
import { ListPage } from "../../ui/patterns";
import { entryPreview } from "../../ui/preview-principals";
import { menuCatalog, platformAdminLockedMenus } from "../../ui/workspace-nav";

const roles = [
  { id: "PLATFORM_ADMIN", label: "Platform administrator" },
  { id: "PLATFORM_FINANCE", label: "Platform finance" },
  { id: "PLATFORM_COMPLIANCE", label: "Compliance" },
  { id: "MAIN_AGENT_ADMIN", label: "Main-agent administrator" },
  { id: "SUB_AGENT_ADMIN", label: "Branch administrator" },
  { id: "OPERATOR", label: "Operator" },
  { id: "DOCUMENT_REVIEWER", label: "Document reviewer" },
];

export default function RoleMenusPage() {
  const session = useSession();
  const [role, setRole] = useState(roles[0]?.id ?? "PLATFORM_ADMIN");
  const [hrefs, setHrefs] = useState<string[]>([...platformAdminLockedMenus]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const admin = session.principal?.platformRoles.includes("PLATFORM_ADMIN") === true;

  useEffect(() => {
    if (entryPreview || !session.token || !admin) {
      return;
    }
    let cancel = false;
    void apiRequest<{ hrefs: string[] }>(`/role-menus?role=${encodeURIComponent(role)}`, session.token).then((result) => {
      if (cancel) {
        return;
      }
      if (!result.ok) {
        setError("The menu for this role could not be loaded.");
        return;
      }
      setHrefs(withLockedMenus(role, result.data.hrefs));
      setError("");
    });
    return () => {
      cancel = true;
    };
  }, [session.token, admin, role]);

  function toggle(href: string): void {
    if (menuLocked(role, href)) {
      return;
    }
    setHrefs((current) => (current.includes(href) ? current.filter((item) => item !== href) : [...current, href]));
  }

  async function save(): Promise<void> {
    setPending(true);
    setNotice("");
    setError("");
    const result = await apiRequest<{ hrefs: string[] }>("/platform/role-menus", session.token, {
      method: "PUT",
      body: JSON.stringify({ role, hrefs: withLockedMenus(role, hrefs) }),
    });
    setPending(false);
    if (!result.ok) {
      setError("The menu could not be saved.");
      return;
    }
    setHrefs(withLockedMenus(role, result.data.hrefs));
    setNotice("This role now sees the selected menus.");
    window.dispatchEvent(new Event("remit-role-menus"));
  }

  return (
    <ListPage
      header={
        <PageHeader
          title="Role menus"
          description="Choose a role and the menus people with that role can open. Each person has one platform role."
        />
      }
    >
      {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      {admin ? (
        <>
          <FormField id="menu-role" label="Role">
            <Select id="menu-role" value={role} onChange={(event) => setRole(event.target.value)}>
              {roles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
          </FormField>
          <ul className="ui-menu-columns">
            {menuCatalog.map((task) => (
              <li key={task.href}>
                <label>
                  <input
                    type="checkbox"
                    checked={hrefs.includes(task.href)}
                    disabled={menuLocked(role, task.href)}
                    onChange={() => toggle(task.href)}
                  />
                  {task.label}
                </label>
              </li>
            ))}
          </ul>
          <Button pending={pending} disabled={pending} onClick={() => void save()}>
            {pending ? "Saving..." : "Save menus"}
          </Button>
        </>
      ) : (
        <p>A platform administrator assigns these menus.</p>
      )}
    </ListPage>
  );
}

function menuLocked(role: string, href: string): boolean {
  return role === "PLATFORM_ADMIN" && (platformAdminLockedMenus as readonly string[]).includes(href);
}

function withLockedMenus(role: string, hrefs: string[]): string[] {
  if (role !== "PLATFORM_ADMIN") {
    return hrefs;
  }
  return [...hrefs, ...platformAdminLockedMenus.filter((href) => !hrefs.includes(href))];
}
