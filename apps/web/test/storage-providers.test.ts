import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn();
const remove = vi.fn();
const list = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  insertStorageProvider: (...args: unknown[]) => insert(...args),
  deleteStorageProvider: (...args: unknown[]) => remove(...args),
  selectStorageProviders: (...args: unknown[]) => list(...args),
}));
vi.mock("@enerthya/core/crypto", () => ({
  encryptSecret: (value: string) => `enc:${value}`,
}));

const { addStorageProvider, listStorageProviders, removeStorageProvider } = await import(
  "@/lib/storage-providers"
);
const { storageProviderSchema } = await import("@/lib/validation/storage-provider");

const input = {
  name: "Backups R2",
  endpoint: "https://account.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "enerthya-backups",
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "super-secret-key",
};

describe("storage providers", () => {
  beforeEach(() => {
    insert.mockReset().mockResolvedValue(undefined);
    remove.mockReset().mockResolvedValue(true);
    list.mockReset().mockResolvedValue([]);
  });

  it("stores both keys encrypted and never calls the API with plaintext", async () => {
    await addStorageProvider("org_1", input);
    const row = insert.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(row).toMatchObject({
      organizationId: "org_1",
      name: "Backups R2",
      endpoint: input.endpoint,
      bucket: "enerthya-backups",
      accessKeyEncrypted: "enc:AKIAEXAMPLE",
      secretKeyEncrypted: "enc:super-secret-key",
    });
    expect(row.accessKeyId).toBeUndefined();
    expect(row.secretAccessKey).toBeUndefined();
  });

  it("lists summaries and removes within the organization", async () => {
    await expect(listStorageProviders("org_1")).resolves.toEqual([]);
    await removeStorageProvider("org_1", "sp_1");
    expect(remove).toHaveBeenCalledWith({}, "org_1", "sp_1");
  });

  it("refuses a malformed bucket or endpoint", () => {
    expect(storageProviderSchema.safeParse({ ...input, bucket: "Bad_Bucket" }).success).toBe(false);
    expect(
      storageProviderSchema.safeParse({ ...input, endpoint: "ftp://example.com" }).success,
    ).toBe(false);
    expect(storageProviderSchema.safeParse({ ...input, secretAccessKey: "short" }).success).toBe(
      false,
    );
  });
});
