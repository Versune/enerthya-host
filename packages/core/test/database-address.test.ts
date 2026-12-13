import { describe, expect, it } from "vitest";
import { databaseUrls } from "../src/database-address";

describe("databaseUrls", () => {
  it("gives applications a name and a fixed port, and the host its loopback", () => {
    const urls = databaseUrls(
      "dd43d3df-3a2f-42a2-9e8f-e93ecdeec37a",
      { username: "app", password: "p@ss/word", database: "shop" },
      32768,
    );
    expect(urls.fromApplications).toBe(
      "postgres://app:p%40ss%2Fword@enerthya-db-dd43d3df:5432/shop",
    );
    expect(urls.fromHost).toBe("postgres://app:p%40ss%2Fword@127.0.0.1:32768/shop");
  });
});
