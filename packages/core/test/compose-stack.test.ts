import { describe, expect, it } from "vitest";
import {
  composeVolumeName,
  legacyComposeVolumeName,
  parseCompose,
  planStack,
} from "../src/compose";

const validStack = `
services:
  web:
    image: nginx:1.29-alpine
    ports:
      - "8080:80"
    environment:
      GREETING: hello
      PORT: 80
    depends_on:
      cache:
        condition: service_healthy
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1/"]
      interval: 10s
      retries: 5
  cache:
    image: redis:7-alpine
    volumes:
      - redis-data:/data
    healthcheck:
      test: redis-cli ping
`;

describe("parseCompose", () => {
  it("reads a stack and names the single entry service", () => {
    const { stack, issues } = parseCompose(validStack);
    expect(issues).toEqual([]);
    expect(stack?.entry).toBe("web");
    expect(stack?.services.map((service) => service.name)).toEqual(["web", "cache"]);

    const web = stack?.services.find((service) => service.name === "web");
    expect(web?.ports).toEqual([8080]);
    expect(web?.containerPorts).toEqual([80]);
    expect(web?.environment).toEqual({ GREETING: "hello", PORT: "80" });
    expect(web?.dependsOn).toEqual([{ service: "cache", healthy: true }]);
    expect(web?.healthcheck?.intervalSeconds).toBe(10);
    expect(web?.healthcheck?.retries).toBe(5);

    const cache = stack?.services.find((service) => service.name === "cache");
    expect(cache?.volumes).toEqual([{ name: "redis-data", target: "/data" }]);
    expect(cache?.healthcheck).toEqual({
      test: ["CMD-SHELL", "redis-cli ping"],
      intervalSeconds: 30,
      timeoutSeconds: 30,
      retries: 3,
      startPeriodSeconds: 0,
    });
  });

  it("rejects host paths, because the panel owns the volumes", () => {
    const { stack, issues } = parseCompose(`
services:
  web:
    image: nginx
    ports: ["80:80"]
    volumes:
      - ./site:/usr/share/nginx/html
`);
    expect(stack).toBeNull();
    expect(issues[0]?.message).toContain("host paths cannot be mounted");
  });

  it("names the Compose keys it will not honour", () => {
    const { issues } = parseCompose(`
services:
  web:
    image: nginx
    ports: ["80:80"]
    deploy:
      replicas: 2
    env_file: .env
    profiles: [prod]
`);
    const paths = issues.map((issue) => issue.path).sort();
    expect(paths).toEqual([
      "services.web.deploy",
      "services.web.env_file",
      "services.web.profiles",
    ]);
  });

  it("refuses a build context that leaves the repository", () => {
    const { issues } = parseCompose(`
services:
  web:
    build:
      context: ../shared
    ports: ["80:80"]
`);
    expect(issues[0]?.path).toBe("services.web.build.context");
  });

  it("wants exactly one published port", () => {
    const none = parseCompose(`
services:
  web:
    image: nginx
`);
    expect(none.issues[0]?.message).toBe("exactly one service must publish a port");

    const two = parseCompose(`
services:
  web:
    image: nginx
    ports: ["80:80"]
  admin:
    image: nginx
    ports: ["81:80"]
`);
    expect(two.issues[0]?.message).toContain("only one service can publish a port");
  });

  it("rejects a dependency that is not in the file", () => {
    const { issues } = parseCompose(`
services:
  web:
    image: nginx
    ports: ["80:80"]
    depends_on: [db]
`);
    expect(issues[0]?.path).toBe("services.web.depends_on.db");
  });

  it("detects a dependency cycle", () => {
    const { stack, issues } = parseCompose(`
services:
  web:
    image: nginx
    ports: ["80:80"]
    depends_on: [work]
  work:
    image: alpine
    depends_on: [web]
`);
    expect(stack).toBeNull();
    expect(issues[0]?.message).toContain("cycle");
  });

  it("rejects a bare environment name, which would inherit the host", () => {
    const { issues } = parseCompose(`
services:
  web:
    image: nginx
    ports: ["80:80"]
    environment:
      - PATH
`);
    expect(issues[0]?.message).toContain("KEY=value");
  });

  it("survives a file that is not YAML at all", () => {
    const { stack, issues } = parseCompose("services: [unclosed");
    expect(stack).toBeNull();
    expect(issues).toHaveLength(1);
  });
});

describe("composeVolumeName", () => {
  it("separates two applications that share a slug", () => {
    expect(composeVolumeName("app-prod", "data")).toBe("enerthya-app-app-prod-data");
    expect(composeVolumeName("app-prod", "data")).not.toBe(
      composeVolumeName("app-staging", "data"),
    );
    expect(legacyComposeVolumeName("Acme Store", "data")).toBe("enerthya-acme-store-data");
  });
});

describe("planStack", () => {
  it("scopes the network to the deployment and lists the volumes the file names", () => {
    const { stack } = parseCompose(validStack);
    if (!stack) throw new Error("the fixture must parse");

    const plan = planStack(stack, { slug: "Acme Store", deploymentId: "0f1e2d3c4b5a" });
    expect(plan.network).toBe("enerthya-app-acme-store-0f1e2d3c");
    expect(plan.volumes).toEqual(["redis-data"]);
    expect(plan.containers).toEqual([
      { service: "web", name: expect.stringContaining("-web"), entry: true },
      { service: "cache", name: expect.stringContaining("-cache"), entry: false },
    ]);
    expect(plan.startOrder).toEqual(["cache", "web"]);
  });

  it("starts a service after the ones it declares", () => {
    const { stack } = parseCompose(`
services:
  web:
    image: nginx
    ports: ["80:80"]
    depends_on: [api]
  api:
    image: node:24-alpine
    depends_on: [cache]
  cache:
    image: redis:7-alpine
`);
    if (!stack) throw new Error("the fixture must parse");
    const plan = planStack(stack, { slug: "shop", deploymentId: "abcdef12" });
    expect(plan.startOrder).toEqual(["cache", "api", "web"]);
  });
});
