# The companion CLI

`enerthya-host` is a terminal client for an Enerthya Host panel. It reads applications,
deployments, logs, domains, databases and backups, and can deploy or roll back an application. It
talks to the same MCP endpoint as [docs/mcp.md](mcp.md), with the same access key and the same
checks.

## Build

The CLI lives in `packages/cli`. From the repository root:

```sh
pnpm build:cli
```

The bundle is written to `packages/cli/dist/enerthya-host.mjs`, an executable ES module for Node
24. Run it with `node packages/cli/dist/enerthya-host.mjs <command>`, or directly as
`./packages/cli/dist/enerthya-host.mjs <command>`. The release installer copies the bundle to
`/usr/local/bin/enerthya-host` (set `ENERTHYA_CLI=no` to skip it; it needs Node.js 24+ on the host to
run).

## Login

`enerthya-host login <url>` signs the CLI in through the panel instead of handling an access key by
hand:

```sh
enerthya-host login https://panel.example.com
```

The address must open the panel at its root, with no path prefix. `connect` still accepts a path
prefix; `login` does not.

1. The CLI starts a temporary listener on `127.0.0.1` at a random port, prints a panel address for
   `/cli-login`, and waits.
2. Open that address in a browser. If you are not signed in, the panel asks you to sign in first and
   returns to the approval page. An owner or admin of the active organization chooses how long the
   key works (7, 30, 90 or 365 days; default 30) and whether the CLI may deploy and roll back (off
   by default), then approves it. Members cannot approve.
3. On approval, the panel creates a one-time code valid for five minutes and the browser returns
   to the CLI's loopback listener with it. The browser never receives the access key itself.
4. The CLI receives the code on the loopback listener and exchanges it at `/api/cli/token`.
   That exchange creates the access key named `enerthya-host CLI` in the active organization; the
   CLI checks the key against the panel and saves the connection to
   `~/.config/enerthya-host/config.json` (mode 0600; same as `connect`). The CLI never prints the
   key. A code works once and expires.

The key has the lifetime chosen on the approval page and can be removed under **Access keys**.
`connect <url> <key>` remains for existing keys and automation.

## Connect

1. Open **Access keys** in the panel and create a key. Owners and admins can.
2. Copy it. It is shown once: the panel stores a SHA-256 of the key, not the key.
3. Save the panel address and the key:

   ```sh
   enerthya-host connect https://panel.example.com enerthya_…
   ```

The CLI checks the key against the panel before saving the connection to
`~/.config/enerthya-host/config.json` (mode 0600; `XDG_CONFIG_HOME` changes the config directory).
The command also prints how many applications the key can see. Ticking **Can deploy and roll back**
when creating the key gives it the deploy and rollback commands; leave it unticked for a key that
only reads.

The panel's address is the one it expects from its own `BETTER_AUTH_URL` environment variable; the
CLI does not read that variable. Over plain http the key can be read on the way, as with MCP.

`ENERTHYA_URL` and `ENERTHYA_KEY` override the saved connection when both are set; setting only one
is an error and the command exits 1. Do not put a key in a shell history you do not want it in; the
saved connection is the normal way.

## Commands

| Command | Reads or does |
|---|---|
| `login <url>` | signs in through the panel and saves an access key |
| `apps [--json]` | every application, its project, environment, last deployment and what is running |
| `app <name\|id> [--json]` | one application: kind, source, server, domains, the **names** of its variables, latest deployments |
| `deployments [--app <name\|id>] [--status <state>] [--limit N] [--json]` | deployments, newest first |
| `deployment <id> [--lines N] [--json]` | one deployment: state, error, services and the end of its log |
| `logs <name\|id> [--lines N] [--json]` | the last lines the running container printed |
| `domains [--json]` | every address, its status, what is wrong with it and when its certificate expires |
| `databases [--json]` | managed databases, their backup schedule and latest backup |
| `backups <name\|id> [--limit N] [--json]` | backups of one database, with destination, size, verification time and any error |
| `app-backups <name\|id> [--limit N] [--json]` | backups of one application, with destination, size, verification time, restore state and any error |
| `restore-backup <backup-id> --confirm [--json]` | queues a restore of one finished application backup over its data folders (not managed databases); requires `--confirm` because it is destructive |
| `drill-backup <backup-id> [--json]` | checks a finished application backup by restoring its stored archive into throwaway volumes and comparing folders; when the application has an image and no host bind mounts, it also starts its containers on those volumes with its env vars and waits for them to come up, restoring the environment's managed databases from their latest backups onto a private network first when they have finished backups. Does not touch the running application |
| `deploy <name\|id> [--json]` | starts a deployment with the application's settings in the panel |
| `rollback <name\|id> [--json]` | goes back to the previous version that reached running |
| `help` | the command list |

Application and database targets accept a name (case-insensitive) or an id. `--lines` accepts 1 to
500 lines; `--limit` accepts 1 to 50 rows. The panel caps a log answer at 500 lines and 40,000
characters, counted from the end.

`--json` prints the panel's answer as JSON instead of a table, for scripts.

## Deploy and rollback

`deploy` and `rollback` are the same two buttons the panel has, with the same checks: one deployment
at a time in the organization, the new version has to answer before the old one stops, and a key
starts at most 10 of them an hour. The deployment log begins with the name of the key that asked for
it. A rollback brings back the image, not the data.

A key created without **Can deploy and roll back** gets a refusal from the panel on `deploy` and
`rollback`: the CLI exits 1 and names the missing permission. The refusal also applies if the person
behind the key stops being an owner or admin.

**Every key expires**, after 7, 30, 90 or 365 days. Removing one stops it at the next request.

## Examples

```sh
enerthya-host login https://panel.example.com
enerthya-host apps
enerthya-host app "Example app"
enerthya-host deployments --app "Example app" --limit 5
enerthya-host logs "Example app" --lines 20
enerthya-host domains --json
enerthya-host databases
enerthya-host backups "main-db"
enerthya-host app-backups "Example app"
enerthya-host restore-backup b1 --confirm
enerthya-host drill-backup b1
enerthya-host deploy "Example app"
enerthya-host deployment <id>
```
