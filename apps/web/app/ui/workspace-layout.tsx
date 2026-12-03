"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { apiRequest } from "../lib/api";
import { useSession } from "../lib/session";
import { workspaceChoices, type WorkspaceChoice } from "../lib/staff-session";
import { readMembershipId, readWorkspaceId, saveMembershipId, saveWorkspaceId, subscribeMembership, subscribeWorkspace } from "../lib/workspace";
import { Button } from "./components";
import { AccessDenied, LoadingState } from "./states";
import {
  assignedTasks,
  menuAllows,
  menuRoleForWorkspace,
  taskIsCurrent,
  tasksForWorkspace,
  workspaceDisplayName,
  workspaceForPath,
} from "./workspace-nav";

export function WorkspaceLayout({ children }: { children: ReactNode }) {
  const session = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const menuId = useId();
  const accountId = useId();
  const chosenWorkspaceId = useRef("");
  const principal = session.principal;
  const [open, setOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [hrefs, setHrefs] = useState<string[] | null>(null);
  const [menuVersion, setMenuVersion] = useState(0);
  const [storedIds, setStoredIds] = useState({ membershipId: "", workspaceId: "" });
  const [idsReady, setIdsReady] = useState(false);
  const activeWorkspace =
    principal && idsReady
      ? workspaceForPath(principal, pathname, storedIds.membershipId, storedIds.workspaceId)
      : null;
  const menuRole = principal && activeWorkspace ? menuRoleForWorkspace(activeWorkspace, principal) : "";

  useEffect(() => {
    const sync = () => {
      setStoredIds({ membershipId: readMembershipId(), workspaceId: readWorkspaceId() });
      setIdsReady(true);
    };
    sync();
    const stopWorkspace = subscribeWorkspace(sync);
    const stopMembership = subscribeMembership(sync);
    return () => {
      stopWorkspace();
      stopMembership();
    };
  }, []);

  useEffect(() => {
    if (!session.token || !menuRole) {
      return;
    }
    let cancel = false;
    setHrefs(null);
    void apiRequest<{ hrefs: string[] }>(`/role-menus?role=${encodeURIComponent(menuRole)}`, session.token).then((result) => {
      if (!cancel && result.ok) {
        setHrefs(result.data.hrefs);
      }
    });
    return () => {
      cancel = true;
    };
  }, [session.token, menuRole, menuVersion]);

  useEffect(() => {
    const refresh = () => setMenuVersion((current) => current + 1);
    window.addEventListener("remit-role-menus", refresh);
    return () => window.removeEventListener("remit-role-menus", refresh);
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 800px)");
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    setOpen(false);
    setAccountOpen(false);
  }, [pathname]);

  const activeWorkspaceId = activeWorkspace?.id ?? "";

  useEffect(() => {
    if (!idsReady || !activeWorkspace?.membershipId) {
      return;
    }
    if (activeWorkspace.membershipId === storedIds.membershipId) {
      return;
    }
    saveMembershipId(activeWorkspace.membershipId);
  }, [activeWorkspace?.membershipId, idsReady, storedIds.membershipId]);

  useEffect(() => {
    if (!idsReady || !activeWorkspaceId) {
      return;
    }
    if (chosenWorkspaceId.current && chosenWorkspaceId.current !== activeWorkspaceId) {
      return;
    }
    if (readWorkspaceId() !== activeWorkspaceId) {
      saveWorkspaceId(activeWorkspaceId);
    }
  }, [activeWorkspaceId, idsReady, pathname]);

  useEffect(() => {
    if (principal?.mustChangePassword) {
      router.replace("/login");
    }
  }, [principal, router]);

  if (!idsReady || !principal) {
    return <LoadingState label={principal ? "Loading the workspace." : "Loading the session."} />;
  }

  if (principal.mustChangePassword) {
    return <LoadingState label="A password change is required." />;
  }

  const active = activeWorkspace;
  if (!active) {
    return <AccessDenied onSignOut={session.signOut} />;
  }

  const choices = workspaceChoices(principal);
  const tasks = hrefs ? assignedTasks(active, hrefs) : tasksForWorkspace(active);
  const place = workspaceDisplayName(active);
  const controlsClosed =
    (pathname === "/desk/controls" || pathname.startsWith("/desk/controls/")) && active.kind !== "funding";
  const menuHidden = hrefs !== null && !menuAllows(pathname, hrefs) && !controlsClosed;

  function chooseWorkspace(choice: WorkspaceChoice): void {
    chosenWorkspaceId.current = choice.id;
    saveWorkspaceId(choice.id);
    if (choice.membershipId) {
      saveMembershipId(choice.membershipId);
    }
    router.push(choice.href);
  }

  return (
    <div className={open ? "workspace is-open" : "workspace"}>
      {narrow && open ? (
        <button type="button" className="workspace-scrim" aria-label="Close navigation" onClick={() => setOpen(false)} />
      ) : null}
      <aside id={menuId} className="workspace-side" aria-label="Workspace" inert={narrow && !open ? true : undefined}>
        <p className="workspace-wordmark">
          <span className="capture-mark" aria-hidden="true">
            S
          </span>
          Same Soft
        </p>
        <nav className="workspace-nav">
          {tasks.map((task) => (
            <Link
              key={task.href}
              href={task.href}
              aria-current={taskIsCurrent(pathname, task.href, tasks.map((item) => item.href)) ? "page" : undefined}
            >
              {task.label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="workspace-content">
        <header className="workspace-top">
          <div className="workspace-identity">
            {narrow ? (
              <Button
                variant="quiet"
                aria-expanded={open}
                aria-controls={menuId}
                onClick={() => setOpen((current) => !current)}
              >
                {open ? "Close menu" : "Open menu"}
              </Button>
            ) : null}
            <div>
              <p className="workspace-kicker">{active.label}</p>
              <strong>{place}</strong>
            </div>
          </div>
          <div className="workspace-tools">
            {choices.length > 1 ? (
              <label className="workspace-switch">
                Workspace
                <select
                  aria-label="Workspace"
                  value={active.id}
                  onChange={(event) => {
                    const choice = choices.find((item) => item.id === event.target.value);
                    if (choice) {
                      chooseWorkspace(choice);
                    }
                  }}
                >
                  {choices.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label} — {workspaceDisplayName(choice)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="workspace-account">
              <Button
                variant="quiet"
                aria-expanded={accountOpen}
                aria-controls={accountId}
                onClick={() => setAccountOpen((current) => !current)}
              >
                Account
              </Button>
              {accountOpen ? (
                <div id={accountId} className="workspace-account-menu" role="menu">
                  <Button variant="secondary" role="menuitem" onClick={session.signOut}>
                    Sign out
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <main className="workspace-main">
          {menuHidden ? <p>This menu is not assigned to this role.</p> : children}
        </main>
      </div>
    </div>
  );
}
