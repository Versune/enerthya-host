import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const selectJob = vi.fn();
const updateScan = vi.fn(async (_db: unknown, _id: string, _patch: unknown) => undefined);
const connect = vi.fn(async (_id: string | null) => ({ client: fakeClient() }));
const imageExists = vi.fn(async (_client: unknown, _ref: string) => true);
const pullImage = vi.fn(async (_client: unknown, _ref: string) => undefined);
const ensureVolume = vi.fn(async (_client: unknown, _name: string) => undefined);
const stopAndRemove = vi.fn(async (_client: unknown, _id: string) => undefined);
const execCapture = vi.fn();
const selectTarget = vi.fn();
const insertScan = vi.fn();
const enqueueScan = vi.fn();

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectImageScanJob: (db: unknown, id: string) => selectJob(db, id),
  updateImageScan: (db: unknown, id: string, patch: unknown) => updateScan(db, id, patch),
  selectAutoScanTarget: (db: unknown, id: string) => selectTarget(db, id),
  insertImageScan: (db: unknown, values: unknown) => insertScan(db, values),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueImageScanJob: (redisUrl: string, scanId: string) => enqueueScan(redisUrl, scanId),
}));
vi.mock("../src/server-runtime", () => ({
  connectServerById: (id: string | null) => connect(id),
}));
vi.mock("@enerthya/core/runtime", () => ({
  imageExists: (client: unknown, ref: string) => imageExists(client, ref),
  pullImage: (client: unknown, ref: string) => pullImage(client, ref),
  ensureVolume: (client: unknown, name: string) => ensureVolume(client, name),
  stopAndRemove: (client: unknown, id: string) => stopAndRemove(client, id),
  execCapture: (...args: unknown[]) => execCapture(...args),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { enqueueDeploymentScan, runImageScan } = await import("../src/image-scan");

const jsonReport = JSON.stringify({
  Results: [
    {
      Target: "app",
      Vulnerabilities: [
        {
          VulnerabilityID: "CVE-2024-1",
          PkgName: "openssl",
          InstalledVersion: "1.0",
          FixedVersion: "1.1",
          Severity: "HIGH",
          Title: "Fix it",
        },
      ],
    },
  ],
});

const job = {
  id: "scan-1",
  applicationId: "app-1",
  applicationName: "Shop",
  organizationId: "org-1",
  serverId: null,
  imageTag: "enerthya-app-shop:abc",
  status: "queued",
};

function fakeClient() {
  return {
    getImage: () => ({
      inspect: async () => ({}),
      get: async () => Readable.from([Buffer.from("fake-image-tar")]),
    }),
    createContainer: async () => ({
      id: "scan-container",
      start: async () => undefined,
      putArchive: async (stream: AsyncIterable<unknown>) => {
        for await (const chunk of stream) void chunk;
      },
    }),
  };
}

describe("runImageScan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectJob.mockReset().mockResolvedValue(job);
    updateScan.mockReset().mockResolvedValue(undefined);
    selectTarget.mockReset().mockResolvedValue({
      applicationId: "app-1",
      imageTag: "enerthya-app-shop:abc",
      scanOnDeploy: true,
    });
    insertScan.mockReset().mockResolvedValue(undefined);
    enqueueScan.mockReset().mockResolvedValue(undefined);
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    connect.mockReset().mockResolvedValue({ client: fakeClient() });
    imageExists.mockReset().mockResolvedValue(true);
    execCapture.mockReset().mockResolvedValue({ code: 0, output: Buffer.from(jsonReport) });
    stopAndRemove.mockReset().mockResolvedValue(undefined);
  });

  it("scans the exported image with Trivy and stores counts and findings", async () => {
    await runImageScan("scan-1");

    expect(updateScan).toHaveBeenCalledWith(
      expect.anything(),
      "scan-1",
      expect.objectContaining({ status: "running" }),
    );
    expect(execCapture).toHaveBeenCalledWith(
      expect.anything(),
      "scan-container",
      ["sh", "-c", expect.stringContaining("trivy image --input /tmp/image.tar")],
      expect.anything(),
    );
    expect(updateScan).toHaveBeenCalledWith(
      expect.anything(),
      "scan-1",
      expect.objectContaining({
        status: "succeeded",
        high: 1,
        total: 1,
        fixable: 1,
        findings: [expect.objectContaining({ id: "CVE-2024-1", package: "openssl" })],
      }),
    );
    expect(stopAndRemove).toHaveBeenCalledWith(expect.anything(), "scan-container");
  });

  it("records a failure when Trivy cannot run and rethrows", async () => {
    execCapture.mockResolvedValue({ code: 1, output: Buffer.from("db download failed") });
    await expect(runImageScan("scan-1")).rejects.toThrow(/Trivy failed/);
    expect(updateScan).toHaveBeenCalledWith(
      expect.anything(),
      "scan-1",
      expect.objectContaining({
        status: "failed",
        error: expect.stringContaining("db download failed"),
      }),
    );
    expect(stopAndRemove).toHaveBeenCalled();
  });

  it("leaves a scan that is not queued alone", async () => {
    selectJob.mockResolvedValue({ ...job, status: "succeeded" });
    await runImageScan("scan-1");
    expect(connect).not.toHaveBeenCalled();
    expect(updateScan).not.toHaveBeenCalled();
  });
});

describe("enqueueDeploymentScan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectTarget.mockReset().mockResolvedValue({
      applicationId: "app-1",
      imageTag: "enerthya-app-shop:abc",
      scanOnDeploy: true,
    });
    insertScan.mockReset().mockResolvedValue(undefined);
    enqueueScan.mockReset().mockResolvedValue(undefined);
    updateScan.mockReset().mockResolvedValue(undefined);
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
  });

  it("queues a scan for the deployed image when scanOnDeploy is set", async () => {
    const id = await enqueueDeploymentScan({} as never, "dep-1");
    expect(id).toEqual(expect.any(String));
    expect(insertScan).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ applicationId: "app-1", imageTag: "enerthya-app-shop:abc" }),
    );
    expect(enqueueScan).toHaveBeenCalledWith("redis://127.0.0.1:6379", id);
  });

  it("does nothing when scanOnDeploy is off", async () => {
    selectTarget.mockResolvedValue({
      applicationId: "app-1",
      imageTag: "enerthya-app-shop:abc",
      scanOnDeploy: false,
    });
    await expect(enqueueDeploymentScan({} as never, "dep-1")).resolves.toBeNull();
    expect(insertScan).not.toHaveBeenCalled();
  });

  it("records a failed scan when the queue is unreachable", async () => {
    enqueueScan.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(enqueueDeploymentScan({} as never, "dep-1")).resolves.toBeNull();
    expect(updateScan).toHaveBeenCalledWith(
      {},
      expect.any(String),
      expect.objectContaining({
        status: "failed",
        error: expect.stringContaining("could not be queued"),
      }),
    );
  });
});
