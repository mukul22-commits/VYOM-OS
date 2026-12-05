import { NextResponse } from "next/server";
import { getOrRefreshSession } from "../../_lib/session";
import { hydrateServerEnv } from "../../_lib/server-env";
import { getPublicAiConfig } from "@/core/ai/config";

/* Public (non-secret) AI configuration for the settings UI / status chips.
   Never exposes API keys — only which providers exist, whether they are
   configured, model names, and server-enforced limits. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  hydrateServerEnv();
  const session = await getOrRefreshSession(req);
  if (!session) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  return NextResponse.json({ config: getPublicAiConfig() });
}