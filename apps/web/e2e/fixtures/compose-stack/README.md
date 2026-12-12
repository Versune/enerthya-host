# Compose fixture

This directory is the repository `compose-deploy.spec.ts` deploys: the exact
stack from [docs/compose-example.md](../../../../../docs/compose-example.md).
The test turns it into a bare git repository at run time and serves it over
smart HTTP, so the worker clones it through the same `git clone` path a real
repository takes.

Editing the stack is a commit here; nothing about it is a panel setting.
