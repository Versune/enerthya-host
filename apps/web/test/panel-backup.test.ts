import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.fn();
const owner = vi.fn();
const select = vi.fn();
const request = vi.fn();
const notify = vi.fn(async () => undefined);

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ getAuth: () => ({ api: { getSession: () => session() } }) }));
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  isInstallOwner: () => owner(),
  selectPanelBackup: () => select(),
  selectPanelBackups: async () => [],
  requestPanelBackup: () => request(),
  notifyChannel: notify,
}));

const { POST } = await import("@/app/api/panel-backups/route");
const { GET } = await import("@/app/api/panel-backups/[id]/download/route");
const download = (id = "copy-1") =>
  GET(new Request("http://panel.test/"), { params: Promise.resolve({ id }) });

const copy = {
  id: "copy-1",
  status: "succeeded",
  destination: "local",
  storagePath: "/etc/passwd",
  keyFingerprint: "ab12cd34",
  createdAt: new Date("2026-12-13T06:30:00Z"),
};

describe("the panel backup", () => {
  let directory = "";
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "enerthya-panel-"));
    process.env.ENERTHYA_PANEL_BACKUP_DIR = directory;
    await writeFile(join(directory, "copy-1.dump"), "PGDMP content");
    session.mockReset().mockResolvedValue({ user: { id: "user_1" } });
    owner.mockReset().mockResolvedValue(true);
    select.mockReset().mockResolvedValue(copy);
    request.mockReset().mockResolvedValue(true);
    notify.mockClear();
  });
  afterEach(() => rm(directory, { recursive: true, force: true }));

  it("belongs to the account that set up the install, not to an organization's admin", async () => {
    owner.mockResolvedValue(false);
    expect((await POST()).status).toBe(403);
    expect((await download()).status).toBe(403);
    session.mockResolvedValue(null);
    expect((await POST()).status).toBe(401);
    expect((await download()).status).toBe(401);
    expect(request).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  it("downloads the copy itself, whatever path the row carries", async () => {
    const response = await download();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("PGDMP content");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="enerthya-panel-20261213-0630-key-ab12cd34.dump"',
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 404 for a copy that is in a bucket, unfinished or gone", async () => {
    for (const row of [
      { ...copy, destination: "s3" },
      { ...copy, status: "running" },
      { ...copy, id: "gone" },
      null,
    ]) {
      select.mockResolvedValue(row);
      expect((await download()).status).toBe(404);
    }
  });

  it("wakes the worker for a new copy, one at a time", async () => {
    expect((await POST()).status).toBe(202);
    expect(notify).toHaveBeenCalledTimes(1);
    request.mockResolvedValue(false);
    expect((await POST()).status).toBe(409);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
