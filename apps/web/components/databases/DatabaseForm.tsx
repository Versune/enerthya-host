"use client";

import { DATABASE_ENGINES, type ManagedEngine } from "@enerthya/core/database-engines";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { firstIssue } from "@/lib/validation/auth";
import { managedDatabaseSchema } from "@/lib/validation/database";

type EnvironmentOption = { id: string; label: string };
type ServerOption = { id: string; name: string; host: string; isLocal: boolean };

export function DatabaseForm({
  environments,
  servers = [],
}: {
  environments: EnvironmentOption[];
  servers?: ServerOption[];
}) {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const ids = {
    name: useId(),
    environment: useId(),
    engine: useId(),
    version: useId(),
    server: useId(),
  };
  const [name, setName] = useState("");
  const [environmentId, setEnvironmentId] = useState(environments[0]?.id ?? "");
  const [engine, setEngine] = useState<ManagedEngine>("postgres");
  const [version, setVersion] = useState(DATABASE_ENGINES.postgres.versions[0] as string);
  const versions = DATABASE_ENGINES[engine].versions;
  const [serverId, setServerId] = useState(
    () => servers.find((server) => server.isLocal)?.id ?? "",
  );
  const selectedServer = servers.find((server) => server.id === serverId) ?? null;
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const parsed = managedDatabaseSchema.safeParse({
      name,
      environmentId,
      engine,
      version,
      serverId,
    });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/databases", {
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
      router.refresh();
      closeDialog?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="form server-form"
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={onSubmit}
    >
      <div className="server-form__row">
        <div className="field">
          <label className="field__label" htmlFor={ids.name}>
            Name
          </label>
          <input
            className="field__input"
            id={ids.name}
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase())}
            placeholder="app-db"
            autoCapitalize="none"
            spellCheck={false}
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
          <label className="field__label" htmlFor={ids.engine}>
            Engine
          </label>
          <select
            className="field__input"
            id={ids.engine}
            value={engine}
            onChange={(event) => {
              const next = event.target.value as ManagedEngine;
              setEngine(next);
              setVersion(DATABASE_ENGINES[next].versions[0] as string);
            }}
          >
            {Object.entries(DATABASE_ENGINES).map(([value, spec]) => (
              <option key={value} value={value}>
                {spec.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.version}>
            Version
          </label>
          <select
            className="field__input"
            id={ids.version}
            value={version}
            onChange={(event) => setVersion(event.target.value)}
          >
            {versions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      </div>

      {servers.length > 1 ? (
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
            {servers.map((server) => (
              <option key={server.id} value={server.id}>
                {server.isLocal ? "This machine" : `${server.name} (${server.host})`}
              </option>
            ))}
          </select>
          {selectedServer && !selectedServer.isLocal ? (
            <p className="field__hint">
              {DATABASE_ENGINES[engine].label} runs on {selectedServer.name}, and each backup is
              restored into a throwaway server there before it counts. Applications reach it by name
              only when they run on that same server.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="form__actions">
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Creating…" : "Create database"}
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
