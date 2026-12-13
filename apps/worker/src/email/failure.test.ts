import { render } from "@react-email/render";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { FailureEmail } from "./failure";

async function renderFailure(panelUrl?: string): Promise<string> {
  return render(
    createElement(FailureEmail, {
      title: "Deployment failed",
      subject: "Storefront",
      error: "health check failed after 60s",
      footnote: "deployment 9e66b1a8",
      path: "/deployments/9e66b1a8-1f91-44d0-b56c-ccd9a7921047",
      panelUrl,
    }),
  );
}

describe("FailureEmail", () => {
  it("carries what failed, the error and the footnote", async () => {
    const html = await renderFailure();
    expect(html).toContain("DEPLOYMENT FAILED");
    expect(html).toContain("Storefront");
    expect(html).toContain("health check failed after 60s");
    expect(html).toContain("9e66b1a8");
    expect(html).not.toContain("9e66b1a8-1f91");
  });

  it("links to the page only when the panel origin is known", async () => {
    expect(await renderFailure()).not.toContain("/deployments/");
    expect(await renderFailure("https://panel.example.com/")).toContain(
      "https://panel.example.com/deployments/9e66b1a8-1f91-44d0-b56c-ccd9a7921047",
    );
  });

  it("escapes what the deployment wrote", async () => {
    const html = await render(
      createElement(FailureEmail, {
        title: "Deployment failed",
        subject: "<script>alert(1)</script>",
        error: "boom & <b>",
        footnote: "deployment abc",
        path: "/deployments/abc",
      }),
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
