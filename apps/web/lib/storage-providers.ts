import { randomUUID } from "node:crypto";
import { encryptSecret } from "@enerthya/core/crypto";
import {
  deleteStorageProvider,
  getDb,
  insertStorageProvider,
  type StorageProviderSummary,
  selectStorageProviders,
} from "@enerthya/db";
import type { StorageProviderInput } from "@/lib/validation/storage-provider";

export function listStorageProviders(organizationId: string): Promise<StorageProviderSummary[]> {
  return selectStorageProviders(getDb(), organizationId);
}

export async function addStorageProvider(
  organizationId: string,
  input: StorageProviderInput,
): Promise<void> {
  await insertStorageProvider(getDb(), {
    id: randomUUID(),
    organizationId,
    name: input.name,
    endpoint: input.endpoint,
    region: input.region,
    bucket: input.bucket,
    accessKeyEncrypted: encryptSecret(input.accessKeyId),
    secretKeyEncrypted: encryptSecret(input.secretAccessKey),
  });
}

export function removeStorageProvider(organizationId: string, id: string): Promise<boolean> {
  return deleteStorageProvider(getDb(), organizationId, id);
}
