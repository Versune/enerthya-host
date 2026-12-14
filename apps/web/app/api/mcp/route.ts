import { roleAtLeast } from "@enerthya/core/roles";
import {
  type AuthInfo,
  createMcpHandler,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { holderOfAccessKey } from "@/lib/access-keys";
import { takeTurn } from "@/lib/mcp/rate-limit";
import { createAssistantServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A question is a few hundred bytes; nothing here takes a document. */
const MAX_BODY_BYTES = 64 * 1024;

const holderSchema = z.object({
  organization: z.object({ id: z.string(), name: z.string() }),
  key: z.object({ id: z.string(), name: z.string(), canDeploy: z.boolean() }),
});

const authenticate = requireBearerAuth({
  requiredScopes: ["read"],
  verifier: {
    async verifyAccessToken(key): Promise<AuthInfo> {
      const holder = await holderOfAccessKey(key);
      if (!holder) {
        throw new OAuthError(
          OAuthErrorCode.InvalidToken,
          "This access key is unknown, expired or removed.",
        );
      }
      // Somebody who lost the right to deploy does not keep it in a key.
      const canDeploy = holder.canDeploy && roleAtLeast(holder.role, "admin");
      return {
        // The key has done its work; what goes further is which one it was.
        token: holder.id,
        clientId: holder.id,
        scopes: canDeploy ? ["read", "deploy"] : ["read"],
        expiresAt: Math.floor(holder.expiresAt.getTime() / 1000),
        extra: {
          organization: { id: holder.organizationId, name: holder.organizationName },
          key: { id: holder.id, name: holder.name, canDeploy },
        },
      };
    },
  },
});

const handler = createMcpHandler(
  ({ authInfo }) => {
    const { organization, key } = holderSchema.parse(authInfo?.extra);
    return createAssistantServer(organization, key);
  },
  // Every answer is one JSON body: nothing here changes while it is being read,
  // so there is no reason to hold a connection open.
  { responseMode: "json", maxSubscriptions: 0, maxRequestBodySize: MAX_BODY_BYTES },
);

/**
 * The address an assistant connects to. It is authenticated by an access key
 * alone, never by the session cookie, so a page open in somebody's browser has
 * nothing to borrow here.
 */
export async function POST(request: Request): Promise<Response> {
  const authInfo = await authenticate(request);
  if (authInfo instanceof Response) return authInfo;

  const wait = takeTurn(authInfo.clientId);
  if (wait > 0) {
    return Response.json(
      { error: "Too many requests with this key." },
      { status: 429, headers: { "retry-after": String(wait) } },
    );
  }
  return handler.fetch(request, { authInfo });
}
