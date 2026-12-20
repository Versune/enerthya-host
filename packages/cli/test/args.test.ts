import { describe, expect, it } from "vitest";
import { parseCommand } from "../src/args";
import { CliError } from "../src/errors";

describe("parseCommand", () => {
  it("treats no arguments, help, --help and -h as help", () => {
    for (const argv of [[], ["help"], ["--help"], ["-h"]]) {
      expect(parseCommand(argv)).toEqual({ name: "help" });
    }
  });

  it("parses the list commands with and without --json", () => {
    expect(parseCommand(["apps"])).toEqual({ name: "apps", json: false });
    expect(parseCommand(["apps", "--json"])).toEqual({ name: "apps", json: true });
    expect(parseCommand(["domains", "--json"])).toEqual({ name: "domains", json: true });
    expect(parseCommand(["databases"])).toEqual({ name: "databases", json: false });
  });

  it("parses connect with its two positionals", () => {
    expect(parseCommand(["connect", "http://127.0.0.1:8420", " enerthya_k \n"])).toEqual({
      name: "connect",
      url: "http://127.0.0.1:8420",
      key: "enerthya_k",
    });
  });

  it("parses the target commands", () => {
    expect(parseCommand(["app", "Example app"])).toEqual({
      name: "app",
      target: "Example app",
      json: false,
    });
    expect(parseCommand(["logs", "Example app", "--lines", "20"])).toEqual({
      name: "logs",
      target: "Example app",
      lines: 20,
      json: false,
    });
    expect(parseCommand(["deploy", "a1", "--json"])).toEqual({
      name: "deploy",
      target: "a1",
      json: true,
    });
    expect(parseCommand(["rollback", "a1"])).toEqual({
      name: "rollback",
      target: "a1",
      json: false,
    });
    expect(parseCommand(["backups", "db1", "--limit", "5"])).toEqual({
      name: "backups",
      target: "db1",
      limit: 5,
      json: false,
    });
    expect(parseCommand(["app-backups", "a1", "--limit", "5"])).toEqual({
      name: "app-backups",
      target: "a1",
      limit: 5,
      json: false,
    });
    expect(parseCommand(["restore-backup", "b1", "--json"])).toEqual({
      name: "restore-backup",
      backup: "b1",
      json: true,
      confirm: false,
    });
    expect(parseCommand(["restore-backup", "b1", "--confirm", "--json"])).toEqual({
      name: "restore-backup",
      backup: "b1",
      json: true,
      confirm: true,
    });
    expect(parseCommand(["deployment", "d1", "--lines", "40"])).toEqual({
      name: "deployment",
      id: "d1",
      lines: 40,
      json: false,
    });
  });

  it("parses deployments with only the flags it was given", () => {
    expect(parseCommand(["deployments"])).toEqual({ name: "deployments", json: false });
    expect(
      parseCommand(["deployments", "--app", "web", "--status", "failed", "--limit", "5", "--json"]),
    ).toEqual({
      name: "deployments",
      app: "web",
      status: "failed",
      limit: 5,
      json: true,
    });
  });

  it("refuses numbers outside their range or not whole", () => {
    for (const bad of ["0", "-1", "2.5", "abc"]) {
      expect(() => parseCommand(["deployment", "d1", "--lines", bad])).toThrow(
        "--lines must be a whole number from 1 to 500.",
      );
      expect(() => parseCommand(["deployments", "--limit", bad])).toThrow(
        "--limit must be a whole number from 1 to 50.",
      );
    }
    expect(() => parseCommand(["deployments", "--limit", "51"])).toThrow(CliError);
  });

  it("names the missing positional", () => {
    expect(() => parseCommand(["app"])).toThrow("app needs a target: an application name or id.");
    expect(() => parseCommand(["logs"])).toThrow("logs needs a target: an application name or id.");
    expect(() => parseCommand(["deploy"])).toThrow(
      "deploy needs a target: an application name or id.",
    );
    expect(() => parseCommand(["rollback"])).toThrow(
      "rollback needs a target: an application name or id.",
    );
    expect(() => parseCommand(["backups"])).toThrow(
      "backups needs a target: a database name or id.",
    );
    expect(() => parseCommand(["app-backups"])).toThrow(
      "app-backups needs a target: an application name or id.",
    );
    expect(() => parseCommand(["restore-backup"])).toThrow("restore-backup needs a backup id.");
    expect(() => parseCommand(["deployment"])).toThrow("deployment needs a deployment id.");
    expect(() => parseCommand(["connect", "http://x"])).toThrow(
      "connect needs two arguments: <url> <key>.",
    );
  });

  it("refuses an unknown command and an unknown flag with a hint", () => {
    expect(() => parseCommand(["foo"])).toThrow(CliError);
    expect(() => parseCommand(["foo"])).toThrow('Unknown command "foo".');
    try {
      parseCommand(["foo"]);
    } catch (error) {
      expect((error as CliError).hint).toBe("Run: enerthya-host help");
    }
    expect(() => parseCommand(["apps", "--nope"])).toThrow(CliError);
  });
});
