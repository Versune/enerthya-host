import { roleAtLeast } from "@enerthya/core/roles";
import { currentOrganization } from "@/lib/current-org";
import { createApplicationTask, TaskLimitError } from "@/lib/tasks";
import { taskSchema } from "@/lib/validation/task";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot add tasks" }, { status: 403 });
  }

  const parsed = taskSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return Response.json({ error: first?.message ?? "Invalid task" }, { status: 400 });
  }

  const { id } = await params;
  try {
    const taskId = await createApplicationTask(context.organization.id, id, parsed.data);
    return Response.json({ id: taskId }, { status: 201 });
  } catch (error) {
    if (error instanceof TaskLimitError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof Error && error.message === "Application not found") {
      return Response.json({ error: "Application not found" }, { status: 404 });
    }
    throw error;
  }
}
