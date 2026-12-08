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
  { name: "countries", rowCount: 2, lastEntry: "2026-03-04T02:49:09Z" },
  { name: "cities", rowCount: 0, lastEntry: null },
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
