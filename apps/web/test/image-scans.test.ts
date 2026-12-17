import { beforeEach, describe, expect, it, vi } from "vitest";

const selectImage = vi.fn();
const insertScan = vi.fn();
const updateScan = vi.fn();
const enqueue = vi.fn();

vi.mock("@enerthya/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/db")>()),
  getDb: () => ({}),
  selectLatestDeploymentImage: (...args: unknown[]) => selectImage(...args),
  insertImageScan: (...args: unknown[]) => insertScan(...args),
  updateImageScan: (...args: unknown[]) => updateScan(...args),
  selectImageScans: vi.fn(),
}));
vi.mock("@enerthya/core/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@enerthya/core/queue")>()),
  enqueueImageScanJob: (...args: unknown[]) => enqueue(...args),
}));

const { requestImageScan, ScanUnavailableError } = await import("@/lib/image-scans");
const { QueueUnavailableError } = await import("@/lib/databases");

describe("requestImageScan", () => {
  beforeEach(() => {
    process.env.REDIS_URL = "redis://127.0.0.1:6379";
    selectImage.mockReset().mockResolvedValue("enerthya-app-shop:abc");
    insertScan.mockReset().mockResolvedValue(undefined);
    updateScan.mockReset().mockResolvedValue(undefined);
    enqueue.mockReset().mockResolvedValue(undefined);
  });

  it("refuses when no deployment has produced an image", async () => {
    selectImage.mockResolvedValue(null);
    await expect(requestImageScan("org_1", "app_1")).rejects.toBeInstanceOf(ScanUnavailableError);
    expect(insertScan).not.toHaveBeenCalled();
  });

  it("creates a queued scan for the newest deployment image and enqueues it", async () => {
    const id = await requestImageScan("org_1", "app_1");
    expect(insertScan).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ applicationId: "app_1", imageTag: "enerthya-app-shop:abc" }),
    );
    expect(enqueue).toHaveBeenCalledWith("redis://127.0.0.1:6379", id);
  });

  it("marks the scan failed when the queue cannot be reached", async () => {
    enqueue.mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(requestImageScan("org_1", "app_1")).rejects.toBeInstanceOf(QueueUnavailableError);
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
