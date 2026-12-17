import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { gitProviderFromUrl, gitProviderLabel } from "../src/git-provider";
import { verifyGiteaSignature, verifyGithubSignature, verifyGitlabToken } from "../src/webhook";

const SECRET = "0123456789abcdef";
const BODY = '{"ref":"refs/heads/main","after":"deadbeef"}';

describe("git providers", () => {
  it("recognises the provider from https and ssh URLs", () => {
    expect(gitProviderFromUrl("https://github.com/acme/shop.git")).toBe("github");
    expect(gitProviderFromUrl("git@gitlab.com:acme/shop.git")).toBe("gitlab");
    expect(gitProviderFromUrl("https://codeberg.org/acme/shop")).toBe("gitea");
    expect(gitProviderFromUrl("https://bitbucket.org/acme/shop")).toBe("bitbucket");
    expect(gitProviderFromUrl("https://git.example.test/acme/shop")).toBe("github");
    expect(gitProviderFromUrl(null)).toBeNull();
    expect(gitProviderLabel("gitlab")).toBe("GitLab");
  });

  it("accepts a GitLab token only when it matches", () => {
    expect(verifyGitlabToken(SECRET, SECRET)).toBe(true);
    expect(verifyGitlabToken(SECRET, "another-secret")).toBe(false);
    expect(verifyGitlabToken(SECRET, null)).toBe(false);
  });

  it("accepts a Gitea HMAC only when the body and secret match", () => {
    const signature = createHmac("sha256", SECRET).update(BODY).digest("hex");
    expect(verifyGiteaSignature(SECRET, BODY, signature)).toBe(true);
    expect(verifyGiteaSignature(SECRET, `${BODY} `, signature)).toBe(false);
    expect(verifyGiteaSignature(SECRET, BODY, `sha256=${signature}`)).toBe(false);
    expect(verifyGiteaSignature(SECRET, BODY, null)).toBe(false);
  });

  it("accepts the sha256 prefix shape Bitbucket sends, like GitHub", () => {
    const header = `sha256=${createHmac("sha256", SECRET).update(BODY).digest("hex")}`;
    expect(verifyGithubSignature(SECRET, BODY, header)).toBe(true);
  });
});
