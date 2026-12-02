import assert from "node:assert/strict";
import test from "node:test";
import { staffRoleDecision } from "./branch-admin";

const actor = "actor";
const other = "other";

test("a main-agent administrator can change another person's role inside the tenant", () => {
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: other,
      currentRole: "OPERATOR",
      nextRole: "SUB_AGENT_ADMIN",
      branchScoped: false,
    }),
    "change",
  );
});

test("the same person cannot change their own role", () => {
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: actor,
      currentRole: "MAIN_AGENT_ADMIN",
      nextRole: "OPERATOR",
      branchScoped: false,
    }),
    "forbidden",
  );
});

test("document review and platform roles stay outside staff editing", () => {
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: other,
      currentRole: "OPERATOR",
      nextRole: "DOCUMENT_REVIEWER",
      branchScoped: false,
    }),
    "forbidden",
  );
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: other,
      currentRole: "OPERATOR",
      nextRole: "PLATFORM_ADMIN",
      branchScoped: false,
    }),
    "forbidden",
  );
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: other,
      currentRole: "DOCUMENT_REVIEWER",
      nextRole: "DOCUMENT_REVIEWER",
      branchScoped: false,
    }),
    "keep",
  );
});

test("a legacy main-admin role kept as main-agent administrator is not rewritten", () => {
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: other,
      currentRole: "MAIN_ADMIN",
      nextRole: "MAIN_AGENT_ADMIN",
      branchScoped: false,
    }),
    "keep",
  );
});

test("a branch administrator can update an operator and cannot promote one", () => {
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: other,
      currentRole: "OPERATOR",
      nextRole: "OPERATOR",
      branchScoped: true,
    }),
    "keep",
  );
  assert.equal(
    staffRoleDecision({
      actorUserId: actor,
      subjectUserId: other,
      currentRole: "OPERATOR",
      nextRole: "SUB_AGENT_ADMIN",
      branchScoped: true,
    }),
    "forbidden",
  );
});
