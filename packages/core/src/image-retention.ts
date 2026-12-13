/** Versions of an application whose images stay: the one serving and what a rollback can reach. */
export const IMAGES_KEPT = 3;

/** On every image the worker builds, so it is found again by who it belongs to. */
export const APPLICATION_LABEL = "enerthya.application";

export type DeployedImage = {
  deploymentId: string;
  status: string;
  imageTag: string | null;
  finishedAt: Date | null;
};

export type StoredImage = {
  tags: string[];
  labels: Record<string, string>;
};

const IN_FLIGHT = new Set(["queued", "building", "deploying", "healthcheck"]);

/** The worker's own tags: `enerthya/<slug>:<deployment>`, and `-<service>` in a stack. */
const PREFIX = "enerthya/";
const ID_LENGTH = 12;

/**
 * The version an image is: the deployment that built it, which every image of a
 * stack shares. An image somebody named is its own version.
 */
function versionOf(reference: string): string {
  if (!reference.startsWith(PREFIX)) return reference;
  return (reference.split(":")[1] ?? "").slice(0, ID_LENGTH);
}

/**
 * Which tags of a host's images can go, for one application. An image is the
 * application's when it carries its label or, from before there was one, when
 * one of its deployments is in the tag. Nothing the worker did not build is ever
 * in the answer, whatever an application runs. `keep` is how many versions stay;
 * with none everything goes, which is what removing the application means.
 */
export function imagesToRemove(
  applicationId: string,
  deployments: DeployedImage[],
  images: StoredImage[],
  keep: number = IMAGES_KEPT,
): string[] {
  const own = new Set(deployments.map(({ deploymentId }) => deploymentId.slice(0, ID_LENGTH)));

  const kept = new Set<string>();
  if (keep > 0) {
    const ran = deployments
      .filter(({ status, imageTag }) => status === "running" && imageTag)
      .sort((a, b) => (b.finishedAt?.getTime() ?? 0) - (a.finishedAt?.getTime() ?? 0));
    for (const { imageTag } of ran) {
      if (kept.size === keep) break;
      kept.add(versionOf(imageTag as string));
    }
    // A stack that was rolled back runs the old image of its entry beside new
    // ones of its other services, and those carry the rollback's own id.
    const serving = ran[0]?.deploymentId.slice(0, ID_LENGTH);
    if (serving) kept.add(serving);
    // One in flight may have built its image already, and a queued rollback
    // names the one it will run.
    for (const { deploymentId, status, imageTag } of deployments) {
      if (!IN_FLIGHT.has(status)) continue;
      kept.add(deploymentId.slice(0, ID_LENGTH));
      if (imageTag) kept.add(versionOf(imageTag));
    }
  }

  return images.flatMap(({ tags, labels }) =>
    tags.filter((tag) => {
      // Holds for a labelled image too: a tag somebody added by hand is theirs.
      if (!tag.startsWith(PREFIX)) return false;
      const version = versionOf(tag);
      return (
        (own.has(version) || labels[APPLICATION_LABEL] === applicationId) && !kept.has(version)
      );
    }),
  );
}
