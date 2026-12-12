import assert from "node:assert/strict";
import test from "node:test";
import type { Principal } from "../lib/api";
import {
  assignedTasks,
  menuAllows,
  menuCatalog,
  menuRoleForWorkspace,
  taskIsCurrent,
  tasksForWorkspace,
  workspaceDisplayName,
  workspaceForPath,
} from "./workspace-nav";

function principal(): Principal {
  return {
    appUserId: "app-user",
    authUserId: "auth-user",
    platformRoles: ["PLATFORM_ADMIN"],
    platformCompanyName: "Northwind Remittance Ltd",
    memberships: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        mainAgentId: "tenant",
        subAgentId: "22222222-2222-4222-8222-222222222222",
        businessName: "Harbor Exchange",
        branchName: "Central Branch",
        role: "OPERATOR",
      },
    ],
  };
}

test("platform pages use the organization menu even when the person also operates a desk", () => {
  const active = workspaceForPath(principal(), "/platform/main-agents");
  assert.ok(active);
  assert.equal(active.kind, "organization");
  assert.equal(workspaceDisplayName(active), "Northwind Remittance Ltd");
  const hrefs = tasksForWorkspace(active).map((task) => task.href);
  assert.ok(hrefs.includes("/platform/main-agents"));
  assert.ok(hrefs.includes("/platform/customers"));
  assert.ok(hrefs.includes("/platform/users"));
  assert.ok(hrefs.includes("/platform/role-menus"));
  assert.ok(hrefs.includes("/platform/settings/countries"));
  assert.ok(hrefs.includes("/platform/settings/cities"));
  const countriesAt = hrefs.indexOf("/platform/settings/countries");
  const citiesAt = hrefs.indexOf("/platform/settings/cities");
  assert.ok(countriesAt > hrefs.indexOf("/platform/role-menus"));
  assert.equal(citiesAt, countriesAt + 1);
  assert.ok(hrefs.includes("/platform/journal"));
  assert.ok(hrefs.includes("/platform/database"));
  assert.ok(hrefs.includes("/platform/walkthrough"));
  assert.equal(hrefs.includes("/platform/settings/payout-otp"), false);
  assert.equal(hrefs.includes("/desk"), false);
  assert.equal(hrefs.includes("/desk/transfers/new"), false);
  assert.equal(workspaceDisplayName(active).includes("11111111"), false);
});

test("a role sees a menu only when that route is assigned", () => {
  assert.equal(menuAllows("/desk/transfers/new", ["/desk/transfers/new"]), true);
  assert.equal(menuAllows("/desk/transfers/report", ["/desk/transfers/report"]), true);
  assert.equal(menuAllows("/desk/transfers/report", ["/desk"]), false);
  assert.equal(menuAllows("/platform/journal", ["/platform/journal"]), true);
  assert.equal(menuAllows("/platform/journal", ["/desk/transfers/report"]), false);
  assert.equal(menuAllows("/platform/journal", ["/desk"]), false);
  assert.equal(menuAllows("/desk/funding", ["/desk"]), false);
  assert.equal(menuAllows("/platform/main-agents/new", ["/platform/main-agents"]), true);
  assert.equal(menuAllows("/platform/role-menus", []), true);
  assert.equal(menuAllows("/platform/settings/countries", []), true);
  assert.equal(menuAllows("/platform/settings/cities", []), true);
  assert.equal(menuAllows("/platform/settings/sub-agent-commission", []), true);
  assert.equal(menuCatalog.some((task) => task.href === "/platform/role-menus"), true);
  const caller = principal();
  const organization = workspaceForPath(caller, "/platform/company");
  assert.ok(organization);
  const pinned = assignedTasks(organization, ["/platform/company"]);
  assert.equal(pinned.some((task) => task.href === "/platform/settings/countries"), true);
  assert.equal(pinned.some((task) => task.href === "/platform/settings/cities"), true);
  const active = workspaceForPath(caller, "/platform/company");
  assert.ok(active);
  assert.equal(menuRoleForWorkspace(active, caller), "PLATFORM_ADMIN");
});

test("an operator workspace does not list platform tasks", () => {
  const caller = principal();
  caller.platformRoles = [];
  const active = workspaceForPath(caller, "/desk");
  assert.ok(active);
  assert.equal(active.kind, "operator");
  assert.equal(workspaceDisplayName(active), "Harbor Exchange · Central Branch");
  const hrefs = tasksForWorkspace(active).map((task) => task.href);
  assert.equal(hrefs.includes("/platform/main-agents"), false);
  assert.equal(hrefs.includes("/platform/company"), false);
  assert.equal(hrefs.includes("/desk/transfers/report"), true);
  assert.equal(hrefs.includes("/desk/payout"), true);
  assert.equal(hrefs.includes("/desk/customers"), false);
  assert.equal(hrefs.includes("/desk/intake"), false);
  assert.equal(menuCatalog.some((task) => task.href === "/desk/customers"), false);
  assert.equal(hrefs.includes("/platform/journal"), false);
  const granted = assignedTasks(active, ["/desk", "/desk/transfers/new"]);
  assert.equal(granted.some((task) => task.href === "/desk/payout"), true);
  assert.equal(menuAllows("/desk/payout", ["/desk"]), true);
});

test("the saved membership chooses which main-agent workspace is active", () => {
  const caller = principal();
  caller.platformRoles = [];
  caller.memberships = [
    {
      id: "membership-a",
      mainAgentId: "tenant-a",
      subAgentId: "branch-a",
      businessName: "Harbor Exchange",
      branchName: "Central Branch",
      role: "MAIN_ADMIN",
    },
    {
      id: "membership-b",
      mainAgentId: "tenant-b",
      subAgentId: "branch-b",
      businessName: "Northwind Correspondent Services and International Settlement Desk Limited",
      branchName: "Westlands Desk",
      role: "MAIN_ADMIN",
    },
  ];
  const active = workspaceForPath(caller, "/agent/sub-agents", "membership-b");
  assert.ok(active);
  assert.equal(active.membershipId, "membership-b");
  assert.equal(
    workspaceDisplayName(active),
    "Northwind Correspondent Services and International Settlement Desk Limited · Westlands Desk",
  );
  assert.equal(tasksForWorkspace(active).some((task) => task.href === "/desk"), false);
});

test("organization uses the main-agent menu when that membership is active", () => {
  const caller = principal();
  const membership = caller.memberships[0];
  if (!membership) {
    throw new Error("missing membership");
  }
  membership.role = "MAIN_ADMIN";
  const active = workspaceForPath(caller, "/desk/organization", membership.id);
  assert.ok(active);
  assert.equal(active.kind, "main-agent");
  assert.equal(tasksForWorkspace(active).some((task) => task.href === "/desk/transfers/new"), false);
  assert.equal(tasksForWorkspace(active).some((task) => task.href === "/desk/organization"), true);
});

test("overview stays current only on the dashboard path", () => {
  const hrefs = tasksForWorkspace({
    id: "main",
    kind: "main-agent",
    label: "Main-agent administration",
    summary: "Branches",
    detail: "Harbor Exchange",
    href: "/agent",
    membershipId: "membership-a",
  }).map((task) => task.href);
  assert.equal(taskIsCurrent("/agent", "/agent", hrefs), true);
  assert.equal(taskIsCurrent("/agent/sub-agents", "/agent", hrefs), false);
  assert.equal(taskIsCurrent("/agent/sub-agents", "/agent/sub-agents", hrefs), true);
});

test("compliance opens the customer report and not one agent", () => {
  const caller = principal();
  caller.platformRoles = ["PLATFORM_COMPLIANCE"];
  caller.memberships = [];
  const active = workspaceForPath(caller, "/platform/customers");
  assert.ok(active);
  assert.equal(active.kind, "compliance");
  assert.equal(active.membershipId, null);
  assert.equal(menuRoleForWorkspace(active, caller), "PLATFORM_COMPLIANCE");
  assert.deepEqual(tasksForWorkspace(active).map((task) => task.href), [
    "/platform/customers",
    "/desk/compliance",
    "/desk/compliance/documents",
    "/desk/compliance/report",
  ]);
  const granted = assignedTasks(active, ["/platform/customers", "/desk/compliance"]);
  assert.deepEqual(granted.map((task) => task.href), [
    "/platform/customers",
    "/desk/compliance",
    "/desk/compliance/documents",
  ]);
  assert.equal(workspaceForPath(caller, "/desk/compliance", "", "platform-compliance")?.kind, "compliance");
  assert.equal(menuAllows("/desk/compliance", ["/platform/customers", "/desk/compliance"]), true);
});

test("a document reviewer keeps the compliance queue", () => {
  const caller = principal();
  caller.platformRoles = [];
  const membership = caller.memberships[0];
  if (!membership) {
    throw new Error("missing membership");
  }
  membership.role = "DOCUMENT_REVIEWER";
  const active = workspaceForPath(caller, "/desk/compliance", membership.id, membership.id);
  assert.ok(active);
  assert.equal(active.kind, "review");
  assert.equal(tasksForWorkspace(active).some((task) => task.href === "/desk/compliance"), true);
});

test("a missing platform company name stays a label", () => {
  const caller = principal();
  caller.platformCompanyName = undefined;
  const active = workspaceForPath(caller, "/platform/company");
  assert.ok(active);
  assert.equal(workspaceDisplayName(active), "Name unavailable");
});

test("financial controls follow the open workspace", () => {
  const caller = principal();
  caller.platformRoles = ["PLATFORM_FINANCE"];
  caller.memberships = [
    {
      id: "membership-main",
      mainAgentId: "tenant",
      subAgentId: "branch",
      businessName: "Harbor Exchange",
      branchName: "Central Branch",
      role: "MAIN_ADMIN",
    },
  ];
  const asMainAgent = workspaceForPath(caller, "/desk/controls", "membership-main", "membership-main");
  assert.ok(asMainAgent);
  assert.equal(asMainAgent.kind, "main-agent");
  assert.equal(tasksForWorkspace(asMainAgent).some((task) => task.href === "/desk/controls"), false);
  assert.equal(workspaceForPath(caller, "/desk/controls", "membership-main", "")?.kind, "main-agent");

  const asFunding = workspaceForPath(caller, "/desk/controls", "membership-main", "platform-finance");
  assert.ok(asFunding);
  assert.equal(asFunding.kind, "funding");
  assert.equal(tasksForWorkspace(asFunding).find((task) => task.href === "/desk/controls")?.label, "Financial controls");

  const financeOnly = principal();
  financeOnly.platformRoles = ["PLATFORM_FINANCE"];
  financeOnly.memberships = [];
  assert.equal(workspaceForPath(financeOnly, "/desk/controls")?.kind, "funding");
  assert.equal(workspaceForPath(financeOnly, "/platform/journal")?.kind, "funding");
  assert.equal(tasksForWorkspace(workspaceForPath(financeOnly, "/platform/journal")!).some((task) => task.href === "/platform/journal"), true);
  assert.equal(workspaceForPath(financeOnly, "/platform/settings/sub-agent-commission")?.kind, "funding");
  assert.equal(
    tasksForWorkspace(workspaceForPath(financeOnly, "/platform/settings/sub-agent-commission")!).some(
      (task) => task.href === "/platform/settings/sub-agent-commission",
    ),
    true,
  );
});
