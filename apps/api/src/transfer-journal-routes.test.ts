import assert from "node:assert/strict";
import test from "node:test";
import type { Principal, TransferJournalReport } from "@remit/db";
import type { Authenticated } from "./authenticate";
import { buildApp } from "./server";

const operatorId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";

function caller(role: Principal["memberships"][number]["role"], membershipId = operatorId): Principal {
  return {
    appUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    authUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    platformRoles: [],
    memberships: [
      {
        id: membershipId,
        mainAgentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        subAgentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        businessName: "Idle LTM",
        branchName: "Karamel Mall",
        role,
      },
    ],
  };
}

const report: TransferJournalReport = {
  operatorName: "User One",
  businessName: "Idle LTM",
  branchName: "Karamel Mall",
  timezone: "America/Chicago",
  timezoneConfigured: true,
  dateLabel: "Sunday, 6 December 2026",
  period: { start: "2026-12-06T06:00:00.000Z", end: "2026-12-07T06:00:00.000Z" },
  currencyCode: "USD",
  currencyExponent: 2,
  entries: [],
  totals: { count: 0, debitMinor: "0", creditMinor: "0", currencyCode: "USD", balanced: true },
};

test("the journal is the signed-in operator's own posted entries", async () => {
  let seen: { appUserId: string; membershipId: string } | undefined;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller("OPERATOR") }),
    transferJournal: {
      async read(input) {
        seen = input;
        return { status: "ok", value: report };
      },
    },
  });
  try {
    const missing = await app.inject({ method: "GET", url: "/me/transfer-journal", headers: { authorization: "Bearer token" } });
    assert.equal(missing.statusCode, 400);

    const other = await app.inject({
      method: "GET",
      url: "/me/transfer-journal",
      headers: { authorization: "Bearer token", "x-membership-id": otherId },
    });
    assert.equal(other.statusCode, 403);

    const own = await app.inject({
      method: "GET",
      url: "/me/transfer-journal",
      headers: { authorization: "Bearer token", "x-membership-id": operatorId },
    });
    assert.equal(own.statusCode, 200);
    assert.equal(own.headers["cache-control"], "no-store");
    assert.deepEqual(own.json(), report);
    assert.deepEqual(seen, { appUserId: caller("OPERATOR").appUserId, membershipId: operatorId });
  } finally {
    await app.close();
  }
});

test("a branch administrator cannot read the operator journal", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller("BRANCH_ADMIN") }),
    transferJournal: {
      async read() {
        throw new Error("the journal must not be read");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/me/transfer-journal",
      headers: { authorization: "Bearer token", "x-membership-id": operatorId },
    });
    assert.equal(response.statusCode, 403);
    assert.deepEqual(response.json(), { error: "forbidden" });
  } finally {
    await app.close();
  }
});

test("a journal read that is not this operator is forbidden", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller("OPERATOR") }),
    transferJournal: {
      async read() {
        return { status: "forbidden" };
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/me/transfer-journal",
      headers: { authorization: "Bearer token", "x-membership-id": operatorId },
    });
    assert.equal(response.statusCode, 403);
  } finally {
    await app.close();
  }
});
