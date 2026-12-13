import { askForPanelBackup, panelBackupAccess } from "@/lib/panel-backups";

export const dynamic = "force-dynamic";

export async function POST() {
  const access = await panelBackupAccess();
  if (access === "anonymous") return Response.json({ error: "Not signed in" }, { status: 401 });
  if (access === "forbidden") {
    return Response.json(
      { error: "Only the account that set up this install can back it up" },
      { status: 403 },
    );
  }
  if (!(await askForPanelBackup())) {
    return Response.json({ error: "A backup is already on its way." }, { status: 409 });
  }
  return Response.json({ queued: true }, { status: 202 });
}
