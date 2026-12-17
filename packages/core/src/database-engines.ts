/**
 * The managed database engines the panel can provision. A version is validated
 * against its engine, so a form cannot pair Postgres 17 with the MySQL image.
 */
export type ManagedEngine = "postgres" | "mysql" | "mariadb";

export type EngineSpec = {
  label: string;
  versions: readonly string[];
  /** The scheme of the connection string handed to applications. */
  scheme: "postgres" | "mysql";
  port: number;
  /** The role the panel creates and stores in the encrypted credentials. */
  username: string;
  /** The data directory inside the container, mounted from the volume. */
  dataDir: string;
  /** Binary names inside that engine's image. */
  admin: string;
  client: string;
  dump: string;
  /** The image reference for one version. */
  image: (version: string) => string;
};

export const DATABASE_ENGINES: Record<ManagedEngine, EngineSpec> = {
  postgres: {
    label: "Postgres",
    versions: ["17", "16"],
    scheme: "postgres",
    port: 5432,
    username: "postgres",
    dataDir: "/var/lib/postgresql/data",
    admin: "pg_isready",
    client: "psql",
    dump: "pg_dump",
    image: (version) => `postgres:${version}-alpine`,
  },
  mysql: {
    label: "MySQL",
    versions: ["8.4"],
    scheme: "mysql",
    port: 3306,
    username: "root",
    dataDir: "/var/lib/mysql",
    admin: "mysqladmin",
    client: "mysql",
    dump: "mysqldump",
    image: (version) => `mysql:${version}`,
  },
  mariadb: {
    label: "MariaDB",
    versions: ["11"],
    scheme: "mysql",
    port: 3306,
    username: "root",
    dataDir: "/var/lib/mysql",
    admin: "mariadb-admin",
    client: "mariadb",
    dump: "mariadb-dump",
    image: (version) => `mariadb:${version}`,
  },
};

export function isManagedEngine(value: string): value is ManagedEngine {
  return value === "postgres" || value === "mysql" || value === "mariadb";
}

/** Whether the version belongs to the engine, or null when the pair is invalid. */
export function engineVersionRefusal(engine: string, version: string): string | null {
  if (!isManagedEngine(engine)) return "Choose Postgres, MySQL or MariaDB.";
  const spec = DATABASE_ENGINES[engine];
  if (!spec.versions.includes(version)) {
    return `${spec.label} versions are ${spec.versions.join(", ")}.`;
  }
  return null;
}

export function databaseImage(engine: ManagedEngine, version: string): string {
  return DATABASE_ENGINES[engine].image(version);
}

/** Environment variables that initialise a fresh container of this engine. */
export function databaseEnv(
  engine: ManagedEngine,
  credentials: { username: string; password: string; database: string },
): string[] {
  if (engine === "postgres") {
    return [
      `POSTGRES_USER=${credentials.username}`,
      `POSTGRES_PASSWORD=${credentials.password}`,
      `POSTGRES_DB=${credentials.database}`,
    ];
  }
  if (engine === "mariadb") {
    return [
      `MARIADB_ROOT_PASSWORD=${credentials.password}`,
      `MARIADB_DATABASE=${credentials.database}`,
    ];
  }
  return [`MYSQL_ROOT_PASSWORD=${credentials.password}`, `MYSQL_DATABASE=${credentials.database}`];
}
