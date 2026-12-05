import { NextResponse } from "next/server";
import { getOrRefreshSession } from "../../_lib/session";

export const runtime = "nodejs";

/** GET /api/auth/me — current session state (used by the HUD security chip). */
export async function GET(req: Request) {
  const session = await getOrRefreshSession(req);
  if (!session) return NextResponse.json({ authenticated: false }, { status: 200 });
  return NextResponse.json({
    authenticated: true,
    userId: session.sub,
    scopes: session.scopes,
  });
}
