# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js 16 and TypeScript provide the web panel and API. Postgres holds application state, Redis
transports jobs, and a separate worker operates the local Docker-compatible runtime. The Linux
installer packages the services with Docker Compose.

## Users

**Primary — the solo self-hoster.** One person runs a VPS, installed Enerthya Host because the
restore story was the point, and is the only account on the machine. They open the panel to see
whether the deployment is healthy, whether the last backup verified, and what the engine actually
reported. They are comfortable in a terminal and will drop to it the moment the panel hides
something.

**Secondary — a small team (2–5).** The same installation, operated by more than one person. Some
deploy, some only read. They need separate accounts and roles, and they need to know who changed
what. A solo installation must be able to stay solo: adding a team is an option, never a
requirement.

The product must serve both from the same first run: the setup screen creates one administrator,
and adding people later does not require reinstalling or reconfiguring anything.

## Product Purpose

Enerthya Host runs applications and managed PostgreSQL on the install's host, or on a Docker host
it reaches over SSH. An operator should be able to see which deployment is serving, what the last
backup verified, and what failed. A new operator can use the guided NGINX deployment to check the
worker and the HTTP path.

## Positioning

A managed Postgres backup earns its successful status after the worker restores the dump into an
isolated instance and compares every table's row count with the source. The worker records the dump
checksum and the result. Each managed database shows its backup history in the panel, and a finished
backup can be restored into a database beside the managed one — `restore_<backup id>` on the same
server — with the target and the outcome recorded on the row. An application's data folders are
archived the same way: the archive is restored into throwaway volumes and every folder's file
manifest is compared before it counts as verified, and a verified archive can replace the folders
on the running application.

## Operating Context

- The panel binds to loopback by default. Use an SSH tunnel for remote access or terminate TLS
  at a reverse proxy before serving a public hostname.
- Accounts, state and logs belong to the install. The worker contacts Git hosts, image
  registries and configured storage or notification endpoints as required by a job.
- The runtime profile enables the worker and Caddy. Its Docker socket access is a host-level
  trust boundary. The SSH server registry supports connectivity and runtime probes.

## Capabilities and Constraints

Deploy images or Git repositories with a Dockerfile. The worker checks a web application's HTTP
response before it moves traffic. Rollback deploys an image that previously reached running.

The first signup creates the administrator and the initial organization. Owners and admins can
invite members with scoped roles. When the operator configures SMTP, invitations can be sent by
email.

Use the project and environment to group apps or databases, the deployment to describe one app
attempt, and the backup record to describe the dump and its verification.

## Brand Commitments

- The name is Enerthya Host, developed under Versune. Copy is English.
- The visual system in [DESIGN.md](DESIGN.md) is binding: black and white with untinted greys (dark by
  default, light on white), one filled action, lists in a 1px frame with hairlines, 8/14px radii, and
  shadows only under what floats. The Enerthya symbol in its gradient is the only strong colour and
  appears once, on the access screens. A failure is amber, never red. Host Grotesk carries display and
  UI; IBM Plex Mono is reserved for machine data (logs, terminal, addresses, fingerprints).
- Green (`--ok`) is a semantic colour, not a brand wash: it may only mark a verified equality
  (`A = A`), a passing checksum or a confirmed verification row. It is never a button, heading or
  background.
- Honesty is part of the brand: no invented metrics, no fabricated output, no disabled control
  pretending to be a feature.

## Evidence on Hand

The repository includes the guided deploy, deployment history and logs, per-database backup
history, and verified backups of application data folders with restore into the running
application. CI stages a release, installs it with Compose, deploys through the real worker, upgrades it
and proves that a failed upgrade rolls back. Host metrics and managed databases on a remote server
have shipped. The [roadmap](ROADMAP.md) has no open stage. What is still unproven is a public
certificate on a second machine: domains on another Docker host are proven, Let's Encrypt on that
machine is not.

## Product Principles

1. **The report is the interface.** Show what was checked, not a synthesised verdict.
2. **The engine stays authoritative.** The panel shows the engine's own report; it never invents a
   second truth.
3. **Local by default.** Loopback bind, local accounts, no third-party request — exposure is a
   decision the operator makes.
4. **Stages ship working.** Read-only means read-only and complete, not a placeholder for actions.
5. **Solo first, team when asked.** One administrator must be a finished state, not an unfinished
   multi-user system.

## Accessibility & Inclusion

Keyboard-first operation, visible focus on every control, 4.5:1 body contrast, status never carried
by colour alone, and no interaction that depends on hover. Forms are labelled and errors are
announced.
