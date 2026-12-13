import { IMAGES_KEPT, imagesToRemove } from "@enerthya/core/image-retention";
import type { RuntimeConnection } from "@enerthya/core/runtime";
import { getDb, selectDeployedImages } from "@enerthya/db";
import { logger } from "./log";

/**
 * Removes the images an application no longer needs from one host, and returns
 * how many. Never forced: Docker refuses to delete what a container still uses,
 * and that refusal is the last word. Best effort, because a deployment that
 * serves has not failed over an image that stayed.
 */
export async function removeImages(
  client: RuntimeConnection["client"],
  applicationId: string,
  { keep = IMAGES_KEPT }: { keep?: number } = {},
): Promise<number> {
  let removed = 0;
  try {
    const deployments = await selectDeployedImages(getDb(), applicationId);
    const images = (await client.listImages()).map((image) => ({
      // Docker says null, not an empty list, for an image without either.
      tags: image.RepoTags ?? [],
      labels: image.Labels ?? {},
    }));
    for (const tag of imagesToRemove(applicationId, deployments, images, keep)) {
      try {
        await client.getImage(tag).remove();
        removed += 1;
      } catch (error) {
        logger.info(
          { applicationId, tag, reason: error instanceof Error ? error.message : String(error) },
          "image kept",
        );
      }
    }
  } catch (error) {
    logger.warn(
      { applicationId, error: error instanceof Error ? error.message : String(error) },
      "could not look for old images",
    );
  }
  return removed;
}
