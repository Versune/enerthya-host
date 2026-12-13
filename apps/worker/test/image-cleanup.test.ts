import { beforeEach, describe, expect, it, vi } from "vitest";

const deployments = vi.fn();
vi.mock("@enerthya/db", () => ({
  getDb: () => ({}),
  selectDeployedImages: async () => deployments(),
}));
vi.mock("../src/log", () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));
const { removeImages } = await import("../src/image-cleanup");

const asked = vi.fn();
const refuse = new Set<string>();
const client = {
  listImages: async () => [
    { RepoTags: ["enerthya/shop:111111111111"], Labels: { "enerthya.application": "app" } },
    { RepoTags: ["enerthya/shop:222222222222"], Labels: { "enerthya.application": "app" } },
    { RepoTags: null, Labels: null },
  ],
  getImage: (tag: string) => ({
    remove: async (options?: unknown) => {
      asked(tag, options);
      if (refuse.has(tag)) throw new Error("conflict: image is being used by running container");
    },
  }),
} as never;

describe("removeImages", () => {
  beforeEach(() => {
    asked.mockReset();
    refuse.clear();
    deployments.mockReset().mockResolvedValue([]);
  });

  it("goes on when Docker refuses one in use, and never forces it", async () => {
    refuse.add("enerthya/shop:111111111111");
    expect(await removeImages(client, "app", { keep: 0 })).toBe(1);
    expect(asked.mock.calls).toEqual([
      ["enerthya/shop:111111111111", undefined],
      ["enerthya/shop:222222222222", undefined],
    ]);
  });

  it("never fails the deployment it runs after", async () => {
    deployments.mockRejectedValue(new Error("the database is down"));
    await expect(removeImages(client, "app")).resolves.toBe(0);
  });
});
