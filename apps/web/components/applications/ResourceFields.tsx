import { MAX_CPUS, MAX_MEMORY_MB, MIN_CPUS, MIN_MEMORY_MB } from "@enerthya/core/resources";

export function ResourceFields({
  ids,
  memoryMb,
  cpus,
  onMemory,
  onCpus,
  perService,
}: {
  ids: { memory: string; cpus: string };
  memoryMb: string;
  cpus: string;
  onMemory: (value: string) => void;
  onCpus: (value: string) => void;
  /** A Compose stack: every service gets these limits, not a share of them. */
  perService: boolean;
}) {
  return (
    <div className="field">
      <div className="schedule-form__row">
        <div className="field">
          <label className="field__label" htmlFor={ids.memory}>
            Memory (MB)
          </label>
          <input
            className="field__input"
            id={ids.memory}
            type="number"
            inputMode="numeric"
            min={MIN_MEMORY_MB}
            max={MAX_MEMORY_MB}
            step={64}
            value={memoryMb}
            onChange={(event) => onMemory(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={ids.cpus}>
            CPUs
          </label>
          <input
            className="field__input"
            id={ids.cpus}
            type="number"
            inputMode="decimal"
            min={MIN_CPUS}
            max={MAX_CPUS}
            step={0.1}
            value={cpus}
            onChange={(event) => onCpus(event.target.value)}
          />
        </div>
      </div>
      <p className="field__hint">
        {perService ? "Each service of the stack can use this much. " : ""}A container that needs
        more memory than this is stopped by the system; one that needs more CPU runs slower.
      </p>
    </div>
  );
}
