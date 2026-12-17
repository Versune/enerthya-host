import { createServer, type Server, type ServerResponse } from "node:http";
import { CLI_LOGIN_CALLBACK_PATH } from "@enerthya/core/cli-login";
import { generateCliLoginState } from "@enerthya/core/cli-login-code";
import { z } from "zod";
import { fail } from "./commands";
import { normalizeUrl, writeConnection } from "./config";
import { CliError } from "./errors";
import { type Fetch, McpClient } from "./mcp";

export type LoginIo = {
  out(line: string): void;
  env?: NodeJS.ProcessEnv;
  fetch?: Fetch;
};

export type LoginResult = { url: string; key: string; count: number };

const unreadable = "The panel sent an answer this CLI does not understand.";
const successPage = "Login complete. You can close this window and return to the terminal.";

const tokenAnswerSchema = z.object({ key: z.string().min(1) });
const errorAnswerSchema = z.object({ error: z.string().min(1).optional() });

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function respond(
  response: ServerResponse,
  status: number,
  contentType: string,
  body: string,
): void {
  response.writeHead(status, {
    "content-type": contentType,
    "cache-control": "no-store",
    connection: "close",
  });
  response.end(body);
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeIdleConnections();
  });
}

async function startListener(
  state: string,
  onCode: (code: string) => void,
  onError: (error: Error) => void,
): Promise<{ server: Server; callback: string }> {
  const server = createServer((request, response) => {
    if (request.method !== "GET") {
      respond(response, 404, "text/plain; charset=utf-8", "Not found.");
      return;
    }
    let requestUrl: URL;
    try {
      requestUrl = new URL(request.url ?? "", "http://127.0.0.1");
    } catch {
      respond(response, 404, "text/plain; charset=utf-8", "Not found.");
      return;
    }
    if (requestUrl.pathname !== CLI_LOGIN_CALLBACK_PATH) {
      respond(response, 404, "text/plain; charset=utf-8", "Not found.");
      return;
    }
    if (requestUrl.searchParams.get("state") !== state) {
      respond(
        response,
        400,
        "text/html; charset=utf-8",
        "The panel login did not match this request.",
      );
      onError(new CliError("The panel login did not match this request."));
      return;
    }
    const code = requestUrl.searchParams.get("code");
    if (!code) {
      respond(response, 400, "text/html; charset=utf-8", "The panel did not send a login code.");
      onError(new CliError("The panel did not send a login code."));
      return;
    }
    respond(response, 200, "text/html; charset=utf-8", successPage);
    onCode(code);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    await closeServer(server);
    throw new CliError("Could not start the local login listener.");
  }
  return { server, callback: `http://127.0.0.1:${address.port}${CLI_LOGIN_CALLBACK_PATH}` };
}

async function exchangeCode(url: string, code: string, fetchImpl: Fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(`${url}/api/cli/token`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ code }),
    });
  } catch (error) {
    throw new CliError(`Could not reach ${url}: ${errorMessage(error)}`);
  }

  if (!response.ok) {
    let message: string | undefined;
    try {
      const parsed = errorAnswerSchema.safeParse(await response.json());
      if (parsed.success) message = parsed.data.error;
    } catch {
      // A body that is not JSON keeps the status sentence.
    }
    throw new CliError(message ?? `The panel answered ${response.status}.`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new CliError(unreadable);
  }
  const parsed = tokenAnswerSchema.safeParse(payload);
  if (!parsed.success) throw new CliError(unreadable);
  return parsed.data.key;
}

export async function loginThroughPanel(rawUrl: string, io: LoginIo): Promise<LoginResult> {
  const url = normalizeUrl(rawUrl);
  if (new URL(url).pathname !== "/") {
    throw new CliError(
      "The panel login needs the panel address without a path.",
      "Use the address that opens the panel at its root.",
    );
  }
  const state = generateCliLoginState();
  const fetchImpl = io.fetch ?? fetch;

  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });

  const { server, callback } = await startListener(state, resolveCode, rejectCode);
  let code: string;
  try {
    const authorizationUrl = new URL(`${url}/cli-login`);
    authorizationUrl.searchParams.set("callback", callback);
    authorizationUrl.searchParams.set("state", state);

    io.out("Open this address in your browser to sign in:");
    io.out("");
    io.out(authorizationUrl.toString());
    io.out("");
    io.out("Waiting for the panel...");

    code = await codePromise;
  } finally {
    await closeServer(server);
  }

  const key = await exchangeCode(url, code, fetchImpl);
  const outcome = await new McpClient({ url, key }, fetchImpl).callTool("list_applications", {});
  if (!outcome.ok) fail(outcome);
  const list = z.array(z.unknown()).safeParse(outcome.data);
  if (!list.success) throw new CliError(unreadable);
  await writeConnection({ url, key }, io.env ?? process.env);
  return { url, key, count: list.data.length };
}
