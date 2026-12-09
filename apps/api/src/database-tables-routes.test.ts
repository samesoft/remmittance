import assert from "node:assert/strict";
import test from "node:test";
import type { DatabaseTableRows, DatabaseTableSummary, Principal } from "@remit/db";
import type { Authenticated } from "./authenticate";
import { buildApp } from "./server";

function caller(platformRoles: Principal["platformRoles"]): Principal {
  return {
    appUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    authUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    platformRoles,
    memberships: [],
  };
}

const tables: DatabaseTableSummary[] = [
  { name: "countries", rowCount: 2, lastEntry: "2026-03-04T02:49:09Z", kind: "reference" },
  { name: "cities", rowCount: 0, lastEntry: null, kind: "reference" },
  { name: "journal_entries", rowCount: 4, lastEntry: "2026-12-01T08:15:00Z", kind: "transaction" },
];

const countryRows: DatabaseTableRows = {
  name: "countries",
  rowCount: 2,
  columns: [
    { name: "code", dataType: "char", primaryKey: true },
    { name: "name", dataType: "varchar", primaryKey: false },
  ],
  rows: [
    { code: "KE", name: "Kenya" },
    { code: "US", name: "United States" },
  ],
  hiddenColumns: [],
  limit: 20,
};

test("a platform administrator lists application tables", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        return { status: "ok", value: tables };
      },
      async rows() {
        throw new Error("rows were not requested");
      },
      async truncate() {
        throw new Error("truncate was not requested");
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/database/tables",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), { tables });
  } finally {
    await app.close();
  }
});

test("another role cannot list or empty a table", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_FINANCE"]) }),
    databaseTables: {
      async list() {
        throw new Error("the catalog must not be read");
      },
      async rows() {
        throw new Error("rows must not be read");
      },
      async truncate() {
        throw new Error("the table must not be emptied");
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const listed = await app.inject({
      method: "GET",
      url: "/platform/database/tables",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(listed.statusCode, 403);
    const emptied = await app.inject({
      method: "POST",
      url: "/platform/database/tables/countries/truncate",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirmName: "countries" },
    });
    assert.equal(emptied.statusCode, 403);
  } finally {
    await app.close();
  }
});

test("a selected table returns its rows", async () => {
  let seen = "";
  let limit = 0;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        throw new Error("the catalog was not requested");
      },
      async rows(_actor, name, requestedLimit) {
        seen = name;
        limit = requestedLimit;
        return { status: "ok", value: countryRows };
      },
      async truncate() {
        throw new Error("truncate was not requested");
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/database/tables/countries?limit=20",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 200);
    assert.equal(seen, "countries");
    assert.equal(limit, 20);
    assert.deepEqual(response.json(), countryRows);
  } finally {
    await app.close();
  }
});

test("emptying a table requires the typed table name", async () => {
  let emptied = "";
  let cascade = false;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        return { status: "ok", value: tables };
      },
      async rows() {
        throw new Error("rows were not requested");
      },
      async truncate(_actor, name, requestedCascade) {
        emptied = name;
        cascade = requestedCascade;
        return { status: "ok", value: { name, rowCount: 0, cascade: requestedCascade } };
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const rejected = await app.inject({
      method: "POST",
      url: "/platform/database/tables/countries/truncate",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirmName: "cities" },
    });
    assert.equal(rejected.statusCode, 400);
    assert.equal(emptied, "");
    const accepted = await app.inject({
      method: "POST",
      url: "/platform/database/tables/countries/truncate",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirmName: "countries" },
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(emptied, "countries");
    assert.equal(cascade, false);
    assert.deepEqual(accepted.json(), { name: "countries", rowCount: 0, cascade: false });
  } finally {
    await app.close();
  }
});

test("clear with cascade is passed through", async () => {
  let cascade = false;
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        return { status: "ok", value: tables };
      },
      async rows() {
        throw new Error("rows were not requested");
      },
      async truncate(_actor, _name, requestedCascade) {
        cascade = requestedCascade;
        return { status: "ok", value: { name: "countries", rowCount: 0, cascade: true } };
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "POST",
      url: "/platform/database/tables/countries/truncate",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirmName: "countries", cascade: true },
    });
    assert.equal(response.statusCode, 200);
    assert.equal(cascade, true);
  } finally {
    await app.close();
  }
});

test("a table name outside the application schema is rejected", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        return { status: "ok", value: tables };
      },
      async rows() {
        throw new Error("rows must not be read");
      },
      async truncate() {
        throw new Error("the table must not be emptied");
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "POST",
      url: "/platform/database/tables/BadName/truncate",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirmName: "BadName" },
    });
    assert.equal(response.statusCode, 400);
  } finally {
    await app.close();
  }
});

test("a table that is still referenced is left unchanged", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        return { status: "ok", value: tables };
      },
      async rows() {
        throw new Error("rows were not requested");
      },
      async truncate() {
        return { status: "in_use" };
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "POST",
      url: "/platform/database/tables/countries/truncate",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirmName: "countries" },
    });
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error, "in_use");
  } finally {
    await app.close();
  }
});

test("a platform administrator can reset transaction tables", async () => {
  let actor = "";
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        throw new Error("the catalog was not requested");
      },
      async rows() {
        throw new Error("rows were not requested");
      },
      async truncate() {
        throw new Error("one table must not be emptied");
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions(appUserId) {
        actor = appUserId;
        return { status: "ok", value: { tables: ["journal_entries", "journal_lines", "remittances"] } };
      },
    },
  });
  try {
    const rejected = await app.inject({
      method: "POST",
      url: "/platform/database/transaction-tables/reset",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirm: "journal_entries" },
    });
    assert.equal(rejected.statusCode, 400);
    assert.equal(actor, "");
    const accepted = await app.inject({
      method: "POST",
      url: "/platform/database/transaction-tables/reset",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirm: "RESET TRANSACTIONS" },
    });
    assert.equal(accepted.statusCode, 200);
    assert.equal(accepted.headers["cache-control"], "no-store");
    assert.equal(actor, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    assert.deepEqual(accepted.json(), { tables: ["journal_entries", "journal_lines", "remittances"] });
  } finally {
    await app.close();
  }
});

test("another role cannot reset transaction tables", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_FINANCE"]) }),
    databaseTables: {
      async list() {
        throw new Error("the catalog must not be read");
      },
      async rows() {
        throw new Error("rows must not be read");
      },
      async truncate() {
        throw new Error("the table must not be emptied");
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "POST",
      url: "/platform/database/transaction-tables/reset",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirm: "RESET TRANSACTIONS" },
    });
    assert.equal(response.statusCode, 403);
  } finally {
    await app.close();
  }
});

test("a reference table that still points at a transaction stops the reset", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        return { status: "ok", value: tables };
      },
      async rows() {
        throw new Error("rows were not requested");
      },
      async truncate() {
        throw new Error("one table must not be emptied");
      },
      async script() {
        throw new Error("the create script was not requested");
      },
      async resetTransactions() {
        return { status: "blocked", table: "customer_intake_sessions" };
      },
    },
  });
  try {
    const response = await app.inject({
      method: "POST",
      url: "/platform/database/transaction-tables/reset",
      headers: { authorization: "Bearer token", "content-type": "application/json" },
      payload: { confirm: "RESET TRANSACTIONS" },
    });
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error, "blocked");
    assert.match(response.json().message, /customer_intake_sessions/);
  } finally {
    await app.close();
  }
});

const countryScript = {
  name: "countries",
  script: "CREATE TABLE app.countries (\n    code character(3) NOT NULL,\n    CONSTRAINT countries_pkey PRIMARY KEY (code)\n);",
};

test("a platform administrator can read a create table script", async () => {
  let seen = "";
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_ADMIN"]) }),
    databaseTables: {
      async list() {
        throw new Error("the catalog was not requested");
      },
      async rows() {
        throw new Error("rows were not requested");
      },
      async truncate() {
        throw new Error("truncate was not requested");
      },
      async script(_actor, name) {
        seen = name;
        return { status: "ok", value: countryScript };
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/database/tables/countries/script",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(seen, "countries");
    assert.deepEqual(response.json(), countryScript);
    const rejected = await app.inject({
      method: "GET",
      url: "/platform/database/tables/BadName/script",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(rejected.statusCode, 400);
    assert.equal(seen, "countries");
  } finally {
    await app.close();
  }
});

test("another role cannot read a create table script", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
    authenticate: async (): Promise<Authenticated> => ({ status: "active", principal: caller(["PLATFORM_FINANCE"]) }),
    databaseTables: {
      async list() {
        throw new Error("the catalog must not be read");
      },
      async rows() {
        throw new Error("rows must not be read");
      },
      async truncate() {
        throw new Error("the table must not be emptied");
      },
      async script() {
        throw new Error("the create script must not be read");
      },
      async resetTransactions() {
        throw new Error("transaction tables were not reset");
      },
    },
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/platform/database/tables/countries/script",
      headers: { authorization: "Bearer token" },
    });
    assert.equal(response.statusCode, 403);
  } finally {
    await app.close();
  }
});
