import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { Principal, TransferRepository } from "@remit/db";
import type { Authenticated } from "./authenticate";
import { createScriptedPayoutProvider } from "./payout-provider";
import { buildApp } from "./server";
import { buildPayoutOtpMessage, createFakeWhatsAppSender } from "./whatsapp";

const operatorId = "11111111-1111-4111-8111-111111111111";
const transferId = "d30df7ae-80d5-4dda-9352-14e3c158a1d2";

function caller(): Principal {
  return {
    appUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    authUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    platformRoles: [],
    memberships: [
      {
        id: operatorId,
        mainAgentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        subAgentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        businessName: "NBO-MAIN",
        branchName: "bbs",
        role: "OPERATOR",
      },
    ],
  };
}

test("a payout code is sent to the entered number and is not returned to the desk", async () => {
  const whatsapp = createFakeWhatsAppSender();
  let openedHash = "";
  let paidHash = "";
  const transfers = {
    async openPayoutOtp(input: { e164: string; codeHash: string }) {
      openedHash = input.codeHash;
      assert.equal(input.e164, "+254712345678");
      return { status: "ok" as const, value: { expiresAt: "2026-12-08T12:05:00Z" } };
    },
    async performPayout(input: { codeHash?: string }) {
      paidHash = input.codeHash ?? "";
      return { status: "ok" as const, value: { id: transferId, status: "PAID" } };
    },
  } as unknown as TransferRepository;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller() }),
    transfers,
    payoutProvider: createScriptedPayoutProvider("accepted"),
    callbackSecret: "test-secret",
    whatsapp,
  });
  try {
    const sent = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/payout-otp`,
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { mobile: "+254 712 345 678" },
    });
    assert.equal(sent.statusCode, 200);
    const body = sent.json() as { expiresAt: string; code?: string };
    assert.equal(body.expiresAt, "2026-12-08T12:05:00Z");
    assert.equal(body.code, undefined);
    assert.equal(whatsapp.sent.length, 1);
    assert.equal(whatsapp.sent[0]?.toE164, "+254712345678");
    const code = whatsapp.sent[0]?.body.match(/\d{6}/)?.[0] ?? "";
    assert.equal(whatsapp.sent[0]?.body, buildPayoutOtpMessage(code));
    assert.equal(openedHash, createHash("sha256").update(code).digest("hex"));

    const paid = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/payout`,
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { otp: code },
    });
    assert.equal(paid.statusCode, 200);
    assert.equal(paidHash, openedHash);
  } finally {
    await app.close();
  }
});

test("a number that is not the receiver's contact is not sent a code", async () => {
  const whatsapp = createFakeWhatsAppSender();
  const transfers = {
    async openPayoutOtp() {
      return { status: "conflict" as const, reason: "customer_number_mismatch" };
    },
  } as unknown as TransferRepository;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller() }),
    transfers,
    payoutProvider: createScriptedPayoutProvider("accepted"),
    callbackSecret: "test-secret",
    whatsapp,
  });
  try {
    const sent = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/payout-otp`,
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { mobile: "+254700000000" },
    });
    assert.equal(sent.statusCode, 409);
    assert.deepEqual(sent.json(), { error: "customer_number_mismatch" });
    assert.equal(whatsapp.sent.length, 0);
  } finally {
    await app.close();
  }
});

test("a code that was not delivered cannot be used", async () => {
  let voided = false;
  let paid = false;
  const transfers = {
    async openPayoutOtp() {
      return { status: "ok" as const, value: { expiresAt: "2026-12-08T12:05:00Z" } };
    },
    async voidPayoutOtp() {
      voided = true;
      return { status: "ok" as const, value: { voided: true as const } };
    },
    async performPayout() {
      paid = true;
      return { status: "ok" as const, value: { id: transferId } };
    },
  } as unknown as TransferRepository;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller() }),
    transfers,
    payoutProvider: createScriptedPayoutProvider("accepted"),
    callbackSecret: "test-secret",
  });
  try {
    const sent = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/payout-otp`,
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { mobile: "+254712345678" },
    });
    assert.equal(sent.statusCode, 409);
    assert.deepEqual(sent.json(), { error: "payout_otp_not_sent" });
    assert.equal(voided, true);
    assert.equal(paid, false);
  } finally {
    await app.close();
  }
});
