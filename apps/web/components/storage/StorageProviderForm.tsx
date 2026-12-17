"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { firstIssue } from "@/lib/validation/auth";
import { storageProviderSchema } from "@/lib/validation/storage-provider";

/** Saves an S3-compatible destination. The keys go encrypted and never come back. */
export function StorageProviderForm() {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const ids = {
    name: useId(),
    endpoint: useId(),
    region: useId(),
    bucket: useId(),
    access: useId(),
    secret: useId(),
  };
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("auto");
  const [bucket, setBucket] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return (
    <form
      className="form server-form"
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        const parsed = storageProviderSchema.safeParse({
          name,
          endpoint,
          region,
          bucket,
          accessKeyId,
          secretAccessKey,
        });
        if (!parsed.success) {
          setError(firstIssue(parsed.error));
          return;
        }
        setSaving(true);
        try {
          const response = await fetch("/api/storage-providers", {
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
          setEndpoint("");
          setRegion("auto");
          setBucket("");
          setAccessKeyId("");
          setSecretAccessKey("");
          router.refresh();
          closeDialog?.();
        } finally {
          setSaving(false);
        }
      }}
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
            onChange={(event) => setName(event.target.value)}
            placeholder="Backups R2"
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.endpoint}>
            Endpoint
          </label>
          <input
            className="field__input"
            id={ids.endpoint}
            value={endpoint}
            onChange={(event) => setEndpoint(event.target.value)}
            placeholder="https://<account>.r2.cloudflarestorage.com"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
      </div>
      <div className="server-form__row">
        <div className="field">
          <label className="field__label" htmlFor={ids.bucket}>
            Bucket
          </label>
          <input
            className="field__input"
            id={ids.bucket}
            value={bucket}
            onChange={(event) => setBucket(event.target.value)}
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.region}>
            Region
          </label>
          <input
            className="field__input"
            id={ids.region}
            value={region}
            onChange={(event) => setRegion(event.target.value)}
            placeholder="auto"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
      </div>
      <div className="server-form__row">
        <div className="field">
          <label className="field__label" htmlFor={ids.access}>
            Access key id
          </label>
          <input
            className="field__input"
            id={ids.access}
            value={accessKeyId}
            onChange={(event) => setAccessKeyId(event.target.value)}
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.secret}>
            Secret access key
          </label>
          <input
            className="field__input"
            id={ids.secret}
            type="password"
            value={secretAccessKey}
            onChange={(event) => setSecretAccessKey(event.target.value)}
            autoComplete="new-password"
          />
        </div>
      </div>
      <div className="form__actions">
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Add storage provider"}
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
