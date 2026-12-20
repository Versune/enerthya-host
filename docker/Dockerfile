# Built from a release tarball (standalone output + static + public + drizzle).
# The installer builds this on the target host, so no registry or Node install
# is needed there.
FROM node:24-alpine

# The worker clones git repositories with the `git` binary and connects with
# `ssh` when the application has a deploy key; the Node base image ships
# neither, so a git-backed deployment fails at the clone step without this.
RUN apk add --no-cache git openssh-client

# Nixpacks and Railpack read a repository that has no Dockerfile. Both are pinned
# by checksum; the second version is also in apps/worker/src/railpack.ts. Railpack
# builds with BuildKit, which needs its own client. On another architecture the
# panel works without them.
RUN set -eu; \
  case "$(uname -m)" in \
    x86_64) \
      nixpacks=0f55de7874507b9cf7502113120bd96f2ab6979f78d10eaf2eb2ade9207b3af6; \
      railpack=3430e5a918f53b8a55aa3a9ee7f8265c1438947ecc587bc7491397cf1d372a60; \
      railpack_arch=x86_64 ;; \
    aarch64) \
      nixpacks=912bd02dd2bb6f9c3a9ed965fe8a68b4aa318dc7a2546e2eca6f2806a894ba39; \
      railpack=caec7d54b001862d87df480fe6b1d27991bc91910c16dfbc4cb4e65179d355ba; \
      railpack_arch=arm64 ;; \
    *) exit 0 ;; \
  esac; \
  fetch() { \
    wget -q -O /tmp/tool.tar.gz "https://github.com/railwayapp/$1/releases/download/$2/$1-$2-$3-unknown-linux-musl.tar.gz"; \
    echo "$4  /tmp/tool.tar.gz" | sha256sum -c - >/dev/null; \
    tar -xzf /tmp/tool.tar.gz -C /usr/local/bin "$1"; \
    rm /tmp/tool.tar.gz; \
  }; \
  fetch nixpacks v1.41.0 "$(uname -m)" "$nixpacks"; \
  fetch railpack v0.46.1 "$railpack_arch" "$railpack"; \
  # docker-cli lets the worker run the panel's reset script (docker exec psql)
  # through the mounted socket; the panel image itself has no other way to reach
  # the database from a one-off command.
  apk add --no-cache docker-cli docker-cli-buildx; \
  ln -s /usr/libexec/docker/cli-plugins/docker-buildx /usr/local/bin/docker-buildx

WORKDIR /app
ENV NODE_ENV=production \
    PORT=8420 \
    HOSTNAME=0.0.0.0

COPY --chown=node:node apps ./apps
COPY --chown=node:node node_modules ./node_modules
COPY --chown=node:node drizzle ./drizzle

USER node
EXPOSE 8420

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=6 \
  CMD wget -qO- http://127.0.0.1:8420/api/health >/dev/null || exit 1

CMD ["node", "apps/web/server.js"]
