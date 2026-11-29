import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./client";
import { applications, deployments, environments, projects } from "./schema";

export const EXAMPLE_IMAGE = "nginx:1.28-alpine";

type ExampleDeployment = Pick<
  typeof deployments.$inferSelect,
  "id" | "status" | "error" | "createdAt"
>;
type ExampleContainer = Pick<typeof deployments.$inferSelect, "containerId" | "hostPort">;

function exampleApplicationId(organizationId: string): string {
  return `example-app-${organizationId}`;
}

/** Only the sample's latest attempt, without loading the organization's build logs. */
export async function selectExampleDeployment(
  db: Pick<Database, "select">,
  organizationId: string,
): Promise<ExampleDeployment | null> {
  const [row] = await db
    .select({
      id: deployments.id,
      status: deployments.status,
      error: deployments.error,
      createdAt: deployments.createdAt,
    })
    .from(deployments)
    .where(eq(deployments.applicationId, exampleApplicationId(organizationId)))
    .orderBy(desc(deployments.createdAt), desc(deployments.id))
    .limit(1);
  return row ?? null;
}

/**
 * Serializes attempts for this sample and commits the resource records together.
 * A retry names the attempt it saw, so stale clicks cannot supersede a newer one.
 */
export function reserveExampleDeployment(
  db: Database,
  organizationId: string,
  previousId: string | null,
) {
  return db.transaction(async (tx) => {
    const applicationId = exampleApplicationId(organizationId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${applicationId}))`);

    const previous = await selectExampleDeployment(tx, organizationId);
    if (
      previous &&
      (previous.id !== previousId ||
        !["failed", "cancelled", "rolled_back"].includes(previous.status))
    )
      return previous;

    const projectId = `example-project-${organizationId}`;
    const environmentId = `example-production-${organizationId}`;
    const name = "Example app";
    const [project] = await tx
      .insert(projects)
      .values({ id: projectId, organizationId, name, slug: "example-app" })
      .onConflictDoNothing()
      .returning({ id: projects.id });
    if (!project) {
      // A regular project can already use the slug. Never repurpose it.
      await tx
        .insert(projects)
        .values({ id: projectId, organizationId, name, slug: `example-app-${randomUUID()}` })
        .onConflictDoNothing({ target: projects.id });
    }

    await tx
      .insert(environments)
      .values([
        {
          id: environmentId,
          projectId,
          name: "Production",
          slug: "production",
          kind: "production",
        },
        {
          id: `example-staging-${organizationId}`,
          projectId,
          name: "Staging",
          slug: "staging",
          kind: "staging",
        },
      ])
      .onConflictDoNothing({ target: environments.id });
    await tx
      .insert(applications)
      .values({
        id: applicationId,
        environmentId,
        name,
        slug: "example-app",
        kind: "web",
        sourceType: "image",
        dockerImage: EXAMPLE_IMAGE,
        port: 80,
        healthcheckPath: "/",
        autoDeploy: false,
      })
      .onConflictDoNothing({ target: applications.id });

    const [attempt] = await tx
      .insert(deployments)
      .values({ id: randomUUID(), applicationId })
      .returning({
        id: deployments.id,
        status: deployments.status,
        error: deployments.error,
        createdAt: deployments.createdAt,
      });
    if (!attempt) throw new Error("The example deployment could not be stored.");
    return attempt;
  });
}

/** Resolve the preview on the worker, using the port of this organization's sample only. */
export async function selectRunningExample(
  db: Database,
  organizationId: string,
  deploymentId: string,
): Promise<ExampleContainer | null> {
  const [row] = await db
    .select({ containerId: deployments.containerId, hostPort: deployments.hostPort })
    .from(deployments)
    .innerJoin(applications, eq(deployments.applicationId, applications.id))
    .where(
      and(
        eq(deployments.id, deploymentId),
        eq(applications.id, exampleApplicationId(organizationId)),
        eq(deployments.imageTag, EXAMPLE_IMAGE),
        eq(deployments.status, "running"),
      ),
    )
    .limit(1);
  return row ?? null;
}
