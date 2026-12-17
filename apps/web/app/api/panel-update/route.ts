import { getDb, isInstallOwner } from "@enerthya/db";
import { headers } from "next/headers";
import { getAuth } from "@/lib/auth";
import { checkPanelUpdate } from "@/lib/panel-update";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!(await isInstallOwner(getDb(), session.user.id))) {
    return Response.json(
      { error: "Only the install owner can check for panel updates" },
      { status: 403 },
    );
  }
  const update = await checkPanelUpdate();
  return Response.json({ update }, { headers: { "cache-control": "no-store" } });
}
