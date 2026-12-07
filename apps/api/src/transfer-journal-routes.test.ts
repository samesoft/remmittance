import assert from "node:assert/strict";
import test from "node:test";
import type { Principal, TransferJournalReport } from "@remit/db";
import type { Authenticated } from "./authenticate";
import { buildApp } from "./server";

function caller(platformRoles: Principal["platformRoles"]): Principal {
  return {
    appUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    authUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    platformRoles,
    memberships: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        mainAgentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        subAgentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        businessName: "Idle LTM",
        branchName: "Karamel Mall",
        role: "OPERATOR",
      },
    ],
  };
}

const report: TransferJournalReport = {
  operatorName: "Platform Finance",
  businessName: "Same Soft",
  branchName: "",
  timezone: "America/Chicago",
  timezoneConfigured: true,
  dateLabel: "Sunday, 6 December 2026",
  from: "2026-12-06",
  to: "2026-12-06",
  period: { start: "2026-12-06T06:00:00.000Z", end: "2026-12-07T06:00:00.000Z" },
  currencyCode: "USD",
  currencyExponent: 2,
  entries: [],
  totals: { count: 0, debitMinor: "0", creditMinor: "0", currencyCode: "USD", balanced: true },
};

test("a platform user with journal access reads the posted entries", async () => {
  let seen: { appUserId: string } | undefined;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_FINANCE"]) }),
    transferJournal: {
      async read(input) {
        seen = input;
        return { status: "ok", value: report };
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/journal",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), report);
    assert.deepEqual(seen, { appUserId: caller(["PLATFORM_FINANCE"]).appUserId });
  } finally {
    await app.close();
  }
});

test("a from date after the to date is rejected", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_FINANCE"]) }),
    transferJournal: {
      async read() {
        throw new Error("the journal must not be read");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/journal?from=2026-12-08&to=2026-12-07",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: "invalid_request" });
  } finally {
    await app.close();
  }
});

test("a chosen range is passed to the journal", async () => {
  let seen: { appUserId: string; from?: string; to?: string } | undefined;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_FINANCE"]) }),
    transferJournal: {
      async read(input) {
        seen = input;
        return { status: "ok", value: report };
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/journal?from=2026-12-01&to=2026-12-07",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(seen, {
      appUserId: caller(["PLATFORM_FINANCE"]).appUserId,
      from: "2026-12-01",
      to: "2026-12-07",
    });
  } finally {
    await app.close();
  }
});

test("an operator cannot read the journal", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller([]) }),
    transferJournal: {
      async read() {
        throw new Error("the journal must not be read");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/journal",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 403);
    assert.deepEqual(response.json(), { error: "forbidden" });
  } finally {
    await app.close();
  }
});

test("a platform user without the journal menu is forbidden", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    transferJournal: {
      async read() {
        return { status: "forbidden" };
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/journal",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 403);
  } finally {
    await app.close();
  }
});
