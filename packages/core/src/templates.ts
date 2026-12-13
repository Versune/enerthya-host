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
