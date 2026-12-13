import type { BuildType } from "@/lib/validation/application";

const HINTS: Partial<Record<BuildType, string>> = {
  dockerfile: "The repository has a Dockerfile at its root.",
  railpack:
    "Finds the language and its version, and builds without a Dockerfile: Node, Python, Go, PHP, Ruby, Java, Rust, static files and others. The application must listen on the port in PORT, which gets the port of this form.",
  nixpacks:
    "The predecessor of Railpack, which its authors no longer develop. For a project that already builds with it. The application must listen on the port in PORT, which gets the port of this form.",
};

/** How a repository becomes an image, the same where one is made and changed. */
export function BuildField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: BuildType;
  onChange: (value: BuildType) => void;
}) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        Build
      </label>
      <select
        className="field__input"
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as BuildType)}
        aria-describedby={`${id}-hint`}
      >
        <option value="dockerfile">Dockerfile</option>
        <option value="railpack">Railpack: no Dockerfile needed</option>
        <option value="nixpacks">Nixpacks: no Dockerfile needed</option>
      </select>
      <p className="field__hint" id={`${id}-hint`}>
        {HINTS[value]}
      </p>
    </div>
  );
}
