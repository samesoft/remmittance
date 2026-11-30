import assert from "node:assert/strict";
import test from "node:test";
import { detectDocumentType } from "./file-type";
import { createPrivateMemoryStorage, finalBucket, quarantineBucket } from "./storage";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const pdf = Buffer.from("%PDF-1.7\n");

test("detectDocumentType accepts PDF, JPEG, and PNG signatures", () => {
  assert.equal(detectDocumentType(png), "image/png");
  assert.equal(detectDocumentType(jpeg), "image/jpeg");
  assert.equal(detectDocumentType(pdf), "application/pdf");
  assert.equal(detectDocumentType(Buffer.from("GIF89a")), null);
  assert.equal(detectDocumentType(Buffer.from("%PDF")), null);
});

test("direct reads of both private buckets are denied", async () => {
  const storage = createPrivateMemoryStorage();
  const key = "a".repeat(32);
  await storage.put(quarantineBucket, key, png, "image/png");
  await storage.put(finalBucket, key, png, "image/png");
  assert.deepEqual(storage.denyDirect(quarantineBucket, key), { allowed: false });
  assert.deepEqual(storage.denyDirect(finalBucket, key), { allowed: false });
  assert.equal("publicUrl" in storage, false);
});
