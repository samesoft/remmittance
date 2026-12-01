export const quarantineBucket = "customer-documents-quarantine";
export const finalBucket = "customer-documents-final";

export type ObjectStorage = {
  put: (bucket: string, key: string, bytes: Buffer, contentType: string) => Promise<void>;
  read: (bucket: string, key: string) => Promise<Buffer | null>;
  delete: (bucket: string, key: string) => Promise<void>;
  denyDirect: (bucket: string, key: string) => { allowed: false };
};

type StoredObject = {
  bytes: Buffer;
  contentType: string;
};

export function createPrivateMemoryStorage(): ObjectStorage {
  const objects = new Map<string, StoredObject>();
  const id = (bucket: string, key: string) => `${bucket}/${key}`;
  return {
    async put(bucket, key, bytes, contentType) {
      objects.set(id(bucket, key), { bytes: Buffer.from(bytes), contentType });
    },
    async read(bucket, key) {
      const stored = objects.get(id(bucket, key));
      return stored ? Buffer.from(stored.bytes) : null;
    },
    async delete(bucket, key) {
      objects.delete(id(bucket, key));
    },
    denyDirect() {
      return { allowed: false };
    },
  };
}

export function createSupabaseStorage(url: string, serviceRoleKey: string): ObjectStorage {
  const endpoint = url.replace(/\/$/, "");

  async function request(
    method: string,
    bucket: string,
    key: string,
    body?: Buffer,
    contentType?: string,
  ): Promise<Response> {
    return fetch(`${endpoint}/storage/v1/object/${bucket}/${key}`, {
      method,
      headers: {
        authorization: `Bearer ${serviceRoleKey}`,
        apikey: serviceRoleKey,
        ...(contentType ? { "content-type": contentType } : {}),
        "x-upsert": "true",
      },
      body: body ? new Uint8Array(body) : undefined,
    });
  }

  return {
    async put(bucket, key, bytes, contentType) {
      const response = await request("POST", bucket, key, bytes, contentType);
      if (!response.ok) {
        throw new Error("storage_unavailable");
      }
    },
    async read(bucket, key) {
      const response = await request("GET", bucket, key);
      if (!response.ok) {
        return null;
      }
      return Buffer.from(await response.arrayBuffer());
    },
    async delete(bucket, key) {
      await request("DELETE", bucket, key);
    },
    denyDirect() {
      return { allowed: false };
    },
  };
}

export function storageFromEnv(input: {
  nodeEnv: string | undefined;
  supabaseUrl: string | undefined;
  serviceRoleKey: string | undefined;
}): ObjectStorage {
  const key = input.serviceRoleKey ?? "";
  const url = input.supabaseUrl ?? "";
  const configured = url.length > 0 && key.length > 0 && !key.startsWith("replace-with");
  if (input.nodeEnv === "production" || configured) {
    return createSupabaseStorage(url, key);
  }
  return createPrivateMemoryStorage();
}
