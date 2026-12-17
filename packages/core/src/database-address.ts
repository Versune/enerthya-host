import { DATABASE_ENGINES, type ManagedEngine } from "./database-engines";

/** The container of a managed database, and its host name on the environment's network. */
export function databaseContainerName(id: string): string {
  return `enerthya-db-${id.slice(0, 8)}`;
}

export type DatabaseCredentials = { username: string; password: string; database: string };

/**
 * The two ways to reach a managed database. An application runs in its own
 * container, where 127.0.0.1 is the container itself, so it needs the name and
 * the server's own port. A tool on the host needs the published one, which
 * moves when the container restarts.
 */
export function databaseUrls(
  id: string,
  credentials: DatabaseCredentials,
  hostPort: number,
  engine: ManagedEngine = "postgres",
): { fromApplications: string; fromHost: string } {
  const spec = DATABASE_ENGINES[engine];
  const login = `${encodeURIComponent(credentials.username)}:${encodeURIComponent(credentials.password)}`;
  return {
    fromApplications: `${spec.scheme}://${login}@${databaseContainerName(id)}:${spec.port}/${credentials.database}`,
    fromHost: `${spec.scheme}://${login}@127.0.0.1:${hostPort}/${credentials.database}`,
  };
}
