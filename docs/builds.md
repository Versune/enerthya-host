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
Railpack built in 12 to 48 seconds and Nixpacks in 60 to 105, and Railpack's images were smaller.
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

## Limits

- The image is built without the cache of earlier Nixpacks builds, so each one installs everything.
  Railpack keeps a cache per application.
- An application on another server is read here and built there.
- The tools are in the release image for x86_64 and arm64.
