import { CliLoginError, exchangeCliLoginCode } from "@/lib/cli-login";
import { QuotaExceededError } from "@/lib/quota";
import { firstIssue } from "@/lib/validation/auth";
import { cliLoginTokenSchema } from "@/lib/validation/cli-login";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

export async function POST(request: Request) {
  const parsed = cliLoginTokenSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: firstIssue(parsed.error) }, { status: 400, headers: noStore });
  }

  try {
    const key = await exchangeCliLoginCode(parsed.data.code);
    if (!key) {
      return Response.json(
        { error: "This login code is unknown, expired or already used." },
        { status: 401, headers: noStore },
      );
    }
    return Response.json({ key }, { headers: noStore });
  } catch (error) {
    if (error instanceof CliLoginError) {
      return Response.json({ error: error.message }, { status: error.status, headers: noStore });
    }
    if (error instanceof QuotaExceededError) {
      return Response.json({ error: error.message }, { status: 409, headers: noStore });
    }
    throw error;
  }
}
