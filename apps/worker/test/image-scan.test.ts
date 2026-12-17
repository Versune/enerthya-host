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

vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectImageScanJob: (db: unknown, id: string) => selectJob(db, id),
  updateImageScan: (db: unknown, id: string, patch: unknown) => updateScan(db, id, patch),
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

const { runImageScan } = await import("../src/image-scan");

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
