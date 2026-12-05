import { NextResponse } from "next/server";
import { getOrRefreshSession, issueSession, clearSessionCookie, cookieOptions, sessionCookieNameFor, auditServer } from "../../_lib/session";
import { verifySameOrigin } from "../../_lib/origin";

export const runtime = "nodejs";

/** POST /api/auth/session — silent token refresh (15 min lifetime). */
export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  const session = await getOrRefreshSession(req);
  if (!session) return NextResponse.json({ error: "no_session" }, { status: 401 });

  const token = await issueSession(session.sub, session.scopes);
  const res = NextResponse.json({ refreshed: true });
  res.cookies.set(sessionCookieNameFor(req), token, cookieOptions(token, req));
  return res;
}

/** DELETE /api/auth/session — clear the session cookie and audit it. */
export async function DELETE(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  await clearSessionCookie();
  auditServer("auth", "session-ended", { ok: true });
  return NextResponse.json({ ok: true });
}
