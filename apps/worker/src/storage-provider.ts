import { decryptSecret } from "@enerthya/core/crypto";
import { type S3Config, s3ConfigFromEnv } from "@enerthya/core/s3";
import { type Database, selectStorageProviderForOrganization } from "@enerthya/db";

/**
 * The bucket the worker should use for one organization: its oldest saved
 * storage provider, or the install's environment when none was saved.
 */
export async function resolveS3Config(
  db: Database,
  organizationId: string,
): Promise<S3Config | null> {
  const provider = await selectStorageProviderForOrganization(db, organizationId);
  if (!provider) return s3ConfigFromEnv();
  return {
    endpoint: provider.endpoint,
    bucket: provider.bucket,
    region: provider.region,
    accessKeyId: decryptSecret(provider.accessKeyEncrypted),
    secretAccessKey: decryptSecret(provider.secretKeyEncrypted),
  };
}
