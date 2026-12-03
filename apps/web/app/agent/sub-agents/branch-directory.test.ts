import assert from "node:assert/strict";
import test from "node:test";
import { filterBranches, invitationLabel, signInLabel } from "./branch-directory";

test("Not sent is only the genuine absence of an invitation", () => {
  assert.equal(invitationLabel("none").text, "Not sent");
  assert.equal(invitationLabel("").text, "Unknown");
  assert.equal(invitationLabel(null).text, "Unknown");
  assert.equal(invitationLabel(undefined).text, "Unknown");
  assert.equal(invitationLabel("PENDING · FAILED").text, "Failed");
  assert.equal(invitationLabel("PENDING · SENT").text, "Sent");
  assert.equal(invitationLabel("PENDING · PENDING").text, "Pending");
  assert.equal(invitationLabel("ACCEPTED · SENT").text, "Accepted");
  assert.equal(invitationLabel("not available").text, "Unknown");
});

test("sign-in replaces a failed invitation on the branch list", () => {
  assert.equal(signInLabel("temporary").text, "Temporary password");
  assert.equal(signInLabel("ready").text, "Ready");
  assert.equal(signInLabel("none").text, "No sign-in");
  assert.equal(signInLabel(undefined).text, "No sign-in");
});

test("search and status filter the full authorized list", () => {
  const branches = [
    { id: "1", name: "Idle LTM", code: "main", status: "ACTIVE" },
    { id: "2", name: "Harbor Desk", code: "hrb", status: "DRAFT" },
    { id: "3", name: "Idle North", code: "nth", status: "SUSPENDED" },
  ];
  assert.deepEqual(
    filterBranches(branches, "idle", "").map((branch) => branch.id),
    ["1", "3"],
  );
  assert.deepEqual(
    filterBranches(branches, "hrb", "DRAFT").map((branch) => branch.id),
    ["2"],
  );
  assert.deepEqual(
    filterBranches(branches, "", "ACTIVE").map((branch) => branch.id),
    ["1"],
  );
});
