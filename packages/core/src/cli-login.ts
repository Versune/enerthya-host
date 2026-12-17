/** How long a browser-approved CLI login stays redeemable. */
export const CLI_LOGIN_CODE_TTL_MS = 5 * 60 * 1000;

/** The name every access key created by `enerthya-host login` gets. */
export const CLI_LOGIN_KEY_NAME = "enerthya-host CLI";

/** The only path the CLI's loopback listener answers on. */
export const CLI_LOGIN_CALLBACK_PATH = "/callback";

const STATE = /^[A-Za-z0-9_-]{43}$/;

/** A 256-bit base64url state, generated once per login attempt. */
export function isValidCliLoginState(value: string): boolean {
  return STATE.test(value);
}

/**
 * Only a plain HTTP callback on the loopback interface with an explicit port
 * is accepted, so a crafted link cannot send the code to another host.
 */
export function isLoopbackCallbackUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    url.port !== "" &&
    url.pathname === "/callback" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === ""
  );
}
