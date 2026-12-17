import { describe, expect, it } from "vitest";
import { mysqlEnv, safeMysqlIdentifier } from "../src/mysql";

describe("mysql helpers", () => {
  it("passes the password through the environment, never the argument list", () => {
    expect(mysqlEnv("s3cret")).toEqual(["MYSQL_PWD=s3cret"]);
  });

  it("accepts derived database names and refuses anything else", () => {
    expect(safeMysqlIdentifier("restore_a8e0ad81")).toBe("restore_a8e0ad81");
    expect(safeMysqlIdentifier("verifydb")).toBe("verifydb");
    expect(() => safeMysqlIdentifier("shop;drop")).toThrow(/Invalid MySQL database name/);
    expect(() => safeMysqlIdentifier("a`b")).toThrow(/Invalid MySQL database name/);
  });
});
