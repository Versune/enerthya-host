"use client";

import { DEFAULT_CPUS, DEFAULT_MEMORY_MB } from "@enerthya/core/resources";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { applicationSchema, type BuildType } from "@/lib/validation/application";
import { firstIssue } from "@/lib/validation/auth";
import { BuildField } from "./BuildField";
import { DataPathsField, dataPathLines } from "./DataPathsField";
import { ResourceFields } from "./ResourceFields";

type EnvironmentOption = { id: string; label: string };

type ServerOption = {
  id: string;
  name: string;
  host: string;
  isLocal: boolean;
};

export function ApplicationForm({
  environments,
  servers,
}: {
  environments: EnvironmentOption[];
  servers: ServerOption[];
}) {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const ids = {
    name: useId(),
    environment: useId(),
    server: useId(),
    source: useId(),
    repo: useId(),
    registryHost: useId(),
    registryUsername: useId(),
    registryToken: useId(),
    branch: useId(),
    build: useId(),
    port: useId(),
    kind: useId(),
    mounts: useId(),
    data: useId(),
    memory: useId(),
    cpus: useId(),
  };

  const [name, setName] = useState("");
  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  // This machine is the default and the only row that needs no key.
  const [serverId, setServerId] = useState(
    () => servers.find((server) => server.isLocal)?.id ?? "",
  );
  const selectedServer = servers.find((server) => server.id === serverId) ?? null;
  const [kind, setKind] = useState<"web" | "service" | "compose">("web");
  const [sourceType, setSourceType] = useState<"git" | "image">("git");
  const [gitUrl, setGitUrl] = useState("");
  const [dockerImage, setDockerImage] = useState("");
  const [registryHost, setRegistryHost] = useState("");
  const [registryUsername, setRegistryUsername] = useState("");
  const [registryToken, setRegistryToken] = useState("");
  const [gitBranch, setGitBranch] = useState("main");
  const [buildType, setBuildType] = useState<BuildType>("dockerfile");
  const [port, setPort] = useState("3000");
  const [mounts, setMounts] = useState("");
  const [dataPaths, setDataPaths] = useState("");
  const [memoryMb, setMemoryMb] = useState(String(DEFAULT_MEMORY_MB));
  const [cpus, setCpus] = useState(String(DEFAULT_CPUS));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    // One per line, "host path:container path".
    const volumes = mounts
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [source, ...rest] = line.split(":");
        return { source: source ?? "", target: rest.join(":") };
      });
    const parsed = applicationSchema.safeParse({
      name,
      environmentId,
      serverId,
      sourceType,
      kind,
      volumes,
      dataPaths: kind === "compose" ? [] : dataPathLines(dataPaths),
      memoryMb,
      cpus,
      gitUrl,
      dockerImage,
      registryHost,
      registryUsername,
      registryToken,
      gitBranch,
      buildType,
      port,
      healthcheckPath: "/",
    });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/applications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      setName("");
      setGitUrl("");
      setDockerImage("");
      setRegistryHost("");
      setRegistryUsername("");
      setRegistryToken("");
      router.refresh();
      closeDialog?.();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      className="form server-form"
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
    >
      <div className="field">
        <label className="field__label" htmlFor={ids.name}>
          Name
        </label>
        <input
          className="field__input"
          id={ids.name}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="off"
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={ids.environment}>
          Environment
        </label>
        <select
          className="field__input"
          id={ids.environment}
          value={environmentId}
          onChange={(event) => setEnvironmentId(event.target.value)}
        >
          {environments.map((environment) => (
            <option key={environment.id} value={environment.id}>
              {environment.label}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label className="field__label" htmlFor={ids.server}>
          Server
        </label>
        <select
          className="field__input"
          id={ids.server}
          value={serverId}
          onChange={(event) => setServerId(event.target.value)}
        >
          {servers.length === 0 ? <option value="">This machine</option> : null}
          {servers.map((server) => (
            <option key={server.id} value={server.id}>
              {server.isLocal ? "This machine" : `${server.name} (${server.host})`}
            </option>
          ))}
        </select>
        {selectedServer && !selectedServer.isLocal ? (
          <p className="field__hint">
            The container runs on {selectedServer.name}. This release installs no proxy on a remote
            host, so the application has no domain or public URL yet: it is reachable only on that
            host's loopback.
          </p>
        ) : (
          <p className="field__hint">
            Remote servers must pass a connection test before they can be chosen. The deploy starts
            the container on the host selected here.
          </p>
        )}
      </div>

      <div className="field">
        <label className="field__label" htmlFor={ids.kind}>
          Type
        </label>
        <select
          className="field__input"
          id={ids.kind}
          value={kind}
          onChange={(event) => {
            const next = event.target.value as "web" | "service" | "compose";
            setKind(next);
            // A Compose stack is read from the repository, never an image.
            if (next === "compose") setSourceType("git");
          }}
        >
          <option value="web">Web application: answers HTTP on a port</option>
          <option value="service">Background service: a process, no port</option>
          <option value="compose">Compose stack: services from docker-compose.yml</option>
        </select>
        {kind === "compose" ? (
          <p className="field__hint">
            The repository must contain a docker-compose.yml at its root, and only one service may
            publish a port; the parser enforces both later.
          </p>
        ) : null}
      </div>

      <div className="server-form__row server-form__row--source">
        <div className="field">
          <label className="field__label" htmlFor={ids.source}>
            Source
          </label>
          <select
            className="field__input"
            id={ids.source}
            value={sourceType}
            onChange={(event) => setSourceType(event.target.value as "git" | "image")}
          >
            <option value="git">Git repository</option>
            <option value="image" disabled={kind === "compose"}>
              Docker image
            </option>
          </select>
        </div>

        {sourceType === "git" ? (
          <div className="field">
            <label className="field__label" htmlFor={ids.repo}>
              Repository
            </label>
            <input
              className="field__input"
              id={ids.repo}
              value={gitUrl}
              onChange={(event) => setGitUrl(event.target.value)}
              placeholder="https://github.com/owner/repo or git@github.com:owner/repo.git"
              autoCapitalize="none"
              spellCheck={false}
            />
          </div>
        ) : (
          <div className="field">
            <label className="field__label" htmlFor={ids.repo}>
              Image
            </label>
            <input
              className="field__input"
              id={ids.repo}
              value={dockerImage}
              onChange={(event) => setDockerImage(event.target.value)}
              placeholder="nginx:1.27-alpine"
              autoCapitalize="none"
              spellCheck={false}
            />
          </div>
        )}

        {sourceType === "image" ? (
          <fieldset className="field-group">
            <legend className="field__label">Private registry (optional)</legend>
            <p className="field__hint">
              For a private image, enter the registry host, username and token. The token is stored
              encrypted and never shown again; leave the fields empty for a public image.
            </p>
            <div className="server-form__row">
              <div className="field">
                <label className="field__label" htmlFor={ids.registryHost}>
                  Registry host
                </label>
                <input
                  className="field__input"
                  id={ids.registryHost}
                  value={registryHost}
                  onChange={(event) => setRegistryHost(event.target.value)}
                  placeholder="ghcr.io (blank uses the image host)"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>
              <div className="field">
                <label className="field__label" htmlFor={ids.registryUsername}>
                  Registry username
                </label>
                <input
                  className="field__input"
                  id={ids.registryUsername}
                  value={registryUsername}
                  onChange={(event) => setRegistryUsername(event.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div className="field">
                <label className="field__label" htmlFor={ids.registryToken}>
                  Registry token
                </label>
                <input
                  className="field__input"
                  id={ids.registryToken}
                  type="password"
                  value={registryToken}
                  onChange={(event) => setRegistryToken(event.target.value)}
                  autoComplete="new-password"
                />
              </div>
            </div>
          </fieldset>
        ) : null}

        {sourceType === "git" ? (
          <div className="field">
            <label className="field__label" htmlFor={ids.branch}>
              Branch
            </label>
            <input
              className="field__input"
              id={ids.branch}
              value={gitBranch}
              onChange={(event) => setGitBranch(event.target.value)}
              spellCheck={false}
            />
          </div>
        ) : null}
      </div>

      {kind === "compose" ? null : (
        <div className="server-form__row">
          {sourceType === "git" ? (
            <BuildField id={ids.build} value={buildType} onChange={setBuildType} />
          ) : null}

          {kind === "web" ? (
            <div className="field">
              <label className="field__label" htmlFor={ids.port}>
                Port
              </label>
              <input
                className="field__input"
                id={ids.port}
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(event) => setPort(event.target.value)}
              />
            </div>
          ) : null}
        </div>
      )}

      {kind === "service" ? (
        <div className="field">
          <label className="field__label" htmlFor={ids.mounts}>
            Mounts: one per line, host path:container path
          </label>
          <textarea
            className="field__input"
            id={ids.mounts}
            rows={3}
            value={mounts}
            onChange={(event) => setMounts(event.target.value)}
            placeholder="/data/enerthya/apps/<id>/config.yml:/app/config.yml"
            spellCheck={false}
          />
        </div>
      ) : null}

      {kind === "compose" ? null : (
        <DataPathsField id={ids.data} value={dataPaths} onChange={setDataPaths} />
      )}

      <ResourceFields
        ids={ids}
        memoryMb={memoryMb}
        cpus={cpus}
        onMemory={setMemoryMb}
        onCpus={setCpus}
        perService={kind === "compose"}
      />

      <div className="form__actions">
        <button className="btn" type="submit" disabled={submitting}>
          {submitting ? "Creating…" : "Create application"}
        </button>
      </div>

      {error ? (
        <p className="status" role="alert">
          <strong>The panel refused the request.</strong>
          {error}
        </p>
      ) : null}
    </form>
  );
}
