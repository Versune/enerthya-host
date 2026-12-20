import { describe, expect, it } from "vitest";
import { deploymentHistoryQuery, deploymentHistorySearch } from "@/lib/deployment-history";

describe("deployment history filters", () => {
  it("round-trips the server filter and keeps the other parameters", () => {
    const parsed = deploymentHistorySearch.parse({
      server: "srv_1",
      application: "app_1",
      page: "2",
    });

    expect(parsed.server).toBe("srv_1");
    const query = deploymentHistoryQuery(parsed);
    expect(query).toContain("server=srv_1");
    expect(query).toContain("application=app_1");
    expect(query).toContain("page=2");
    expect(deploymentHistoryQuery({ ...parsed, page: 1 })).not.toContain("page=");
  });
});
