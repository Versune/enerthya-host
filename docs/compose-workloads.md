# Compose workloads — plan

Status: milestones 1–5 shipped; milestone 5 is the example in [compose-example.md](compose-example.md),
verified end to end in installer CI by `e2e/compose-deploy.spec.ts`.
Milestone 1 (parser and planner) is `packages/core/src/compose.ts`;
milestone 2 (a single-service stack deploys end to end) is `apps/worker/src/compose.ts` plus the
`kind = compose` branch in `deploy.ts`; milestone 3 (multi-service stacks: ordering, health-gated
`depends_on`, per-service rows, failure cleanup) extends that branch; milestone 4 is the per-service
list on the application and deployment pages.
Written after reading the current pipeline (`apps/worker/src/deploy.ts`, `packages/core/src/runtime.ts`,
`packages/core/src/mounts.ts`, `packages/core/src/proxy.ts`) so the steps below fit what exists.

## The claim being extended

Today one application is one container: clone or pull, build, start on a free host port, wait for the
HTTP health check, swap the proxy upstream, stop the previous container. A Compose workload is the
same claim applied to a small set of containers that must live together — a web service plus a worker
or a cache — with **one service receiving traffic** and the rest private to the application network.

## Scope: the supported subset

Enerthya parses a `docker-compose.yml` at the repository root and accepts only these keys. Anything
else is a validation error that names the key, not a silent skip.

| Supported | Notes |
|---|---|
| `services.<name>.image` | pulled by the worker |
| `services.<name>.build` | a build context and optional Dockerfile, built by the worker |
| `services.<name>.environment` | plain values only; secrets stay in the panel's encrypted env vars |
| `services.<name>.command` | string form only |
| `services.<name>.depends_on` | ordering and health wait, no `condition` variants beyond `service_healthy` |
| `services.<name>.volumes` | **named volumes only**, created and labelled by Enerthya, one per application |
| `services.<name>.healthcheck` | `test`, `interval`, `timeout`, `retries`, `start_period` |
| `services.<name>.ports` | read to pick the **entry** service; binding stays the panel's decision |

Rejected on purpose: `deploy`, `profiles`, `extends`, `network_mode`, host-path bind mounts, `env_file`,
`secrets`, `configs`. Each one is a different trust or portability decision, and none is needed for the
first honest version.

## Entry service

Exactly one service may publish a port. It becomes the application's entry: it gets the host port,
the Caddy upstream, the deployment health check that decides the swap, and the panel's "open" link.
Zero published ports is a validation error; more than one is a validation error until a multi-entry
application is designed.

## What changes, by layer

### 1. Domain (`packages/core`)

New module `compose.ts`, pure and fully unit-tested:

- `parseCompose(file: string)` → a typed `ComposeStack` or a `ComposeError[]` naming the offending key.
- `planStack(stack, { applicationSlug, environmentSlug })` → the containers to create, the network
  name, the volume names, the entry service and the order to start them. Naming mirrors the existing
  `naming.ts` helpers so a stack is identifiable from `docker ps` alone.

No database change is needed to *deploy*: the compose file is read from the checkout at deploy time.
What the panel needs is a record of what happened:

```sql
create table deployment_service (
  id text primary key,
  deployment_id text not null references deployment(id) on delete cascade,
  service text not null,
  container_id text,
  status text not null,           -- pending | building | starting | healthy | failed | stopped
  healthcheck_url text,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  unique (deployment_id, service)
);
```

`application.kind` gains `compose`. Everything else on the application row keeps its meaning: the
repository, branch, deploy key and env vars are the stack's, not one service's.

### 2. Worker (`apps/worker`)

`deploy.ts` keeps its shape and gains a branch by `kind`:

1. `clone` and `build` stay shared. For `compose`, `build` builds every service with a `build:` key,
   tagging each `enerthya/<slug>-<service>:<deployment>`.
2. `plan` is new: parse, validate, resolve names, and write one `deployment_service` row per service,
   all `pending`. A validation failure fails the deployment before anything is created.
3. `start` creates the application network (`enerthya-app-<slug>`), then creates containers in
   dependency order, each labelled `enerthya.application` and `enerthya.service`. Named volumes are
   created with `enerthya.application` too, so the existing orphan sweep learns one new label.
4. `healthcheck` waits for each service with a healthcheck, then polls the entry over HTTP exactly as
   today. Only then does the proxy upstream move.
5. `swap` is unchanged for the entry service. `stop` removes the previous stack **after** the swap,
   in reverse dependency order, and keeps named volumes (data outlives a deployment).
   A stack with named volumes is the exception: its previous version stops before the new one
   starts, because two containers writing to one volume can corrupt it.
6. Failure path mirrors today's: the new stack is removed, the previous one keeps traffic, and each
   `deployment_service` row records why.

`depends_on` without a healthcheck means "started", not "ready"; the plan must say which one the file
asked for, and the panel should show that distinction rather than implying a guarantee.

### 3. Panel (`apps/web`)

- Application form: a "Compose" option next to repository/image, with a hint about the supported
  subset. No compose editor in the first version: the file is the repository's.
- Application detail: the services of the last deployment, each with its status, healthcheck and
  error. Logs and the web terminal get a service picker (the existing log/terminal channels already
  carry a container id — they only need to accept which one).
- Deployment detail: the same per-service rows, so a failed stack says which service failed.

### 4. Proxy

One upstream per application, pointed at the entry service, exactly as today. `proxy.ts` does not
learn about services.

## Risks and how they are handled

| Risk | Handling |
|---|---|
| A stack can exhaust host ports if each service published one | only the entry publishes; the rest are private to the app network |
| `depends_on` is mistaken for readiness | only `condition: service_healthy` waits for a healthcheck; the panel labels the rest "started" |
| A failed stack leaves half a network, volumes and containers behind | the failure path removes the stack by label; the orphan sweep already covers leftovers by label |
| Build contexts escape the repository (`../`) | the plan rejects any context outside the checkout |
| Two stacks with the same name share data | the volume name carries the application id; a stack still mounting a shared volume from an earlier release is refused with the copy command, never moved to an empty one |
| Existing deployments regress | `kind = compose` is a new branch; single-container applications take the current path untouched |

## Milestones

1. **Parser and plan** (`packages/core` + tests). No runtime change; the whole subset and every
   rejection is unit-tested.
2. **One-service compose, end to end.** Entry only, no `depends_on`. Proves parity with today's deploy
   through the same steps, proxy and rollback.
3. **Multi-service stacks.** Network, ordering, health-gated `depends_on`, per-service rows, failure
   cleanup. Worker tests with a mocked runtime; one e2e with `nginx` + `redis`.
4. **Panel.** Service list, per-service logs and terminal, deployment detail.
5. **Docs and example.** `docs/install.md` note plus an example repository the guided flow can deploy.

## Open questions

- Per-service secrets: today env vars are per application and encrypted. A `worker` service usually
  needs a different set from the web service. Out of scope for v1, but the schema should not block it.
- Multiple entry services (an app plus an admin UI on another hostname) — a later design.
