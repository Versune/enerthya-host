import { EXAMPLE_TITLE } from "@enerthya/core/example-deployment";
import { currentOrganization } from "@/lib/current-org";
import { askExampleWorker, readExampleDeployment } from "@/lib/example-deployment";

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const context = await currentOrganization();
  if (!context)
    return new Response("Sign in to preview the example app.", { status: 401, headers });

  const organizationId = context.organization.id;
  if (new URL(request.url).searchParams.get("organization") !== organizationId) {
    return new Response("The active organization changed. Reopen the preview from Overview.", {
      status: 409,
      headers,
    });
  }
  const deployment = await readExampleDeployment(organizationId);
  if (deployment?.status !== "running") {
    return new Response("The example app is not running yet.", { status: 404, headers });
  }

  const reply = await askExampleWorker(organizationId, deployment.id);
  if (reply?.title !== EXAMPLE_TITLE) {
    return new Response(
      "The worker could not reach the NGINX example. Check its deployment logs.",
      {
        status: 503,
        headers,
      },
    );
  }

  return new Response(
    `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${EXAMPLE_TITLE}</title>
<style>
  :root { color-scheme: light dark; font: 16px/1.6 system-ui, sans-serif; }
  main { max-width: 34rem; margin: 12vh auto; padding: 1.5rem; }
  h1 { line-height: 1.2; }
</style>
<main>
  <h1>${EXAMPLE_TITLE}</h1>
  <p>Your Enerthya Host worker received this welcome message from the running example container.</p>
  <p><a href="/">Back to overview</a></p>
</main>
</html>`,
    {
      headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}
