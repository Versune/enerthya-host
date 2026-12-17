/**
 * The service-template catalog. A template is a curated image an operator can
 * turn into a running application without filling the application form: the
 * image, port and health-check path are fixed here, and the panel only asks for
 * the environment and any variables the image needs.
 *
 * Every entry must actually run as the worker starts it — an image with a
 * pinned tag, an HTTP surface that answers 2xx on `healthcheckPath`, and no
 * command-line arguments (the deploy pipeline starts the image's default
 * command). A template that cannot meet that is not listed; a disabled card
 * would be a lie.
 */

export type TemplateVariable = {
  /** The environment variable name the image reads. */
  key: string;
  label: string;
  /** Shown under the field. Explain a default that changes security posture. */
  help?: string;
  /** Refuse to create the application when neither a value nor a default exists. */
  required: boolean;
  /** Render the field as a password input. The stored value stays encrypted. */
  secret?: boolean;
  /** Written when the operator leaves the field empty. */
  defaultValue?: string;
};

export type ServiceTemplate = {
  id: string;
  name: string;
  summary: string;
  description: string;
  /** A pinned image reference: `repository:tag`, never `:latest`. */
  image: string;
  port: number;
  healthcheckPath: string;
  docsUrl: string;
  /** Folders the image writes to, kept in a volume across deployments. */
  dataPaths: readonly string[];
  /** What the operator should know before relying on it. */
  caveat?: string;
  variables: readonly TemplateVariable[];
};

export const SERVICE_TEMPLATES: readonly ServiceTemplate[] = [
  {
    id: "nginx",
    name: "NGINX",
    summary: "Static file server",
    description:
      "The official NGINX image serving its default page on port 80. A working HTTP endpoint for checking the deploy path, DNS and TLS before a real application replaces it.",
    image: "nginx:1.27-alpine",
    port: 80,
    healthcheckPath: "/",
    dataPaths: [],
    docsUrl: "https://hub.docker.com/_/nginx",
    variables: [],
  },
  {
    id: "uptime-kuma",
    name: "Uptime Kuma",
    summary: "Self-hosted uptime monitoring",
    description:
      "Monitors HTTP endpoints, TCP ports and DNS records, and reports from its own dashboard on port 3001.",
    image: "louislam/uptime-kuma:1",
    port: 3001,
    // "/" redirects to the setup or the dashboard, and only a 2xx passes.
    healthcheckPath: "/api/entry-page",
    dataPaths: ["/app/data"],
    docsUrl: "https://github.com/louislam/uptime-kuma/wiki",
    caveat:
      "Its data is kept in a volume across deployments. The panel does not back that volume up.",
    variables: [],
  },
  {
    id: "grafana",
    name: "Grafana",
    summary: "Dashboards and alerting",
    description:
      "Grafana's dashboard server on port 3000, with its own health endpoint at /api/health.",
    image: "grafana/grafana:11.2.0",
    port: 3000,
    healthcheckPath: "/api/health",
    dataPaths: ["/var/lib/grafana"],
    docsUrl: "https://grafana.com/docs/grafana/latest/setup-grafana/installation/docker/",
    caveat:
      "Its data is kept in a volume across deployments. The panel does not back that volume up.",
    variables: [
      {
        key: "GF_SECURITY_ADMIN_USER",
        label: "Admin user",
        required: false,
        defaultValue: "admin",
      },
      {
        key: "GF_SECURITY_ADMIN_PASSWORD",
        label: "Admin password",
        help: "Set it now: the panel stores the value encrypted and never shows it again. Left empty, Grafana keeps its default admin/admin.",
        required: false,
        secret: true,
      },
    ],
  },
  {
    id: "gitea",
    name: "Gitea",
    summary: "Self-hosted Git forge",
    description:
      "A light Git server with issues and pull requests, listening on port 3000 and answering its health endpoint at /api/healthz.",
    image: "gitea/gitea:1.22.6",
    port: 3000,
    healthcheckPath: "/api/healthz",
    dataPaths: ["/data"],
    docsUrl: "https://docs.gitea.com/installation/install-with-docker",
    caveat:
      "Repositories and configuration are kept in a volume across deployments. The panel does not back that volume up.",
    variables: [],
  },
  {
    id: "adminer",
    name: "Adminer",
    summary: "Database management in one PHP file",
    description:
      "A small web interface for PostgreSQL, MySQL, MariaDB and other databases, listening on port 8080.",
    image: "adminer:4.8.1",
    port: 8080,
    healthcheckPath: "/",
    dataPaths: [],
    docsUrl: "https://hub.docker.com/_/adminer",
    variables: [],
  },
  {
    id: "forgejo",
    name: "Forgejo",
    summary: "Community Git forge",
    description:
      "A self-hosted Git forge with issues, pull requests and releases, listening on port 3000 and answering its health endpoint at /api/healthz.",
    image: "codeberg.org/forgejo/forgejo:9",
    port: 3000,
    healthcheckPath: "/api/healthz",
    dataPaths: ["/data"],
    docsUrl: "https://forgejo.org/docs/latest/admin/installation-docker/",
    caveat:
      "Repositories and configuration are kept in a volume across deployments. The panel does not back that volume up.",
    variables: [],
  },
  {
    id: "mailpit",
    name: "Mailpit",
    summary: "Local mail catcher and SMTP server",
    description:
      "Accepts email over SMTP and serves a web inbox for reading it, listening on port 8025.",
    image: "axllent/mailpit:v1.20.5",
    port: 8025,
    healthcheckPath: "/",
    dataPaths: [],
    docsUrl: "https://mailpit.axllent.org/docs/install/docker/",
    variables: [],
  },
  {
    id: "it-tools",
    name: "IT Tools",
    summary: "Developer utilities in the browser",
    description:
      "A collection of developer tools — encoders, converters, generators — served on port 80.",
    image: "corentinth/it-tools:2024.10.22-7ca5933",
    port: 80,
    healthcheckPath: "/",
    dataPaths: [],
    docsUrl: "https://github.com/CorentinTh/it-tools",
    variables: [],
  },
  {
    id: "pgadmin",
    name: "pgAdmin",
    summary: "PostgreSQL administration UI",
    description:
      "A web client for PostgreSQL servers, listening on port 80 and answering its health check at /misc/ping.",
    image: "dpage/pgadmin4:8.14",
    port: 80,
    healthcheckPath: "/misc/ping",
    dataPaths: ["/var/lib/pgadmin"],
    docsUrl: "https://www.pgadmin.org/docs/pgadmin4/latest/container_deployment.html",
    caveat:
      "Saved servers and preferences are kept in a volume across deployments. The panel does not back that volume up.",
    variables: [
      {
        key: "PGADMIN_DEFAULT_EMAIL",
        label: "Admin email",
        required: true,
        defaultValue: "admin@example.com",
      },
      {
        key: "PGADMIN_DEFAULT_PASSWORD",
        label: "Admin password",
        help: "Required on first start. Set it now: the panel stores the value encrypted and never shows it again.",
        required: true,
        secret: true,
      },
    ],
  },
  {
    id: "redisinsight",
    name: "RedisInsight",
    summary: "Redis and Valkey GUI",
    description:
      "A desktop-grade browser for Redis databases, listening on port 5540 with its health endpoint at /api/health.",
    image: "redis/redisinsight:2.64.0",
    port: 5540,
    healthcheckPath: "/api/health",
    dataPaths: ["/data"],
    docsUrl: "https://redis.io/docs/latest/operate/redisinsight/install/",
    caveat:
      "Connection profiles and settings are kept in a volume across deployments. The panel does not back that volume up.",
    variables: [],
  },
  {
    id: "whoami",
    name: "Whoami",
    summary: "HTTP request inspector",
    description:
      "Echoes the request headers and connection details it receives on port 80 — a small target for checking domains, TLS and proxy routing.",
    image: "traefik/whoami:v1.11",
    port: 80,
    healthcheckPath: "/",
    dataPaths: [],
    docsUrl: "https://github.com/traefik/whoami",
    variables: [],
  },
  {
    id: "n8n",
    name: "n8n",
    summary: "Workflow automation",
    description:
      "n8n's editor and workflow runner on port 5678, with its health endpoint at /healthz.",
    image: "n8nio/n8n:1.70.3",
    port: 5678,
    healthcheckPath: "/healthz",
    dataPaths: ["/home/node/.n8n"],
    docsUrl: "https://docs.n8n.io/hosting/installation/docker/",
    caveat:
      "Workflows and the encryption key are kept in a volume across deployments. The panel does not back that volume up.",
    variables: [
      {
        key: "N8N_SECURE_COOKIE",
        label: "Secure cookie",
        help: "Keep false while the panel serves the app over plain HTTP; set true once a TLS domain fronts it.",
        required: false,
        defaultValue: "false",
      },
      {
        key: "GENERIC_TIMEZONE",
        label: "Timezone",
        required: false,
        defaultValue: "UTC",
      },
    ],
  },
];

export function findServiceTemplate(id: string): ServiceTemplate | null {
  return SERVICE_TEMPLATES.find((template) => template.id === id) ?? null;
}

const TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const VARIABLE_KEY = /^[A-Z][A-Z0-9_]{0,64}$/;
const MAX_TEMPLATES = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

/** A tag is a colon after the last slash. `:latest` and a bare name are refused. */
function pinnedImage(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 200 ||
    value.includes(" ")
  ) {
    return false;
  }
  const tagAt = value.lastIndexOf(":");
  const pathAt = value.lastIndexOf("/");
  if (tagAt <= pathAt) return false;
  const tag = value.slice(tagAt + 1);
  return tag.length > 0 && tag !== "latest";
}

function parseVariable(value: unknown): TemplateVariable | null {
  if (!isRecord(value) || typeof value.key !== "string" || !VARIABLE_KEY.test(value.key))
    return null;
  if (!text(value.label, 80) || typeof value.required !== "boolean") return null;
  const variable: TemplateVariable = {
    key: value.key,
    label: value.label,
    required: value.required,
  };
  if (value.help !== undefined) {
    if (typeof value.help !== "string" || value.help.length > 400) return null;
    variable.help = value.help;
  }
  if (value.secret !== undefined) {
    if (typeof value.secret !== "boolean") return null;
    variable.secret = value.secret;
  }
  if (value.defaultValue !== undefined) {
    if (typeof value.defaultValue !== "string" || value.defaultValue.length > 4096) return null;
    variable.defaultValue = value.defaultValue;
  }
  return variable;
}

function parseTemplate(value: unknown): ServiceTemplate | null {
  if (!isRecord(value) || typeof value.id !== "string" || !TEMPLATE_ID.test(value.id)) return null;
  if (!text(value.name, 60) || !text(value.summary, 120) || !text(value.description, 600)) {
    return null;
  }
  if (!pinnedImage(value.image)) return null;
  if (
    typeof value.port !== "number" ||
    !Number.isInteger(value.port) ||
    value.port < 1 ||
    value.port > 65535
  ) {
    return null;
  }
  if (
    typeof value.healthcheckPath !== "string" ||
    !value.healthcheckPath.startsWith("/") ||
    value.healthcheckPath.includes(" ") ||
    value.healthcheckPath.includes("..") ||
    value.healthcheckPath.length > 200
  ) {
    return null;
  }
  if (
    typeof value.docsUrl !== "string" ||
    !value.docsUrl.startsWith("https://") ||
    value.docsUrl.includes(" ") ||
    value.docsUrl.length > 300
  ) {
    return null;
  }
  if (!Array.isArray(value.dataPaths) || value.dataPaths.length > 8) return null;
  const dataPaths: string[] = [];
  for (const path of value.dataPaths) {
    if (
      typeof path !== "string" ||
      !path.startsWith("/") ||
      path.includes("..") ||
      path.length > 200
    ) {
      return null;
    }
    dataPaths.push(path);
  }
  if (!Array.isArray(value.variables) || value.variables.length > 32) return null;
  const variables: TemplateVariable[] = [];
  const keys = new Set<string>();
  for (const entry of value.variables) {
    const variable = parseVariable(entry);
    if (!variable || keys.has(variable.key)) return null;
    keys.add(variable.key);
    variables.push(variable);
  }
  const template: ServiceTemplate = {
    id: value.id,
    name: value.name,
    summary: value.summary,
    description: value.description,
    image: value.image,
    port: value.port,
    healthcheckPath: value.healthcheckPath,
    docsUrl: value.docsUrl,
    dataPaths,
    variables,
  };
  if (value.caveat !== undefined) {
    if (typeof value.caveat !== "string" || value.caveat.length > 400) return null;
    template.caveat = value.caveat;
  }
  return template;
}

/**
 * The document at cdn.enerthya.website/enerthya-host/templates. Null when it is
 * not that document: the caller keeps the catalog shipped with the panel.
 * Fields this type does not declare, such as a command, are dropped.
 */
export function parseServiceCatalog(body: unknown): readonly ServiceTemplate[] | null {
  if (!isRecord(body) || body.version !== 1 || !Array.isArray(body.templates)) return null;
  if (body.templates.length === 0 || body.templates.length > MAX_TEMPLATES) return null;
  const templates: ServiceTemplate[] = [];
  const ids = new Set<string>();
  for (const entry of body.templates) {
    const template = parseTemplate(entry);
    if (!template || ids.has(template.id)) return null;
    ids.add(template.id);
    templates.push(template);
  }
  return templates;
}
