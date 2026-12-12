import { describe, expect, it } from "vitest";
import { hasHealthcheck, serviceError, serviceStatusLabel } from "@/lib/deployment-services";

describe("serviceStatusLabel", () => {
  it("names every state a service row can hold", () => {
    expect(serviceStatusLabel("pending")).toBe("Waiting");
    expect(serviceStatusLabel("building")).toBe("Building");
    expect(serviceStatusLabel("starting")).toBe("Starting");
    expect(serviceStatusLabel("healthy")).toBe("Ready");
    expect(serviceStatusLabel("failed")).toBe("Failed");
    expect(serviceStatusLabel("stopped")).toBe("Stopped");
  });
});

describe("hasHealthcheck", () => {
  it("is true when the Compose file declared a healthcheck", () => {
    expect(hasHealthcheck({ healthcheckUrl: "http://127.0.0.1:3000/health" })).toBe(true);
  });

  it("is false for a service without one", () => {
    expect(hasHealthcheck({ healthcheckUrl: null })).toBe(false);
  });
});

describe("serviceError", () => {
  it("returns the recorded error", () => {
    expect(serviceError({ error: "The container exited with code 1." })).toBe(
      "The container exited with code 1.",
    );
  });

  it("trims the text the worker wrote", () => {
    expect(serviceError({ error: "  port is already allocated  " })).toBe(
      "port is already allocated",
    );
  });

  it("treats a blank error as no error", () => {
    expect(serviceError({ error: "   " })).toBeNull();
    expect(serviceError({ error: null })).toBeNull();
  });
});
