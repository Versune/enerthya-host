# Security policy

## Supported versions

Security fixes land on `main` and in the latest published release. Older releases are not
maintained; upgrade with the installer, pinning the version if needed:

```sh
./install.sh --version vX.Y.Z
```

## Reporting a vulnerability

Do **not** open a public issue, pull request or discussion for a vulnerability.

Use GitHub's private vulnerability reporting:

https://github.com/Versune/enerthya-host/security/advisories/new

Include:

- the version and the platform (Linux distribution, Docker or Podman);
- the affected component: panel, worker, installer, generated proxy configuration, authentication
  and organization isolation, or secret handling;
- a minimal reproduction or the exact request or command;
- the impact you believe it has;
- relevant logs with credentials, tokens, host names and account details removed.

This is a small, volunteer project. Reports are handled on a best-effort basis: you will get an
acknowledgement and a decision as soon as possible. There is no bug bounty.

## Scope

In scope: the panel, the worker, `install.sh`, the generated Caddy configuration, secret encryption
at rest, authentication and organization isolation, and the container boundaries the project
relies on.

Out of scope: vulnerabilities in Docker, Podman, Caddy, PostgreSQL, Redis or a notification
provider; a host the operator has already compromised; and deployments the operator deliberately
runs as root.

## Safe harbour

Good-faith research that follows this policy will not be pursued. Do not access, modify or
exfiltrate other users' data, and do not run destructive tests against a host you do not own.
