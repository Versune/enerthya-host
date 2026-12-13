import { describe, expect, it } from "vitest";
import { generateDeployKey, publicKeyFromPrivate } from "../src/deploy-key";

describe("deploy keys", () => {
  it("generates an OpenSSH private key and its public half", () => {
    const key = generateDeployKey("app");
    expect(key.privateKey).toContain("BEGIN OPENSSH PRIVATE KEY");
    expect(key.publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/=]+ app$/);
  });

  it("rebuilds the same public key from the private one", () => {
    const key = generateDeployKey("app");
    expect(publicKeyFromPrivate(key.privateKey, "app")).toBe(key.publicKey);
  });

  it("never hands out a key that cannot be read back", () => {
    const good = generateDeployKey("app");
    const broken = good.privateKey.replace(/\n[^\n]+\n/, "\nAAAA\n");
    expect(publicKeyFromPrivate(broken)).toBeNull();

    const pairs = [broken, broken, good.privateKey];
    const key = generateDeployKey("app", () => ({
      private: pairs.shift() ?? "",
      public: good.publicKey.replace(/ app$/, ""),
    }));
    expect(key).toEqual(good);
    expect(() => generateDeployKey("app", () => ({ private: broken, public: "" }))).toThrow(
      /usable SSH key/,
    );
  });

  it("returns null for something that is not a key", () => {
    expect(publicKeyFromPrivate("not a key")).toBeNull();
  });
});
