/** One folder per line. */
export function dataPathLines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function DataPathsField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        Data folders: one per line, path in the container
      </label>
      <textarea
        className="field__input field__input--area"
        id={id}
        rows={2}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="/app/data"
        autoCapitalize="none"
        spellCheck={false}
      />
      <p className="field__hint">
        Kept in a volume, so a deployment does not erase them. With one, the previous version stops
        before the new one starts, and the application is offline until the new one passes its
        health check. Files an earlier container already wrote there are not copied in.
      </p>
    </div>
  );
}
