/**
 * The managed database engines the panel can provision. A version is validated
 * against its engine, so a form cannot pair Postgres 17 with the MySQL image.
 */
export type ManagedEngine = "postgres" | "mysql" | "mariadb" | "mongodb" | "redis";

export type EngineSpec = {
  label: string;
  versions: readonly string[];
  /** The scheme of the connection string handed to applications. */
  scheme: "postgres" | "mysql" | "mongodb" | "redis";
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
  mongodb: {
    label: "MongoDB",
    versions: ["8.0", "7.0"],
    scheme: "mongodb",
    port: 27017,
    username: "root",
    dataDir: "/data/db",
    admin: "mongosh",
    client: "mongosh",
    dump: "mongodump",
    image: (version) => `mongo:${version}`,
  },
  redis: {
    label: "Redis",
    versions: ["7.4", "7.2"],
    scheme: "redis",
    port: 6379,
    username: "default",
    dataDir: "/data",
    admin: "redis-cli",
    client: "redis-cli",
    dump: "redis-cli",
    image: (version) => `redis:${version}-alpine`,
  },
};

export function isManagedEngine(value: string): value is ManagedEngine {
  return (
    value === "postgres" ||
    value === "mysql" ||
    value === "mariadb" ||
    value === "mongodb" ||
    value === "redis"
  );
}

/** Whether the version belongs to the engine, or null when the pair is invalid. */
export function engineVersionRefusal(engine: string, version: string): string | null {
  if (!isManagedEngine(engine)) return "Choose Postgres, MySQL, MariaDB, MongoDB or Redis.";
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
  if (engine === "mongodb") {
    return [
      `MONGO_INITDB_ROOT_USERNAME=${credentials.username}`,
      `MONGO_INITDB_ROOT_PASSWORD=${credentials.password}`,
      `MONGO_INITDB_DATABASE=${credentials.database}`,
    ];
  }
  if (engine === "redis") return [];
  return [`MYSQL_ROOT_PASSWORD=${credentials.password}`, `MYSQL_DATABASE=${credentials.database}`];
}

/**
 * The server command when the image's default does not carry the password or
 * data settings. Redis needs `--requirepass` and append-only persistence.
 */
export function databaseCommand(engine: ManagedEngine, password: string): string[] | undefined {
  if (engine !== "redis") return undefined;
  return ["redis-server", "--requirepass", password, "--appendonly", "yes", "--dir", "/data"];
}
