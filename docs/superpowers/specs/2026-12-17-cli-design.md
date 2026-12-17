# Companion CLI (`enerthya-host`) — design

## Intent and why

The panel is the product; a terminal user should not have to open a browser to see what is running,
read a container's output or start a deployment. A companion CLI, `enerthya-host`, does for a
terminal what `docs/mcp.md` already allows an assistant to do — and reuses the same endpoint and the
same access-key rules instead of inventing a second authentication path.

## Goals

- Connect with a panel URL and an access key created in **Access keys**; no password login.
- Read: applications, one application, deployments, one deployment (state, failure, services, log),
  container output, domains, databases, backups.
- Act: deploy and roll back an application — only with a key whose **Can deploy and roll back** was
  ticked; refused clearly otherwise.
- Every command prints a readable table by default and `--json` for scripts; exit code 1 with
  `error:` / `hint:` lines on stderr for failures.

## Non-goals

- Replacing the panel as the primary interface (`ROADMAP.md` keeps that out of scope).
- Talking to Postgres, Docker or the worker directly, or adding new server endpoints.
- Editing environment variables, creating resources or reading secrets (the MCP tools do not offer
  them; a future verb needs its own MCP tool and permission).
- Storing anything beyond `{url, key}` in `~/.config/enerthya-host/config.json` (0600).

## Approaches considered

- **A. Over `/api/mcp` with an access key (chosen).** Reuses org scoping, expiry, rate limit and the
  deploy permission already enforced server-side; zero new surface. Limited to the ten tools that
  exist today.
- **B. Over the REST API with a session login.** Reaches every panel feature, but reproduces
  better-auth cookies/origin checks in a terminal and doubles the auth surface.
- **C. Local CLI on the host speaking to Postgres/Docker.** No network auth, but only works on the
  install machine and bypasses the organization isolation the API enforces.

## Design

- Package `packages/cli` (`@enerthya/cli`), TypeScript strict, bundled by esbuild to
  `dist/enerthya-host.mjs` (shebang, `bin.enerthya-host`). Node 24 built-ins (`util.parseArgs`,
  `fetch`) and zod 4 for argument and payload validation.
- `enerthya-host connect <url> <key>`: normalizes the URL, trims the key, validates by calling
  `list_applications`, then writes the config file (0600 in a 0700 directory). `ENERTHYA_URL` and
  `ENERTHYA_KEY` override the file when both are set.
- Commands map to MCP `tools/call`: `apps`, `app <name|id>`, `deployments [--app] [--status]
  [--limit]`, `deployment <id> [--lines]`, `logs <name|id> [--lines]`, `domains`, `databases`,
  `backups <name|id> [--limit]`, `deploy <name|id>`, `rollback <name|id>`. `<name|id>` resolves by
  id or case-insensitive name through `list_applications` / `list_databases`.
- Protocol as the installed panel answers it (verified live): `POST <url>/api/mcp` with
  `Authorization: Bearer <key>`, `Content-Type: application/json`,
  `Accept: application/json, text/event-stream`; the answer is an SSE stream of JSON-RPC messages,
  stateless (no initialize or session id needed); HTTP 401 carries `error_description`; refusals are
  `result.isError` with the sentence in `content[0].text`.
- Docs: `docs/cli.md`; `ROADMAP.md` gains a "Companion CLI" row and keeps "CLI as the primary
  interface" out of scope.
