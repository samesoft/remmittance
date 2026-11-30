import assert from "node:assert/strict";
import test from "node:test";

const localAnonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const localServiceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const specimen = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x73, 0x65]);
const buckets = ["customer-documents-quarantine", "customer-documents-final"] as const;

test("anonymous and public storage requests cannot read a private specimen", async () => {
  const url = process.env.SUPABASE_URL;
  if (!url || url.startsWith("replace-with")) {
    throw new Error("SUPABASE_URL is required; the storage permission test must not skip");
  }
  const parsed = new URL(url);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error("storage permission tests refuse a non-local Supabase URL");
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey || serviceKey.startsWith("replace-with")) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for the local specimen upload");
  }
  if (serviceKey !== localServiceKey) {
    throw new Error("the storage permission test accepts only the local Supabase demo service key");
  }

  for (const bucket of buckets) {
    const key = bucket.endsWith("final") ? "a1b2c3d4e5f60718293a4b5c6d7e8f01" : "a1b2c3d4e5f60718293a4b5c6d7e8f02";
    const uploaded = await fetch(`${url}/storage/v1/object/${bucket}/${key}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${localServiceKey}`,
        apikey: localServiceKey,
        "content-type": "image/png",
        "cache-control": "no-store",
        "x-upsert": "true",
      },
      body: new Uint8Array(specimen),
    });
    assert.equal(uploaded.ok, true, `${bucket} specimen upload failed: ${uploaded.status}`);

    const anonymous = await fetch(`${url}/storage/v1/object/${bucket}/${key}`);
    const anonBody = Buffer.from(await anonymous.arrayBuffer());
    assert.equal(anonymous.ok, false, `${bucket} accepted an anonymous read`);
    assert.equal(anonBody.equals(specimen), false);

    const publicUrl = await fetch(`${url}/storage/v1/object/public/${bucket}/${key}`);
    const publicBody = Buffer.from(await publicUrl.arrayBuffer());
    assert.equal(publicUrl.ok, false, `${bucket} accepted a public URL`);
    assert.equal(publicBody.equals(specimen), false);

    const anonKey = await fetch(`${url}/storage/v1/object/${bucket}/${key}`, {
      headers: { authorization: `Bearer ${localAnonKey}`, apikey: localAnonKey },
    });
    const anonKeyBody = Buffer.from(await anonKey.arrayBuffer());
    assert.equal(anonKey.ok, false, `${bucket} accepted the anon key`);
    assert.equal(anonKeyBody.equals(specimen), false);

    const removed = await fetch(`${url}/storage/v1/object/${bucket}/${key}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${localServiceKey}`, apikey: localServiceKey },
    });
    assert.equal(removed.ok, true, `${bucket} specimen cleanup failed: ${removed.status}`);
  }
});
