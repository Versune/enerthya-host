import { roleAtLeast } from "@enerthya/core/roles";
import { currentOrganization } from "@/lib/current-org";
import { addStorageProvider, listStorageProviders } from "@/lib/storage-providers";
import { firstIssue } from "@/lib/validation/auth";
import { storageProviderSchema } from "@/lib/validation/storage-provider";

export const dynamic = "force-dynamic";

export async function GET() {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot read storage providers" }, { status: 403 });
  }
  return Response.json({ providers: await listStorageProviders(context.organization.id) });
}

export async function POST(request: Request) {
  const context = await currentOrganization();
  if (!context) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (!roleAtLeast(context.role, "admin")) {
    return Response.json({ error: "Your role cannot add storage providers" }, { status: 403 });
  }

  const parsed = storageProviderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: firstIssue(parsed.error) }, { status: 400 });

  try {
    await addStorageProvider(context.organization.id, parsed.data);
  } catch {
    return Response.json(
      { error: "A storage provider with that name already exists." },
      { status: 409 },
    );
  }
  return Response.json({ name: parsed.data.name }, { status: 201 });
}
