import { currentOrganization } from "@/lib/current-org";
import { searchContainerLogs, searchLogs } from "@/lib/deployment-logs";

export const dynamic = "force-dynamic";

/**
 * Downloads the matches the Logs page is showing, in the same order and with
 * the same 50-match cap. It is a support bundle of search matches, not a full
 * log dump: use a deployment page for one deployment's complete output.
 */
export async function GET(request: Request) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });

  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  const applicationId = (url.searchParams.get("application") ?? "").trim();
  const source = url.searchParams.get("source") === "runtime" ? "runtime" : "deployment";

  const generated = new Date().toISOString();
  const blocks: string[] = [];
  let matchCount = 0;

  if (source === "runtime") {
    const matches = await searchContainerLogs(context.organization.id, { query, applicationId });
    matchCount = matches.length;
    for (const match of matches) {
      blocks.push(
        `${match.at.toISOString()}  ${match.applicationName}  (container)\n${match.snippet}\n`,
      );
    }
  } else {
    const matches = await searchLogs(context.organization.id, { query, applicationId });
    matchCount = matches.length;
    for (const match of matches) {
      const when = (match.startedAt ?? match.createdAt).toISOString();
      blocks.push(
        `${when}  ${match.applicationName}  (deployment ${match.status})\n${match.snippet}\n`,
      );
    }
  }

  const body =
    `Enerthya Host log export\n` +
    `Generated: ${generated}\n` +
    `Source: ${source}\n` +
    `Query: ${query || "(none)"}\n` +
    `Application: ${applicationId || "(all)"}\n` +
    `Matches: ${matchCount} (the search returns at most 50)\n\n` +
    (blocks.length > 0 ? blocks.join("\n") : "No matching log lines.\n");

  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "content-disposition": 'attachment; filename="enerthya-logs.txt"',
      "cache-control": "no-store",
    },
  });
}
