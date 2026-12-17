import { and, asc, eq } from "drizzle-orm";
import type { Database } from "./client";
import { storageProviders } from "./schema";

export type StorageProviderSummary = {
  id: string;
  name: string;
  endpoint: string;
  region: string;
  bucket: string;
  createdAt: Date;
};

/** Never includes the encrypted keys; the panel never needs them back. */
export function selectStorageProviders(
  db: Database,
  organizationId: string,
): Promise<StorageProviderSummary[]> {
  return db
    .select({
      id: storageProviders.id,
      name: storageProviders.name,
      endpoint: storageProviders.endpoint,
      region: storageProviders.region,
      bucket: storageProviders.bucket,
      createdAt: storageProviders.createdAt,
    })
    .from(storageProviders)
    .where(eq(storageProviders.organizationId, organizationId))
    .orderBy(asc(storageProviders.createdAt), asc(storageProviders.id));
}

export async function insertStorageProvider(
  db: Database,
  values: {
    id: string;
    organizationId: string;
    name: string;
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyEncrypted: string;
    secretKeyEncrypted: string;
  },
): Promise<void> {
  await db.insert(storageProviders).values(values);
}

export async function deleteStorageProvider(
  db: Database,
  organizationId: string,
  id: string,
): Promise<boolean> {
  const rows = await db
    .delete(storageProviders)
    .where(and(eq(storageProviders.id, id), eq(storageProviders.organizationId, organizationId)))
    .returning({ id: storageProviders.id });
  return rows.length > 0;
}

export type StorageProviderWithSecrets = StorageProviderSummary & {
  accessKeyEncrypted: string;
  secretKeyEncrypted: string;
};

/** The active destination of an organization: the oldest saved provider. */
export async function selectStorageProviderForOrganization(
  db: Database,
  organizationId: string,
): Promise<StorageProviderWithSecrets | null> {
  const [row] = await db
    .select({
      id: storageProviders.id,
      name: storageProviders.name,
      endpoint: storageProviders.endpoint,
      region: storageProviders.region,
      bucket: storageProviders.bucket,
      createdAt: storageProviders.createdAt,
      accessKeyEncrypted: storageProviders.accessKeyEncrypted,
      secretKeyEncrypted: storageProviders.secretKeyEncrypted,
    })
    .from(storageProviders)
    .where(eq(storageProviders.organizationId, organizationId))
    .orderBy(asc(storageProviders.createdAt), asc(storageProviders.id))
    .limit(1);
  return row ?? null;
}
