import assert from "node:assert/strict";
import test from "node:test";
import { invitationAcceptLink, invitationPasswordLink } from "./invitation-mail";

test("an invitation link uses the public site and the accept page", () => {
  const previous = process.env.WEB_ORIGIN;
  process.env.WEB_ORIGIN = "https://remit.samesoftware.app/";
  try {
    assert.equal(
      invitationAcceptLink("abc123"),
      "https://remit.samesoftware.app/invitations/accept?token=abc123",
    );
    assert.equal(
      invitationPasswordLink("abc123"),
      "https://remit.samesoftware.app/invitations/password?token=abc123",
    );
  } finally {
    if (previous === undefined) {
      delete process.env.WEB_ORIGIN;
    } else {
      process.env.WEB_ORIGIN = previous;
    }
  }
});
