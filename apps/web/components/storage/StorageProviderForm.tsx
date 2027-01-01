"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFormDialogClose } from "@/components/ui/Dialog";
import { useFieldErrors } from "@/components/ui/field-errors";
import {
  type StorageProviderInput,
  storageProviderSchema,
} from "@/lib/validation/storage-provider";

/** Saves an S3-compatible destination. The keys go encrypted and never come back. */
export function StorageProviderForm() {
  const router = useRouter();
  const closeDialog = useFormDialogClose();
  const fields = useFieldErrors<keyof StorageProviderInput>();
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
      ref={fields.form}
      noValidate
      data-hydrated={hydrated ? "true" : undefined}
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        fields.clear();
        const parsed = storageProviderSchema.safeParse({
          name,
          endpoint,
          region,
          bucket,
          accessKeyId,
          secretAccessKey,
        });
        if (!parsed.success) {
          fields.refuse(parsed.error);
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
            {...fields.marks("name")}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Backups R2"
            autoComplete="off"
          />
          {fields.message("name", "Name")}
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.endpoint}>
            Endpoint
          </label>
          <input
            className="field__input"
            id={ids.endpoint}
            {...fields.marks("endpoint")}
            value={endpoint}
            onChange={(event) => setEndpoint(event.target.value)}
            placeholder="https://<account>.r2.cloudflarestorage.com"
            autoCapitalize="none"
            spellCheck={false}
          />
          {fields.message("endpoint", "Endpoint")}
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
            {...fields.marks("bucket")}
            value={bucket}
            onChange={(event) => setBucket(event.target.value)}
            autoCapitalize="none"
            spellCheck={false}
          />
          {fields.message("bucket", "Bucket")}
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.region}>
            Region
          </label>
          <input
            className="field__input"
            id={ids.region}
            {...fields.marks("region")}
            value={region}
            onChange={(event) => setRegion(event.target.value)}
            placeholder="auto"
            autoCapitalize="none"
            spellCheck={false}
          />
          {fields.message("region", "Region")}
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
            {...fields.marks("accessKeyId")}
            value={accessKeyId}
            onChange={(event) => setAccessKeyId(event.target.value)}
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
          />
          {fields.message("accessKeyId", "Access key id")}
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.secret}>
            Secret access key
          </label>
          <input
            className="field__input"
            id={ids.secret}
            {...fields.marks("secretAccessKey")}
            type="password"
            value={secretAccessKey}
            onChange={(event) => setSecretAccessKey(event.target.value)}
            autoComplete="new-password"
          />
          {fields.message("secretAccessKey", "Secret access key")}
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
