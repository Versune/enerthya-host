import { describe, expect, it } from "vitest";
import { fieldIssues, firstIssue } from "@/lib/validation/auth";
import { notificationSchema } from "@/lib/validation/notification";
import { projectSchema } from "@/lib/validation/project";
import { serverSchema } from "@/lib/validation/server";
import { storageProviderSchema } from "@/lib/validation/storage-provider";

const refuse = (schema: typeof serverSchema | typeof projectSchema, input: unknown) => {
  const parsed = schema.safeParse(input);
  if (parsed.success) throw new Error("the input was accepted");
  return parsed.error;
};

describe("fieldIssues", () => {
  it("keeps the first message of every field that failed", () => {
    const error = refuse(serverSchema, {
      name: "",
      host: "",
      port: "22",
      username: "root",
      privateKey: "",
    });
    expect(fieldIssues(error)).toEqual({
      name: "Use at least 2 characters.",
      // An empty host breaks two rules; the first one is the one to read.
      host: "Enter a hostname or IP address.",
      privateKey: "Paste the private key for this server.",
    });
  });

  it("changes nothing in what the API answers", () => {
    const error = refuse(projectSchema, { name: "a", description: "x".repeat(281) });
    expect(firstIssue(error)).toBe("Use at least 2 characters.");
    expect(fieldIssues(error)).toEqual({
      name: "Use at least 2 characters.",
      description: "Use at most 280 characters.",
    });
  });

  it("names the field behind a storage or notification refusal", () => {
    const storage = storageProviderSchema.safeParse({
      name: "Backups",
      endpoint: "ftp://files.example.com",
      region: "auto",
      bucket: "Upper",
      accessKeyId: "abc",
      secretAccessKey: "12345678",
    });
    expect(storage.success ? null : Object.keys(fieldIssues(storage.error))).toEqual([
      "endpoint",
      "bucket",
    ]);

    const channel = notificationSchema.safeParse({
      name: "ops",
      type: "email",
      to: "nobody",
      events: [],
    });
    expect(channel.success ? null : fieldIssues(channel.error)).toEqual({
      to: "Enter the address that should receive the notices.",
      events: "Choose at least one event.",
    });
  });
});
