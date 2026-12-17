import { describe, expect, it } from "vitest";
import { databaseUrls } from "../src/database-address";
import {
  DATABASE_ENGINES,
  databaseEnv,
  databaseImage,
  engineVersionRefusal,
  isManagedEngine,
} from "../src/database-engines";

describe("managed database engines", () => {
  it("builds the image and credentials environment per engine", () => {
    expect(databaseImage("postgres", "17")).toBe("postgres:17-alpine");
    expect(databaseImage("mysql", "8.4")).toBe("mysql:8.4");
    expect(databaseImage("mariadb", "11")).toBe("mariadb:11");
    expect(databaseEnv("mysql", { username: "root", password: "pw", database: "shop" })).toEqual([
      "MYSQL_ROOT_PASSWORD=pw",
      "MYSQL_DATABASE=shop",
    ]);
    expect(databaseEnv("mariadb", { username: "root", password: "pw", database: "shop" })).toEqual([
      "MARIADB_ROOT_PASSWORD=pw",
      "MARIADB_DATABASE=shop",
    ]);
    expect(DATABASE_ENGINES.postgres.port).toBe(5432);
    expect(DATABASE_ENGINES.mysql.port).toBe(3306);
  });

  it("refuses a version that does not belong to the engine", () => {
    expect(engineVersionRefusal("postgres", "17")).toBeNull();
    expect(engineVersionRefusal("mysql", "8.4")).toBeNull();
    expect(engineVersionRefusal("mysql", "17")).toMatch(/MySQL versions/);
    expect(engineVersionRefusal("sqlite", "3")).toMatch(/Choose Postgres/);
    expect(isManagedEngine("mariadb")).toBe(true);
    expect(isManagedEngine("redis")).toBe(false);
  });

  it("gives MySQL and MariaDB a mysql:// URL on port 3306", () => {
    const urls = databaseUrls(
      "dd43d3df-3a2f-42a2-9e8f-e93ecdeec37a",
      { username: "root", password: "p@ss/word", database: "shop" },
      32768,
      "mysql",
    );
    expect(urls.fromApplications).toBe("mysql://root:p%40ss%2Fword@enerthya-db-dd43d3df:3306/shop");
    expect(urls.fromHost).toBe("mysql://root:p%40ss%2Fword@127.0.0.1:32768/shop");
  });
});
