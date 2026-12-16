/** Versions of an application whose images stay: the one serving and what a rollback can reach. */
export const IMAGES_KEPT = 3;

/** How long the image of an application that no longer exists waits before the sweep takes it. */
export const ORPHAN_IMAGE_GRACE_MS = 24 * 60 * 60_000;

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

export type HostImage = StoredImage & {
  /** The image's own id, the only reference a dangling image has. */
  id: string;
  /** Docker's creation time in Unix seconds; NaN when the host did not say. */
  created: number;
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

/**
 * The worker's images of an application that no longer exists: what a delete
 * path could not reach, on the server it ran on or on one that was not
 * answering. `existingApplications` is every application the database still
 * knows. An image without the label, a tag somebody added, and a dangling
 * layer nobody labelled are never named: only the worker's own tags and the
 * id of a labelled image left with no tag at all can go. Images created inside
 * the grace window wait, so a build in flight is not taken, and an image whose
 * creation time the host did not give is not guessed at.
 */
export function imagesToPrune(
  existingApplications: ReadonlySet<string>,
  images: HostImage[],
  now: number,
  graceMs: number = ORPHAN_IMAGE_GRACE_MS,
): string[] {
  return images.flatMap(({ id, tags, labels, created }) => {
    const applicationId = labels[APPLICATION_LABEL];
    if (!applicationId || existingApplications.has(applicationId)) return [];
    const at = created * 1000;
    if (!Number.isFinite(at) || now - at < graceMs) return [];
    const own = tags.filter((tag) => tag.startsWith(PREFIX));
    if (own.length > 0) return own;
    return tags.length === 0 && id ? [id] : [];
  });
}
