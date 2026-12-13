import { Readable } from "node:stream";
import { openPanelBackup, panelBackupAccess } from "@/lib/panel-backups";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await panelBackupAccess();
  if (access === "anonymous") return Response.json({ error: "Not signed in" }, { status: 401 });
  if (access === "forbidden") {
    return Response.json(
      { error: "Only the account that set up this install can download its backup" },
      { status: 403 },
    );
  }
  const backup = await openPanelBackup((await params).id);
  if (!backup) {
    return Response.json({ error: "That copy is not stored on this server" }, { status: 404 });
  }
  return new Response(Readable.toWeb(backup.stream) as ReadableStream, {
    headers: {
      "content-type": "application/octet-stream",
      "content-length": String(backup.size),
      "content-disposition": `attachment; filename="${backup.fileName}"`,
      "cache-control": "no-store",
    },
  });
}
