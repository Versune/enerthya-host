import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CLI_LOGIN_CALLBACK_PATH,
  CLI_LOGIN_CODE_TTL_MS,
  CLI_LOGIN_KEY_NAME,
  isLoopbackCallbackUrl,
  isValidCliLoginState,
} from "../src/cli-login";
import {
  generateCliLoginCode,
  generateCliLoginState,
  hashCliLoginCode,
} from "../src/cli-login-code";

describe("cli login constants", () => {
  it("pins the TTL, key name and callback path", () => {
    expect(CLI_LOGIN_CODE_TTL_MS).toBe(300_000);
    expect(CLI_LOGIN_KEY_NAME).toBe("enerthya-host CLI");
    expect(CLI_LOGIN_CALLBACK_PATH).toBe("/callback");
  });
});

describe("cli login state", () => {
  it("accepts a generated state and refuses malformed ones", () => {
    const state = generateCliLoginState();
    expect(state).toHaveLength(43);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isValidCliLoginState(state)).toBe(true);

    for (const value of [
      "",
      "short",
      `${state}a`,
      state.slice(0, 42),
      `${state.slice(0, 42)}!`,
      `${state.slice(0, 42)} `,
      `${state.slice(0, 42)}\n`,
      `${state.slice(0, 21)}<script>${"a".repeat(13)}`,
    ]) {
      expect(isValidCliLoginState(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe("cli login callback URL", () => {
  it("accepts a loopback callback with an explicit port", () => {
    expect(isLoopbackCallbackUrl("http://127.0.0.1:49152/callback")).toBe(true);
  });

  it.each([
    "https://127.0.0.1:49152/callback",
    "http://localhost:49152/callback",
    "http://127.0.0.1:49152/other",
    "http://127.0.0.1:49152/callback/",
    "http://127.0.0.1/callback",
    "http://127.0.0.1:/callback",
    "http://user:pass@127.0.0.1:49152/callback",
    "http://user@127.0.0.1:49152/callback",
    "http://127.0.0.1:49152/callback?code=abc",
    "http://127.0.0.1:49152/callback#frag",
    "http://192.168.1.10:49152/callback",
    "http://127.0.0.1.evil.example:49152/callback",
    "ftp://127.0.0.1:49152/callback",
    "not a url",
    "",
  ])("refuses %j", (value) => {
    expect(isLoopbackCallbackUrl(value)).toBe(false);
  });
});

describe("cli login codes", () => {
  it("generates distinct 43-character states and codes", () => {
    const stateA = generateCliLoginState();
    const stateB = generateCliLoginState();
    expect(stateA).toHaveLength(43);
    expect(stateB).toHaveLength(43);
    expect(stateA).not.toBe(stateB);

    const codeA = generateCliLoginCode();
    const codeB = generateCliLoginCode();
    expect(codeA.code).toHaveLength(43);
    expect(codeB.code).toHaveLength(43);
    expect(codeA.code).not.toBe(codeB.code);
  });

  it("hashes codes with SHA-256 hex", () => {
    const { code, hash } = generateCliLoginCode();
    expect(hash).toBe(createHash("sha256").update(code).digest("hex"));
    expect(hash).toBe(hashCliLoginCode(code));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const other = generateCliLoginCode();
    expect(hashCliLoginCode(other.code)).not.toBe(hash);
  });
});
