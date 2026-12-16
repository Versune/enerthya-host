# Building a repository

An application from a Git repository becomes an image in one of three ways, chosen when it is created
and changeable in its settings. The change applies from the next deployment.

| Build | Use it when | What it needs |
|---|---|---|
| **Dockerfile** | the repository has one at its root | nothing else |
| **Railpack** | it has none | Docker (not Podman) |
| **Nixpacks** | it has none, and it already builds with Nixpacks elsewhere | nothing else |

A Compose stack is not one of these: it builds what its file says. See
[Compose workloads](compose-workloads.md).

## Railpack and Nixpacks

Both find the language from files such as `package.json`, `requirements.txt`, `go.mod`,
`composer.json` or `index.html`, then install, build and start it. The deployment log shows the plan:

```
Railpack plan:
  packages: node 26.13.1
  install: npm ci
  build: npm run build
  start: npm run start
```

[Railpack](https://railpack.com) is the successor of [Nixpacks](https://nixpacks.com) by the same
authors, who no longer develop Nixpacks. In our tests with a small Node, Python and static project,
Railpack built in 12 to 57 seconds and Nixpacks in 57 to 105, and Railpack's images were smaller.
Choose Nixpacks only for a project that already depends on it.

**The port.** The application has to listen on the port in the `PORT` variable. The panel sets it to
the port of the application, unless you define `PORT` yourself.

**Versions.** Name them the way each language does: `engines` in `package.json`, `.nvmrc`,
`.python-version`. Without one, Railpack uses its current default, and Nixpacks gets Node 24 from the
panel, because its own default is no longer maintained.

**Settings.** Both read their own file in the repository (`railpack.json`, `nixpacks.toml`) and their
own variables, such as `RAILPACK_START_CMD` or `NIXPACKS_START_CMD`. Add a variable as available at
build time for them to see it.

**Build-time variables.** Railpack gets them as build secrets, and they are not stored in the image.
Nixpacks, like `ARG` in a Dockerfile, leaves their values in the image: anyone who can read the image
can read them.

## How a project is read

The tools look at files nobody reviewed, so they do not run in the worker. The repository is copied
into a container of the release image with no mount, no privilege, no variable of the install, one
gigabyte of memory and three minutes. Nixpacks has no network there; Railpack has, because it asks
which versions exist. Only the plan comes back.

The `.git` folder never reaches a build.

## The builder

Railpack's plans need BuildKit. A recent Docker has all of it. A Docker that was upgraded from an
earlier version and still uses the old image store (`docker info` shows `overlay2`) lacks a part, so
the worker starts a container named `buildx_buildkit_enerthya` the first time and builds there. It is
privileged, like the daemon it stands in for, and it stays for the next build, with its cache in the
volume `buildx_buildkit_enerthya_state`. To remove both:

```sh
docker rm -f buildx_buildkit_enerthya
docker volume rm buildx_buildkit_enerthya_state
```

## Old images

Every build leaves an image. After each deployment the worker removes the ones that application no
longer needs on the server it ran on: the last three versions stay, which covers what **Roll back** can
return to, and the image of a failed deployment goes at once. Removing an application, a project or an
organization removes its images on every server it ran on.

Only images the worker built are touched. One you deploy by name, such as `nginx:1.28`, and the base
images of a build stay; `docker image prune -a` removes what no container uses, including the versions
a rollback needs.

When a delete path cannot reach a host, the orphan sweep (`ENERTHYA_ORPHAN_SWEEP=on`) is the
backstop: on every reachable server, including this one, it removes the worker's images whose
`enerthya.application` row no longer exists, once they are at least 24 hours old. It removes only
`enerthya/...` tags, or the id of a labelled image left untagged, and never forces one Docker says a
container still uses. Images of an application that moved to another server keep their three
versions on the old host; nothing prunes those.

## Limits

- The image is built without the cache of earlier Nixpacks builds, so each one installs everything.
  Railpack keeps a cache per application.
- An application on another server is read here and built there.
- The tools are in the release image for x86_64 and arm64.
