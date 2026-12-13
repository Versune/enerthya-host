import { beforeEach, describe, expect, it, vi } from "vitest";

const listContainers = vi.fn();
const updateDeployments = vi.fn();
const updateDatabases = vi.fn();
const publish = vi.fn();
const missing = vi.fn();
const connect = vi.fn();

vi.mock("@enerthya/core/runtime", () => ({ connectRuntime: () => connect() }));
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  updateDeploymentPorts: (_db: unknown, observed: unknown) => updateDeployments(observed),
  updateDatabasePorts: (_db: unknown, observed: unknown) => updateDatabases(observed),
}));
vi.mock("../src/proxy-server", () => ({
  publishAllRoutes: () => publish(),
  routesAreMissing: () => missing(),
}));

const { followPublishedPorts } = await import("../src/port-sync");

const ports = (port: number) => [{ PrivatePort: 80, PublicPort: port, Type: "tcp" }];

describe("followPublishedPorts", () => {
  beforeEach(() => {
    connect.mockReset().mockResolvedValue({ client: { listContainers } });
    listContainers.mockReset().mockResolvedValue([]);
    updateDeployments.mockReset().mockResolvedValue([]);
    updateDatabases.mockReset().mockResolvedValue([]);
    publish.mockReset().mockResolvedValue(true);
    missing.mockReset().mockResolvedValue(false);
  });

  it("reports the published port of deployments and databases, and of nothing else", async () => {
    listContainers.mockResolvedValue([
      { Id: "c-web", Labels: { "enerthya.deployment": "dep-1" }, Ports: ports(32801) },
      {
        Id: "c-private",
        Labels: { "enerthya.deployment": "dep-2" },
        Ports: [{ PrivatePort: 6379, Type: "tcp" }],
      },
      { Id: "c-db", Labels: { "enerthya.database": "db-1" }, Ports: ports(32802) },
      {
        Id: "c-verify",
        Labels: { "enerthya.database": "db-1", "enerthya.verification": "b-1" },
        Ports: ports(32803),
      },
    ]);

    await followPublishedPorts();

    expect(updateDeployments).toHaveBeenCalledWith([
      { id: "dep-1", containerId: "c-web", port: 32801 },
    ]);
    expect(updateDatabases).toHaveBeenCalledWith([{ id: "db-1", port: 32802 }]);
    expect(publish).not.toHaveBeenCalled();
  });

  it("reloads the routes when a deployment moved, and not for a database", async () => {
    updateDatabases.mockResolvedValueOnce(["db-1"]);
    await followPublishedPorts();
    expect(publish).not.toHaveBeenCalled();

    updateDeployments.mockResolvedValueOnce(["dep-1"]);
    await followPublishedPorts();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("keeps trying until the proxy has the new port", async () => {
    updateDeployments.mockResolvedValueOnce(["dep-1"]);
    publish.mockRejectedValueOnce(new Error("caddy is restarting")).mockResolvedValueOnce(false);

    await expect(followPublishedPorts()).rejects.toThrow("caddy is restarting");
    await followPublishedPorts();
    await followPublishedPorts();
    await followPublishedPorts();
    expect(publish).toHaveBeenCalledTimes(3);
  });

  it("loads the routes again when the proxy restarted without them", async () => {
    missing.mockResolvedValueOnce(true);
    await followPublishedPorts();
    await followPublishedPorts();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("does nothing without a runtime", async () => {
    connect.mockResolvedValue(null);
    await followPublishedPorts();
    expect(updateDeployments).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});
