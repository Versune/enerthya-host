import { beforeEach, describe, expect, it, vi } from "vitest";

const connectRuntime = vi.fn();
const ensureNetwork = vi.fn();
const connectToNetwork = vi.fn();
const removeNetwork = vi.fn();
const hasDatabase = vi.fn();
const environments = vi.fn();

vi.mock("@enerthya/core/runtime", () => ({
  connectRuntime: () => connectRuntime(),
  ensureNetwork: (_client: unknown, name: string) => ensureNetwork(name),
  connectToNetwork: (_client: unknown, network: string, id: string) =>
    connectToNetwork(network, id),
  removeNetwork: (_client: unknown, name: string) => removeNetwork(name),
}));
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  environmentHasDatabase: () => hasDatabase(),
  selectDatabaseEnvironments: () => environments(),
}));

const { applicationNetworks, reconcileEnvironmentNetworks } = await import(
  "../src/environment-network"
);

const listContainers = vi.fn();
const listNetworks = vi.fn();
const client = { listContainers, listNetworks };

describe("environment networks", () => {
  beforeEach(() => {
    connectRuntime.mockReset().mockResolvedValue({ client });
    ensureNetwork.mockReset().mockResolvedValue(undefined);
    connectToNetwork.mockReset().mockResolvedValue(undefined);
    removeNetwork.mockReset().mockResolvedValue(undefined);
    listContainers.mockReset().mockResolvedValue([]);
    listNetworks.mockReset().mockResolvedValue([]);
    environments.mockReset().mockResolvedValue(new Map([["env-1", ["db-1"]]]));
  });

  it("creates a network only for an environment with a database", async () => {
    hasDatabase.mockResolvedValue(false);
    expect(await applicationNetworks(client as never, "env-1")).toEqual([]);
    expect(ensureNetwork).not.toHaveBeenCalled();

    hasDatabase.mockResolvedValue(true);
    expect(await applicationNetworks(client as never, "env-1")).toEqual(["enerthya-env-env-1"]);
  });

  it("connects the environment's containers and nobody else's", async () => {
    listContainers.mockResolvedValue([
      { Id: "app", Labels: { "enerthya.environment": "env-1" } },
      { Id: "db", Labels: { "enerthya.database": "db-1" } },
      {
        Id: "connected",
        Labels: { "enerthya.environment": "env-1" },
        NetworkSettings: { Networks: { "enerthya-env-env-1": {} } },
      },
      { Id: "other-app", Labels: { "enerthya.environment": "env-2" } },
      { Id: "other-db", Labels: { "enerthya.database": "db-2" } },
      { Id: "verify", Labels: { "enerthya.database": "db-1", "enerthya.verification": "b" } },
    ]);

    await reconcileEnvironmentNetworks();

    expect(connectToNetwork.mock.calls).toEqual([
      ["enerthya-env-env-1", "app"],
      ["enerthya-env-env-1", "db"],
    ]);
  });

  it("drops the network of an environment that has no database left", async () => {
    listNetworks.mockResolvedValue([
      { Name: "enerthya-env-env-1", Labels: { "enerthya.environment": "env-1" } },
      { Name: "enerthya-env-gone", Labels: { "enerthya.environment": "gone" } },
    ]);
    await reconcileEnvironmentNetworks();
    expect(removeNetwork.mock.calls).toEqual([["enerthya-env-gone"]]);
  });

  it("keeps going when one environment cannot be connected", async () => {
    environments.mockResolvedValue(
      new Map([
        ["env-1", ["db-1"]],
        ["env-2", ["db-2"]],
      ]),
    );
    ensureNetwork.mockRejectedValueOnce(new Error("no address range left"));
    listContainers.mockResolvedValue([{ Id: "db-2-c", Labels: { "enerthya.database": "db-2" } }]);
    await reconcileEnvironmentNetworks();
    expect(connectToNetwork).toHaveBeenCalledWith("enerthya-env-env-2", "db-2-c");
  });
});
