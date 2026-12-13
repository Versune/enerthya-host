# A Compose stack the panel can deploy

The panel runs a subset of `docker-compose.yml` (the full list is in
[compose-workloads.md](compose-workloads.md)). This is the smallest stack that exercises every part
of it: one service publishes a port, one stays private, they talk over the application network, and
the private one carries a named volume.

Put this file at the root of the repository you point the application at, and choose **Compose** as
the kind in the panel.

```yaml
services:
  web:
    image: nginx:1.29-alpine
    ports:
      - "8080:80"
    environment:
      GREETING: hello
    depends_on:
      cache:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1/"]
      interval: 10s
      timeout: 3s
      retries: 5
      start_period: 5s

  cache:
    image: redis:7-alpine
    volumes:
      - redis-data:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      retries: 3
```

What the panel does with it:

- reads the file at deploy time, so editing the stack is a commit, not a panel setting;
- creates `enerthya-app-<slug>-<deployment>` as the network and
  `enerthya-app-<application id>-redis-data` as the volume (a stack deployed before this naming keeps
  the `enerthya-<slug>-redis-data` volume it created), both labelled so the orphan sweep can find them;
- starts `cache` first, waits for its `redis-cli ping`, then starts `web` — `depends_on` with
  `condition: service_healthy` is a guarantee, everything else is only ordering;
- sends traffic to `web` on the published port and points the proxy at it once its own health check
  passes;
- writes one `deployment_service` row per service, which is what the application and deployment
  pages list when a stack fails.

Rules worth knowing before writing your own:

| Rule | Why |
|---|---|
| Exactly one service publishes a port | it is the entry: the proxy, the health check that decides the swap, and the "open" link all point at it |
| No host bind mounts | the panel owns the volumes; `./site:/usr/share/nginx/html` is rejected with the path of the offending key |
| No `env_file` or `secrets` | secrets live in the panel's encrypted environment variables, never in the repository |
| No `deploy`, `profiles`, `extends`, `network_mode` | each one is a different trust or portability decision, so the file fails loudly instead of being half-honoured |

A stack with more than one service is deployed today; the panel shows each service's status and
error on the deployment page, so a failure names the service that failed instead of the whole stack.
