import {
  Ban,
  CircleCheck,
  CircleDashed,
  Clock,
  LoaderCircle,
  type LucideIcon,
  TriangleAlert,
  Undo2,
} from "lucide-react";

const LABELS: Record<string, string> = {
  queued: "Queued",
  pending: "Queued",
  building: "Building",
  running: "Running",
  deploying: "Deploying",
  healthcheck: "Health check",
  ready: "Ready",
  success: "Ready",
  healthy: "Ready",
  failed: "Failed",
  error: "Failed",
  canceled: "Canceled",
  cancelled: "Canceled",
  rolled_back: "Rolled back",
};

type Tone = "ok" | "failed" | "working" | "idle";

const LOOKS: Record<string, { tone: Tone; Icon: LucideIcon }> = {
  queued: { tone: "idle", Icon: Clock },
  pending: { tone: "idle", Icon: Clock },
  building: { tone: "working", Icon: LoaderCircle },
  deploying: { tone: "working", Icon: LoaderCircle },
  healthcheck: { tone: "working", Icon: LoaderCircle },
  running: { tone: "ok", Icon: CircleCheck },
  ready: { tone: "ok", Icon: CircleCheck },
  success: { tone: "ok", Icon: CircleCheck },
  healthy: { tone: "ok", Icon: CircleCheck },
  failed: { tone: "failed", Icon: TriangleAlert },
  error: { tone: "failed", Icon: TriangleAlert },
  canceled: { tone: "idle", Icon: Ban },
  cancelled: { tone: "idle", Icon: Ban },
  rolled_back: { tone: "idle", Icon: Undo2 },
  // Keys, servers, backups and tasks, which bring their own words.
  active: { tone: "ok", Icon: CircleCheck },
  verified: { tone: "ok", Icon: CircleCheck },
  // Finished, and nobody restored it yet to prove it: done, but not green.
  unverified: { tone: "idle", Icon: CircleCheck },
  succeeded: { tone: "ok", Icon: CircleCheck },
  in_progress: { tone: "working", Icon: LoaderCircle },
  starting: { tone: "working", Icon: LoaderCircle },
  scheduled: { tone: "idle", Icon: Clock },
  stopped: { tone: "idle", Icon: Ban },
  expired: { tone: "failed", Icon: TriangleAlert },
  unreachable: { tone: "failed", Icon: TriangleAlert },
};

const UNKNOWN: { tone: Tone; Icon: LucideIcon } = { tone: "idle", Icon: CircleDashed };

export function statusLabel(status: string): string {
  return LABELS[status.toLowerCase()] ?? status;
}

/** A deployment that is running serves; a backup or a task that is running works. */
export function jobState(status: string): string {
  return status === "running" ? "in_progress" : status;
}

/**
 * A state as an icon and a word. Each family of states has its own icon shape,
 * so nobody has to tell them apart by colour, and the icon never moves: a
 * screen that stays open for an hour should not spin for an hour.
 */
export function StatusDot({ status, label }: { status: string; label?: string }) {
  const key = status.toLowerCase();
  const { tone, Icon } = LOOKS[key] ?? UNKNOWN;

  return (
    <span className="status-dot" data-state={key} data-tone={tone}>
      <Icon size={17} strokeWidth={2} aria-hidden="true" />
      <span className="status-dot__label">{label ?? statusLabel(status)}</span>
    </span>
  );
}
