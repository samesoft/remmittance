import assert from "node:assert/strict";
import test from "node:test";
import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
} from "@remit/contracts";
import { buildApp } from "./server";

const secret = "super-secret-password";
const leakedUrl = `postgresql://postgres:${secret}@127.0.0.1:54322/postgres`;

test("development accepts a private Wi-Fi page and rejects a public origin", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
  });

  try {
    const phone = await app.inject({
      method: "OPTIONS",
      url: "/intake-links/exchange",
      headers: { origin: "http://192.168.100.103:3000" },
    });
    assert.equal(phone.statusCode, 204);
    assert.equal(phone.headers["access-control-allow-origin"], "http://192.168.100.103:3000");

    const stranger = await app.inject({
      method: "OPTIONS",
      url: "/intake-links/exchange",
      headers: { origin: "https://example.com" },
    });
    assert.equal(stranger.statusCode, 403);
    assert.equal(stranger.headers["access-control-allow-origin"], undefined);
  } finally {
    await app.close();
  }
});

test("GET /health/live does not call the database", async () => {
  const app = buildApp({
    checkDatabase: async () => {
      throw new Error(leakedUrl);
    },
  });

  try {
    const response = await app.inject({ method: "GET", url: "/health/live" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(healthLiveResponseSchema.parse(response.json()), {
      status: "live",
    });
    assert.equal(response.body.includes(secret), false);
  } finally {
    await app.close();
  }
});

test("GET /health/ready returns 200 when the database check succeeds", async () => {
  const app = buildApp({
    checkDatabase: async () => true,
  });

  try {
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(healthReadyResponseSchema.parse(response.json()), {
      status: "ready",
    });
  } finally {
    await app.close();
  }
});

test("GET /health/ready returns 503 without credentials when the check fails", async () => {
  const app = buildApp({
    checkDatabase: async () => false,
  });

  try {
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { status: "unavailable" });
  } finally {
    await app.close();
  }
});

test("GET /health/ready hides a thrown connection string", async () => {
  const app = buildApp({
    checkDatabase: async () => {
      throw new Error(`connect failed ${leakedUrl}`);
    },
  });

  try {
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { status: "unavailable" });
    assert.equal(response.body.includes(secret), false);
    assert.equal(response.body.includes("postgresql://"), false);
  } finally {
    await app.close();
  }
});
