import assert from "node:assert/strict";
import test from "node:test";
import { createPlatformUserSchema, platformUsernameDomain, updatePlatformSignInSchema } from "./platform-user";

test("a platform user is a username, a password, and a platform role", () => {
  const parsed = createPlatformUserSchema.safeParse({
    name: "Platform admin",
    username: "Platform.Admin",
    password: "a-long-secret",
    role: "PLATFORM_ADMIN",
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.username, "platform.admin");
    assert.equal(`${parsed.data.username}@${platformUsernameDomain}`, "platform.admin@staff.remit.local");
  }
});

test("a platform admin reset uses the new password twice and not the current password", () => {
  const parsed = updatePlatformSignInSchema.safeParse({
    username: "Platform.Admin",
    newPassword: "a-new-secret",
    confirmPassword: "a-new-secret",
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.username, "platform.admin");
  }
  assert.equal(
    updatePlatformSignInSchema.safeParse({
      username: "platform.admin",
      newPassword: "a-new-secret",
      confirmPassword: "a-different-secret",
    }).success,
    false,
  );
});

test("a platform user cannot take a tenant role or a short password", () => {
  assert.equal(
    createPlatformUserSchema.safeParse({
      name: "Finance",
      username: "finance.desk",
      password: "short",
      role: "PLATFORM_FINANCE",
    }).success,
    false,
  );
  assert.equal(
    createPlatformUserSchema.safeParse({
      name: "Compliance",
      username: "compliance.desk",
      password: "a-long-secret",
      role: "PLATFORM_COMPLIANCE",
    }).success,
    true,
  );
  assert.equal(
    createPlatformUserSchema.safeParse({
      name: "Operator",
      username: "desk.operator",
      password: "a-long-secret",
      role: "OPERATOR",
    }).success,
    false,
  );
  assert.equal(
    createPlatformUserSchema.safeParse({
      name: "Admin",
      username: "platform.admin",
      password: "platform.admin",
      role: "PLATFORM_ADMIN",
    }).success,
    false,
  );
});
