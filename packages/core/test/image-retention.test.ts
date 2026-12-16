import { describe, expect, it } from "vitest";
import {
  type DeployedImage,
  type HostImage,
  imagesToPrune,
  imagesToRemove,
} from "../src/image-retention";

const id = (n: number) => `${String(n).repeat(8)}-aaaa-bbbb-cccc-dddddddddddd`;
const tag = (n: number, service = "") =>
  `enerthya/shop:${id(n).slice(0, 12)}${service && `-${service}`}`;
const deployment = (n: number, status = "running", imageTag: string | null = tag(n)) =>
  ({ deploymentId: id(n), status, imageTag, finishedAt: new Date(n * 1_000) }) as DeployedImage;
const image = (reference: string, application?: string) => ({
  tags: [reference],
  labels: application ? { "enerthya.application": application } : ({} as Record<string, string>),
});

describe("imagesToRemove", () => {
  it("keeps the newest versions that ran, whatever order the rows come in", () => {
    const deployments = [2, 5, 1, 4, 3].map((n) => deployment(n));
    const images = [1, 2, 3, 4, 5].map((n) => image(tag(n)));
    expect(imagesToRemove("app", deployments, images)).toEqual([tag(1), tag(2)]);
  });

  it("removes what a failed deployment built", () => {
    const deployments = [deployment(1), deployment(2, "failed")];
    expect(imagesToRemove("app", deployments, [image(tag(1)), image(tag(2))])).toEqual([tag(2)]);
  });

  it("counts a version once, so going back and forth does not push others out", () => {
    const deployments = [
      deployment(1),
      deployment(2),
      deployment(3),
      deployment(4, "running", tag(3)),
      deployment(5, "running", tag(2)),
    ];
    const images = [1, 2, 3].map((n) => image(tag(n)));
    expect(imagesToRemove("app", deployments, images)).toEqual([]);
  });

  it("keeps what a deployment in flight built or is about to run", () => {
    const deployments = [
      ...[5, 6, 7].map((n) => deployment(n)),
      deployment(8, "building", null),
      deployment(1),
      deployment(9, "queued", tag(1)),
    ];
    const images = [1, 8].map((n) => image(tag(n), "app"));
    expect(imagesToRemove("app", deployments, images)).toEqual([]);
  });

  it("treats every image of a stack as one version", () => {
    const deployments = [1, 2, 3, 4].map((n) => deployment(n, "running", tag(n, "web")));
    const images = [1, 4].flatMap((n) => [image(tag(n, "web")), image(tag(n, "cache"), "app")]);
    expect(imagesToRemove("app", deployments, images)).toEqual([tag(1, "web"), tag(1, "cache")]);
  });

  it("keeps what a rolled back stack built for its other services", () => {
    const deployments = [
      deployment(1, "running", tag(1, "web")),
      deployment(2, "running", tag(2, "web")),
      deployment(3, "running", tag(1, "web")),
    ];
    const images = [image(tag(1, "web")), image(tag(2, "web")), image(tag(3, "cache"), "app")];
    expect(imagesToRemove("app", deployments, images)).toEqual([]);
  });

  it("never names an image the worker did not build", () => {
    const deployments = [
      ...[6, 7, 8].map((n) => deployment(n)),
      deployment(1, "running", "nginx:1.28"),
      // Somebody can point an application at another one's image.
      deployment(2, "running", tag(9)),
    ];
    const images = [
      image("nginx:1.28"),
      image("shop:latest", "app"),
      image(tag(9), "other-app"),
      image("enerthya-host:v1.0.0"),
    ];
    expect(imagesToRemove("app", deployments, images)).toEqual([]);
    expect(imagesToRemove("app", deployments, images, 0)).toEqual([]);
  });

  it("leaves nothing of an application that is removed, with its rows or without", () => {
    const images = [image(tag(1)), image(tag(2), "app"), image(tag(3), "other-app")];
    expect(imagesToRemove("app", [deployment(1), deployment(2)], images, 0)).toEqual([
      tag(1),
      tag(2),
    ]);
    expect(imagesToRemove("app", [], images, 0)).toEqual([tag(2)]);
  });
});

describe("imagesToPrune", () => {
  const NOW = Date.parse("2026-12-16T12:00:00Z");
  const old = (NOW - 25 * 3_600_000) / 1000;
  const young = (NOW - 3_600_000) / 1000;
  const hosted = (
    reference: string,
    application: string | undefined,
    created = old,
    id = `id-${reference}`,
  ): HostImage => ({
    id,
    tags: [reference],
    labels: application ? { "enerthya.application": application } : {},
    created,
  });

  it("names the worker's images of an application that no longer exists, after the grace window", () => {
    const images = [
      hosted(tag(1), "app-gone"),
      hosted(tag(2), "app-gone", young),
      hosted(tag(3), "app-live"),
      hosted(tag(4), undefined),
      hosted("nginx:1.28", "app-gone"),
    ];
    expect(imagesToPrune(new Set(["app-live"]), images, NOW)).toEqual([tag(1)]);
  });

  it("takes a labelled dangling image by id, and never a tag somebody added", () => {
    const dangling: HostImage = {
      id: "sha256:dangling",
      tags: [],
      labels: { "enerthya.application": "app-gone" },
      created: old,
    };
    const retagged: HostImage = { ...hosted("shop:latest", "app-gone"), tags: ["shop:latest"] };
    expect(imagesToPrune(new Set(), [dangling, retagged], NOW)).toEqual(["sha256:dangling"]);
  });

  it("does not guess when the host did not say when the image was created", () => {
    const undated: HostImage[] = [
      {
        id: "i1",
        tags: [tag(1)],
        labels: { "enerthya.application": "app-gone" },
        created: Number.NaN,
      },
    ];
    expect(imagesToPrune(new Set(), undated, NOW)).toEqual([]);
  });
});
