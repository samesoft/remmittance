import assert from "node:assert/strict";
import test from "node:test";
import type { Principal, TransferRepository } from "@remit/db";
import type { Authenticated } from "./authenticate";
import { createScriptedPayoutProvider } from "./payout-provider";
import { buildApp } from "./server";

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

test("payout accepts the transfer id and the TRF reference", async () => {
  const seen: string[] = [];
  const transfers = {
    async previewPayout(input: { actorUserId: string; transferKey: string }) {
      seen.push(input.transferKey);
      return { status: "not_found" as const };
    },
    async performPayout(input: { actorUserId: string; transferKey: string }) {
      seen.push(`post:${input.transferKey}`);
      return { status: "not_found" as const };
    },
  } as TransferRepository;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller() }),
    transfers,
    payoutProvider: createScriptedPayoutProvider("accepted"),
    callbackSecret: "test-secret",
  });
  try {
    const reference = await app.inject({
      method: "GET",
      url: "/transfers/TRF-8c91705442f5/payout",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(reference.statusCode, 404);

    const id = await app.inject({
      method: "GET",
      url: `/transfers/${transferId}/payout`,
      headers: { authorization: "Bearer token" },
    });
    assert.equal(id.statusCode, 404);

    const rejected = await app.inject({
      method: "GET",
      url: "/transfers/not-a-transfer/payout",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(rejected.statusCode, 400);
    assert.deepEqual(rejected.json(), { error: "invalid_request" });

    const recorded = await app.inject({
      method: "POST",
      url: "/transfers/TRF-8c91705442f5/payout",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(recorded.statusCode, 404);
    assert.deepEqual(seen, [ "TRF-8c91705442f5", transferId, "post:TRF-8c91705442f5" ]);
  } finally {
    await app.close();
  }
});

test("payout document upload is scoped to the transfer the operator can pay", async () => {
  const seen: Array<{ transferKey: string; documentType: string; issuingCountry: string; givenName: string; familyName: string }> = [];
  const transfers = {
    async openReceiverDocument(input: {
      actorUserId: string;
      transferKey: string;
      documentType: string;
      issuingCountry: string;
      givenName: string;
      familyName: string;
    }) {
      seen.push({
        transferKey: input.transferKey,
        documentType: input.documentType,
        issuingCountry: input.issuingCountry,
        givenName: input.givenName,
        familyName: input.familyName,
      });
      return {
        status: "ok" as const,
        value: {
          documentId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          uploadToken: "token-once",
          expiresAt: "2026-12-07T00:02:00Z",
        },
      };
    },
  } as TransferRepository;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller() }),
    transfers,
    payoutProvider: createScriptedPayoutProvider("accepted"),
    callbackSecret: "test-secret",
  });
  try {
    const missing = await app.inject({
      method: "POST",
      url: "/transfers/TRF-8c91705442f5/payout-document",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { documentType: "NATIONAL_ID" },
    });
    assert.equal(missing.statusCode, 400);
    assert.deepEqual(missing.json(), { error: "invalid_request" });

    const opened = await app.inject({
      method: "POST",
      url: `/transfers/${transferId}/payout-document`,
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: {
        documentType: "NATIONAL_ID",
        issuingCountry: "KE",
        fileName: "id.png",
        contentType: "image/png",
        byteSize: 12,
        documentNumber: "AB12CD34",
        givenName: "John",
        familyName: "Kamau",
      },
    });
    assert.equal(opened.statusCode, 200);
    assert.equal(opened.json().uploadToken, "token-once");
    assert.equal("objectKey" in (opened.json() as object), false);
    assert.deepEqual(seen, [{
      transferKey: transferId,
      documentType: "NATIONAL_ID",
      issuingCountry: "KE",
      givenName: "John",
      familyName: "Kamau",
    }]);
  } finally {
    await app.close();
  }
});
