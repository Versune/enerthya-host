import { parse } from "yaml";
import { containerName } from "./runtime";

/**
 * A Compose workload is the same claim as a single-container deploy applied to
 * a small set of containers: one service takes traffic, the rest live on the
 * application's own network. This module only reads and plans — it never talks
 * to Docker — so the whole subset can be tested without a runtime.
 */

export type ComposeIssue = { path: string; message: string };

export type ComposeHealthcheck = {
  test: string[];
  intervalSeconds: number;
  timeoutSeconds: number;
  retries: number;
  startPeriodSeconds: number;
};

export type ComposeService = {
  name: string;
  image: string | null;
  build: { context: string; dockerfile: string | null } | null;
  command: string | null;
  environment: Record<string, string>;
  dependsOn: { service: string; healthy: boolean }[];
  volumes: { name: string; target: string }[];
  healthcheck: ComposeHealthcheck | null;
  /** Published host ports, used to pick the entry service. */
  ports: number[];
  /** The container-side ports from the same `ports` entries. */
  containerPorts: number[];
};

export type ComposeStack = { services: ComposeService[]; entry: string };

export type ComposePlan = {
  network: string;
  /** Volume names as the file writes them; the worker resolves the Docker ones. */
  volumes: string[];
  containers: { service: string; name: string; entry: boolean }[];
  startOrder: string[];
};

export type ComposeParseResult = { stack: ComposeStack | null; issues: ComposeIssue[] };

const ALLOWED_KEYS = new Set([
  "image",
  "build",
  "command",
  "environment",
  "depends_on",
  "volumes",
  "healthcheck",
  "ports",
]);

/**
 * Keys that mean something in Compose and that this panel will not honour. Each
 * one is a different trust or portability decision, so they fail loudly instead
 * of being dropped.
 */
const REJECTED_KEYS: Record<string, string> = {
  deploy: "swarm deployment settings are not supported",
  profiles: "profiles are not supported; a stack starts every service it declares",
  extends: "extends is not supported; declare the service in full",
  network_mode: "the panel owns the network; network_mode is not supported",
  env_file: "secrets stay in the panel's environment variables, not in the repository",
  secrets: "secrets are not supported; use the panel's environment variables",
  configs: "configs are not supported",
  volumes_from: "volumes_from is not supported",
  links: "links are not supported; services reach each other by name",
  restart: "the panel decides the restart policy",
};

const DEFAULT_HEALTHCHECK = { intervalSeconds: 30, timeoutSeconds: 30, retries: 3, start: 0 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `90s`, `2m`, `1h`, or a bare number of seconds. */
function parseSeconds(value: unknown, path: string, issues: ComposeIssue[]): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value !== "string") {
    issues.push({ path, message: "expected a duration such as 30s" });
    return null;
  }
  const match = /^(\d+)(ms|s|m|h)?$/.exec(value.trim());
  if (!match) {
    issues.push({ path, message: `could not read the duration "${value}"` });
    return null;
  }
  const amount = Number(match[1]);
  switch (match[2]) {
    case "h":
      return amount * 3600;
    case "m":
      return amount * 60;
    case "ms":
      return Math.max(0, Math.round(amount / 1000));
    default:
      return amount;
  }
}

function parseHealthcheck(
  value: unknown,
  path: string,
  issues: ComposeIssue[],
): ComposeHealthcheck | null {
  if (value === null) return null;
  if (!isRecord(value)) {
    issues.push({ path, message: "expected a healthcheck mapping" });
    return null;
  }
  const allowed = new Set(["test", "interval", "timeout", "retries", "start_period", "disable"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key))
      issues.push({ path: `${path}.${key}`, message: "unknown healthcheck key" });
  }
  if (value.disable === true) return null;

  const rawTest = value.test;
  const test =
    typeof rawTest === "string"
      ? ["CMD-SHELL", rawTest]
      : Array.isArray(rawTest) && rawTest.every((part) => typeof part === "string")
        ? (rawTest as string[])
        : null;
  if (!test || test.length === 0) {
    issues.push({ path: `${path}.test`, message: "a healthcheck needs a test command" });
    return null;
  }

  const interval =
    value.interval === undefined
      ? DEFAULT_HEALTHCHECK.intervalSeconds
      : parseSeconds(value.interval, `${path}.interval`, issues);
  const timeout =
    value.timeout === undefined
      ? DEFAULT_HEALTHCHECK.timeoutSeconds
      : parseSeconds(value.timeout, `${path}.timeout`, issues);
  const startPeriod =
    value.start_period === undefined
      ? DEFAULT_HEALTHCHECK.start
      : parseSeconds(value.start_period, `${path}.start_period`, issues);
  const retries = value.retries === undefined ? DEFAULT_HEALTHCHECK.retries : value.retries;
  if (!Number.isInteger(retries) || (retries as number) < 1) {
    issues.push({
      path: `${path}.retries`,
      message: "retries must be a whole number of at least 1",
    });
    return null;
  }
  if (interval === null || timeout === null || startPeriod === null) return null;

  return {
    test,
    intervalSeconds: interval,
    timeoutSeconds: timeout,
    retries: retries as number,
    startPeriodSeconds: startPeriod,
  };
}

/** `8080:80`, `80`, `127.0.0.1:8080:80/udp`. Returns both sides of the mapping. */
function parsePort(
  value: unknown,
  path: string,
  issues: ComposeIssue[],
): { published: number; container: number } | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0 && value < 65_536) {
    return { published: value, container: value };
  }
  if (typeof value !== "string") {
    issues.push({ path, message: "expected a port such as 8080:80" });
    return null;
  }
  const text = value.split("/")[0]?.trim() ?? "";
  const parts = text.split(":");
  if (parts.length > 3 || parts.length === 0) {
    issues.push({ path, message: `could not read the port "${value}"` });
    return null;
  }
  const published = parts.length === 1 ? parts[0] : parts[parts.length - 2];
  const container = parts[parts.length - 1];
  if (!/^\d+$/.test(published ?? "") || !/^\d+$/.test(container ?? "")) {
    issues.push({ path, message: `the port "${value}" does not publish a host port` });
    return null;
  }
  const publishedPort = Number(published);
  const containerPort = Number(container);
  if (publishedPort < 1 || publishedPort > 65_535 || containerPort < 1 || containerPort > 65_535) {
    issues.push({ path, message: `the port "${value}" is out of range` });
    return null;
  }
  return { published: publishedPort, container: containerPort };
}

function parseVolumes(
  value: unknown,
  path: string,
  issues: ComposeIssue[],
): { name: string; target: string }[] {
  if (!Array.isArray(value)) {
    issues.push({ path, message: "expected a list of volumes" });
    return [];
  }
  const volumes: { name: string; target: string }[] = [];
  for (const [index, entry] of value.entries()) {
    const at = `${path}[${index}]`;
    if (typeof entry !== "string") {
      issues.push({ path: at, message: "only named volumes in the short syntax are supported" });
      continue;
    }
    const [source, target] = entry.split(":");
    if (!source || !target) {
      issues.push({ path: at, message: "expected name:/path/in/container" });
      continue;
    }
    if (source.startsWith("/") || source.startsWith(".") || source.includes("/")) {
      issues.push({
        path: at,
        message: "host paths cannot be mounted; use a named volume and let the panel own it",
      });
      continue;
    }
    volumes.push({ name: source, target });
  }
  return volumes;
}

function parseDependsOn(
  value: unknown,
  path: string,
  issues: ComposeIssue[],
): { service: string; healthy: boolean }[] {
  if (Array.isArray(value)) {
    return value
      .filter((entry): entry is string => typeof entry === "string")
      .map((service) => ({ service, healthy: false }));
  }
  if (!isRecord(value)) {
    issues.push({ path, message: "expected a list or a mapping of services" });
    return [];
  }
  const depends: { service: string; healthy: boolean }[] = [];
  for (const [service, settings] of Object.entries(value)) {
    if (!isRecord(settings)) {
      depends.push({ service, healthy: false });
      continue;
    }
    const condition = settings.condition;
    if (condition === "service_healthy") depends.push({ service, healthy: true });
    else if (condition === undefined || condition === "service_started") {
      depends.push({ service, healthy: false });
    } else {
      issues.push({
        path: `${path}.${service}`,
        message: `the condition "${String(condition)}" is not supported; use service_healthy or service_started`,
      });
    }
  }
  return depends;
}

function parseService(name: string, raw: unknown, issues: ComposeIssue[]): ComposeService | null {
  const path = `services.${name}`;
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
    issues.push({ path, message: "a service name must be lowercase letters, digits, - or _" });
    return null;
  }
  if (!isRecord(raw)) {
    issues.push({ path, message: "expected a service mapping" });
    return null;
  }

  for (const key of Object.keys(raw)) {
    if (REJECTED_KEYS[key]) issues.push({ path: `${path}.${key}`, message: REJECTED_KEYS[key] });
    else if (!ALLOWED_KEYS.has(key))
      issues.push({ path: `${path}.${key}`, message: "unknown key" });
  }

  const image = typeof raw.image === "string" && raw.image.trim() !== "" ? raw.image.trim() : null;
  let build: ComposeService["build"] = null;
  if (raw.build !== undefined) {
    if (typeof raw.build === "string") {
      build = { context: raw.build, dockerfile: null };
    } else if (isRecord(raw.build) && typeof raw.build.context === "string") {
      const dockerfile = typeof raw.build.dockerfile === "string" ? raw.build.dockerfile : null;
      build = { context: raw.build.context, dockerfile };
      for (const key of Object.keys(raw.build)) {
        if (key !== "context" && key !== "dockerfile") {
          issues.push({ path: `${path}.build.${key}`, message: "unknown build key" });
        }
      }
    } else {
      issues.push({ path: `${path}.build`, message: "expected a path or { context, dockerfile }" });
    }
  }
  if (build && (build.context.startsWith("/") || build.context.includes(".."))) {
    issues.push({
      path: `${path}.build.context`,
      message: "the build context must stay inside the repository",
    });
    build = null;
  }
  if (!image && !build) {
    issues.push({ path, message: "a service needs an image or a build" });
    return null;
  }

  let command: string | null = null;
  if (raw.command !== undefined) {
    if (typeof raw.command !== "string") {
      issues.push({ path: `${path}.command`, message: "only the string form is supported" });
    } else {
      command = raw.command;
    }
  }

  const environment: Record<string, string> = {};
  if (raw.environment !== undefined) {
    if (Array.isArray(raw.environment)) {
      for (const entry of raw.environment) {
        if (typeof entry !== "string" || !entry.includes("=")) {
          issues.push({
            path: `${path}.environment`,
            message: "use KEY=value entries, not bare names that inherit the host environment",
          });
          continue;
        }
        const [key, ...rest] = entry.split("=");
        if (key) environment[key] = rest.join("=");
      }
    } else if (isRecord(raw.environment)) {
      for (const [key, value] of Object.entries(raw.environment)) {
        if (value === null || value === undefined) {
          issues.push({
            path: `${path}.environment.${key}`,
            message: "a null value would inherit from the host; write the value out",
          });
          continue;
        }
        if (typeof value === "object") {
          issues.push({ path: `${path}.environment.${key}`, message: "expected a plain value" });
          continue;
        }
        environment[key] = String(value);
      }
    } else {
      issues.push({ path: `${path}.environment`, message: "expected a mapping or a list" });
    }
  }

  const ports: number[] = [];
  const containerPorts: number[] = [];
  if (raw.ports !== undefined) {
    if (!Array.isArray(raw.ports)) {
      issues.push({ path: `${path}.ports`, message: "expected a list of ports" });
    } else {
      for (const [index, entry] of raw.ports.entries()) {
        const port = parsePort(entry, `${path}.ports[${index}]`, issues);
        if (port !== null) {
          ports.push(port.published);
          containerPorts.push(port.container);
        }
      }
      if (ports.length > 1) {
        issues.push({
          path: `${path}.ports`,
          message: "a service publishes one port in this version",
        });
      }
    }
  }

  return {
    name,
    image,
    build,
    command,
    environment,
    dependsOn:
      raw.depends_on === undefined
        ? []
        : parseDependsOn(raw.depends_on, `${path}.depends_on`, issues),
    volumes: raw.volumes === undefined ? [] : parseVolumes(raw.volumes, `${path}.volumes`, issues),
    healthcheck:
      raw.healthcheck === undefined
        ? null
        : parseHealthcheck(raw.healthcheck, `${path}.healthcheck`, issues),
    ports,
    containerPorts,
  };
}

/** Declaration order, then dependencies that have not started yet. */
function orderServices(services: ComposeService[], issues: ComposeIssue[]): string[] {
  const byName = new Map(services.map((service) => [service.name, service]));
  const order: string[] = [];
  const visiting = new Set<string>();
  const done = new Set<string>();

  const visit = (name: string, trail: string[]): void => {
    if (done.has(name)) return;
    if (visiting.has(name)) {
      issues.push({
        path: `services.${name}.depends_on`,
        message: `the services form a cycle: ${[...trail, name].join(" -> ")}`,
      });
      return;
    }
    const service = byName.get(name);
    if (!service) return;
    visiting.add(name);
    for (const dependency of service.dependsOn) visit(dependency.service, [...trail, name]);
    visiting.delete(name);
    done.add(name);
    order.push(name);
  };

  for (const service of services) visit(service.name, []);
  return order;
}

/**
 * Reads the subset of `docker-compose.yml` this panel will run. Anything else is
 * an issue with a path, never a silent skip.
 */
export function parseCompose(text: string): ComposeParseResult {
  const issues: ComposeIssue[] = [];
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    return {
      stack: null,
      issues: [{ path: "", message: error instanceof Error ? error.message : "invalid YAML" }],
    };
  }

  if (!isRecord(raw)) {
    return { stack: null, issues: [{ path: "", message: "the file must be a mapping" }] };
  }
  if (raw.version !== undefined && typeof raw.version !== "string") {
    issues.push({ path: "version", message: "expected a string" });
  }
  if (!isRecord(raw.services)) {
    return {
      stack: null,
      issues: [...issues, { path: "services", message: "services are required" }],
    };
  }

  const services: ComposeService[] = [];
  for (const [name, value] of Object.entries(raw.services)) {
    const service = parseService(name, value, issues);
    if (service) services.push(service);
  }
  if (services.length === 0) {
    issues.push({ path: "services", message: "the stack declares no usable service" });
    return { stack: null, issues };
  }

  const known = new Set(services.map((service) => service.name));
  for (const service of services) {
    for (const dependency of service.dependsOn) {
      if (!known.has(dependency.service)) {
        issues.push({
          path: `services.${service.name}.depends_on.${dependency.service}`,
          message: "there is no such service in this file",
        });
      }
    }
  }

  const entries = services.filter((service) => service.ports.length > 0);
  if (entries.length === 0) {
    issues.push({ path: "services", message: "exactly one service must publish a port" });
  } else if (entries.length > 1) {
    issues.push({
      path: "services",
      message: `only one service can publish a port; ${entries.map((entry) => entry.name).join(" and ")} do`,
    });
  }

  if (issues.length > 0) return { stack: null, issues };

  orderServices(services, issues);
  if (issues.length > 0) return { stack: null, issues };

  return { stack: { services, entry: entries[0]?.name ?? services[0]?.name ?? "" }, issues: [] };
}

function slugOf(slug: string): string {
  const safe = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return safe || "app";
}

/**
 * The Docker volume a named Compose volume becomes. It carries the application
 * id, which is unique on the install, so the data outlives a deployment and no
 * other stack can reach it.
 */
export function composeVolumeName(applicationId: string, name: string): string {
  return `enerthya-app-${applicationId}-${name}`;
}

/**
 * The name earlier releases gave volumes. A slug is only unique inside one
 * environment, so two stacks with the same name shared the volume. Kept to find
 * the data an earlier release wrote.
 */
export function legacyComposeVolumeName(slug: string, name: string): string {
  return `enerthya-${slugOf(slug)}-${name}`;
}

/**
 * Turns a parsed stack into the names the worker creates. Networks are scoped to
 * the deployment so the previous stack keeps serving during a swap. Volumes stay
 * as the file names them: which Docker volume holds each one depends on what
 * already exists on the host.
 */
export function planStack(
  stack: ComposeStack,
  options: { slug: string; deploymentId: string },
): ComposePlan {
  const slug = slugOf(options.slug);
  const suffix = options.deploymentId.slice(0, 8);
  const volumes = [
    ...new Set(stack.services.flatMap((service) => service.volumes.map((volume) => volume.name))),
  ].sort();

  return {
    network: `enerthya-app-${slug}-${suffix}`,
    volumes,
    containers: stack.services.map((service) => ({
      service: service.name,
      name: `${containerName(options.slug, options.deploymentId)}-${service.name}`,
      entry: service.name === stack.entry,
    })),
    startOrder: orderServices(stack.services, []),
  };
}
