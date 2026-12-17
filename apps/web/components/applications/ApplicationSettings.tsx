"use client";

import { Settings2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { FormDialog } from "@/components/ui/Dialog";
import { applicationSettingsSchema, type BuildType } from "@/lib/validation/application";
import { firstIssue } from "@/lib/validation/auth";
import { BuildField } from "./BuildField";
import { DataPathsField, dataPathLines } from "./DataPathsField";
import { ResourceFields } from "./ResourceFields";

type EditableApplication = {
  id: string;
  name: string;
  kind: "web" | "service" | "compose";
  sourceType: "git" | "image";
  gitUrl: string | null;
  gitBranch: string;
  buildType: BuildType;
  dockerImage: string | null;
  registryHost: string | null;
  registryUsername: string | null;
  registryTokenSet: boolean;
  port: number;
  healthcheckPath: string;
  volumes: { source: string; target: string }[] | null;
  dataPaths: string[] | null;
  memoryMb: number;
  cpuMillis: number;
  logRetentionDays: number;
  previewsEnabled: boolean;
  scanOnDeploy: boolean;
  previewDomain: string | null;
};

/**
 * Changes the settings the next deployment reads. Saving never touches the
 * running container, and the notice says so.
 */
export function ApplicationSettings({ application }: { application: EditableApplication }) {
  const router = useRouter();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ids = {
    name: useId(),
    source: useId(),
    address: useId(),
    registryHost: useId(),
    registryUsername: useId(),
    registryToken: useId(),
    branch: useId(),
    build: useId(),
    port: useId(),
    path: useId(),
    mounts: useId(),
    data: useId(),
    memory: useId(),
    cpus: useId(),
    logRetention: useId(),
    previews: useId(),
    scanOnDeploy: useId(),
    previewDomain: useId(),
  };
  const { kind } = application;

  const [name, setName] = useState(application.name);
  const [sourceType, setSourceType] = useState(application.sourceType);
  const [gitUrl, setGitUrl] = useState(application.gitUrl ?? "");
  const [gitBranch, setGitBranch] = useState(application.gitBranch);
  const [buildType, setBuildType] = useState(application.buildType);
  const [dockerImage, setDockerImage] = useState(application.dockerImage ?? "");
  const [registryHost, setRegistryHost] = useState(application.registryHost ?? "");
  const [registryUsername, setRegistryUsername] = useState(application.registryUsername ?? "");
  const [registryToken, setRegistryToken] = useState("");
  const [port, setPort] = useState(String(application.port));
  const [healthcheckPath, setHealthcheckPath] = useState(application.healthcheckPath);
  const [mounts, setMounts] = useState(
    (application.volumes ?? []).map((volume) => `${volume.source}:${volume.target}`).join("\n"),
  );
  const [dataPaths, setDataPaths] = useState((application.dataPaths ?? []).join("\n"));
  const [memoryMb, setMemoryMb] = useState(String(application.memoryMb));
  const [cpus, setCpus] = useState(String(application.cpuMillis / 1000));
  const [logRetentionDays, setLogRetentionDays] = useState(String(application.logRetentionDays));
  const [previewsEnabled, setPreviewsEnabled] = useState(application.previewsEnabled);
  const [scanOnDeploy, setScanOnDeploy] = useState(application.scanOnDeploy);
  const [previewDomain, setPreviewDomain] = useState(application.previewDomain ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSaved(false);

    const parsed = applicationSettingsSchema.safeParse({
      name,
      sourceType,
      gitUrl,
      gitBranch,
      buildType,
      dockerImage,
      registryHost,
      registryUsername,
      registryToken,
      port,
      healthcheckPath,
      dataPaths: dataPathLines(dataPaths),
      memoryMb,
      cpus,
      logRetentionDays,
      previewsEnabled,
      scanOnDeploy,
      previewDomain,
      // One per line, "host path:container path".
      volumes: mounts
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [source, ...rest] = line.split(":");
          return { source: source ?? "", target: rest.join(":") };
        }),
    });
    if (!parsed.success) {
      setError(firstIssue(parsed.error));
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`/api/applications/${application.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `The panel answered ${response.status}.`);
        return;
      }
      setRegistryToken("");
      setSaved(true);
      router.refresh();
      setSettingsOpen(false);
    } catch {
      setError("The panel could not be reached. Nothing was saved.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="page__section">
      <h2 className="section-head__title">Settings</h2>
      <p className="page__lede">
        Saved settings apply from the next deployment; the running container keeps the ones it
        started with. The environment, the server and the type are fixed once an application exists.
      </p>

      <div className="add-project">
        <FormDialog
          wide
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          trigger={
            <button className="btn btn--quiet" type="button">
              <Settings2 size={16} strokeWidth={1.75} aria-hidden />
              Edit settings
            </button>
          }
          title="Edit settings"
          description="Saved settings apply from the next deployment; the running container keeps the ones it started with."
        >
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

            {kind === "compose" ? null : (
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
                  <option value="image">Docker image</option>
                </select>
              </div>
            )}

            {sourceType === "git" ? (
              <>
                <div className="field">
                  <label className="field__label" htmlFor={ids.address}>
                    Repository
                  </label>
                  <input
                    className="field__input"
                    id={ids.address}
                    value={gitUrl}
                    onChange={(event) => setGitUrl(event.target.value)}
                    placeholder="https://github.com/owner/repo or git@github.com:owner/repo.git"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </div>
                <div className="field">
                  <label className="field__label" htmlFor={ids.branch}>
                    Branch
                  </label>
                  <input
                    className="field__input"
                    id={ids.branch}
                    value={gitBranch}
                    onChange={(event) => setGitBranch(event.target.value)}
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                  <p className="field__hint">
                    Auto-deploy follows this branch as soon as you save: the next push to it queues
                    a deployment.
                  </p>
                </div>
                {kind === "compose" ? null : (
                  <BuildField id={ids.build} value={buildType} onChange={setBuildType} />
                )}
              </>
            ) : (
              <>
                <div className="field">
                  <label className="field__label" htmlFor={ids.address}>
                    Image
                  </label>
                  <input
                    className="field__input"
                    id={ids.address}
                    value={dockerImage}
                    onChange={(event) => setDockerImage(event.target.value)}
                    placeholder="nginx:1.27-alpine"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </div>
                <fieldset className="field-group">
                  <legend className="field__label">Private registry</legend>
                  <p className="field__hint">
                    Leave the token empty to keep the stored one. Clear the username to remove the
                    credentials.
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
                        placeholder={
                          application.registryTokenSet ? "Stored; leave blank to keep" : ""
                        }
                        autoComplete="new-password"
                      />
                    </div>
                  </div>
                </fieldset>
              </>
            )}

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
                <p className="field__hint">
                  The port the process listens on inside the container. A rollback uses this port
                  too, so an older image that listened elsewhere would fail its health check.
                </p>
              </div>
            ) : null}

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
                  placeholder={`/data/enerthya/apps/${application.id}/config.yml:/app/config.yml`}
                  spellCheck={false}
                />
              </div>
            ) : (
              <div className="field">
                <label className="field__label" htmlFor={ids.path}>
                  Health check path
                </label>
                <input
                  className="field__input"
                  id={ids.path}
                  value={healthcheckPath}
                  onChange={(event) => setHealthcheckPath(event.target.value)}
                  autoCapitalize="none"
                  spellCheck={false}
                />
                <p className="field__hint">
                  Must answer 2xx before a deployment takes the traffic.
                </p>
              </div>
            )}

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

            <div className="field">
              <label className="field__label" htmlFor={ids.logRetention}>
                Log retention (days)
              </label>
              <input
                className="field__input"
                id={ids.logRetention}
                type="number"
                min={0}
                max={90}
                value={logRetentionDays}
                onChange={(event) => setLogRetentionDays(event.target.value)}
              />
              <p className="field__hint">
                Deployment logs older than this are cleared. Use 0 to keep them; the deployment
                record and its steps stay either way.
              </p>
            </div>

            <div className="field">
              <label className="field__label" htmlFor={ids.previews}>
                <input
                  id={ids.previews}
                  type="checkbox"
                  checked={previewsEnabled}
                  onChange={(event) => setPreviewsEnabled(event.target.checked)}
                />{" "}
                Preview deployments for pull requests
              </label>
              <p className="field__hint">
                A pull request targeting the branch above gets its own application, domain and
                deployment; closing or merging it removes them. The preview copies this
                application&apos;s environment variables when it is created.
              </p>
            </div>

            <div className="field">
              <label className="field__label" htmlFor={ids.scanOnDeploy}>
                <input
                  id={ids.scanOnDeploy}
                  type="checkbox"
                  checked={scanOnDeploy}
                  onChange={(event) => setScanOnDeploy(event.target.checked)}
                />{" "}
                Scan the image after every deployment
              </label>
              <p className="field__hint">
                After a successful deployment the worker queues a Trivy scan of the new image and
                the result appears under Image security.
              </p>
            </div>

            {previewsEnabled ? (
              <div className="field">
                <label className="field__label" htmlFor={ids.previewDomain}>
                  Preview domain
                </label>
                <input
                  className="field__input"
                  id={ids.previewDomain}
                  value={previewDomain}
                  onChange={(event) => setPreviewDomain(event.target.value)}
                  placeholder="previews.example.com"
                  autoCapitalize="none"
                  spellCheck={false}
                />
                <p className="field__hint">
                  Preview hostnames are &lt;slug&gt;-pr-&lt;number&gt;.&lt;this domain&gt;. Point a
                  wildcard DNS record for this domain at the application&apos;s server; each preview
                  domain gets its own Caddy certificate.
                </p>
              </div>
            ) : null}

            <div className="form__actions">
              <button className="btn" type="submit" disabled={submitting}>
                {submitting ? "Saving…" : "Save settings"}
              </button>
            </div>

            {saved ? (
              <p className="status" role="status">
                <strong>Settings saved.</strong>
                They apply from the next deployment.
              </p>
            ) : null}
            {error ? (
              <p className="status" role="alert">
                <strong>The panel refused the request.</strong>
                {error}
              </p>
            ) : null}
          </form>
        </FormDialog>
      </div>
    </section>
  );
}
