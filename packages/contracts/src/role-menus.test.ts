import assert from "node:assert/strict";
import test from "node:test";
import { updateRoleMenusSchema } from "./role-menus";

test("a role menu saves one role and its chosen routes", () => {
  const parsed = updateRoleMenusSchema.safeParse({
    role: "OPERATOR",
    hrefs: ["/desk", "/desk/transfers/new"],
  });
  assert.equal(parsed.success, true);
});

test("compliance can be given the compliance queue and the customer report", () => {
  const parsed = updateRoleMenusSchema.safeParse({
    role: "PLATFORM_COMPLIANCE",
    hrefs: ["/platform/customers", "/desk/compliance", "/desk/compliance/report"],
  });
  assert.equal(parsed.success, true);
});

test("platform administrator keeps role menus, countries, and cities", () => {
  assert.equal(
    updateRoleMenusSchema.safeParse({
      role: "PLATFORM_ADMIN",
      hrefs: ["/platform/role-menus", "/platform/settings/countries", "/platform/settings/cities"],
    }).success,
    true,
  );
  assert.equal(
    updateRoleMenusSchema.safeParse({
      role: "PLATFORM_ADMIN",
      hrefs: ["/platform/role-menus", "/platform/company"],
    }).success,
    false,
  );
  assert.equal(
    updateRoleMenusSchema.safeParse({
      role: "PLATFORM_ADMIN",
      hrefs: ["/platform/company"],
    }).success,
    false,
  );
  assert.equal(
    updateRoleMenusSchema.safeParse({
      role: "PLATFORM_ADMIN",
      hrefs: ["/platform/role-menus", "/platform/role-menus"],
    }).success,
    false,
  );
});
