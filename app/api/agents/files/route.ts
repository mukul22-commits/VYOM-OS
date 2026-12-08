import { NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import { getOrRefreshSession, auditServer } from "../../_lib/session";
import { verifySameOrigin } from "../../_lib/origin";
import { getRateLimitProvider } from "../../_lib/rate-limit";
import {
  resolveSandboxedPath,
  realPathInsideRoot,
  defaultFilesRoot,
  FILE_READ_LIMIT_BYTES,
} from "@/core/security/file-sandbox";

/* Sandboxed file API — the only filesystem surface for agents. Read-only,
   session-authenticated, rate limited, path-confined (including symlink
   re-verification). Nothing here ever writes. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimit = getRateLimitProvider(60_000, 60); // 60 ops / min / session

async function auth(req: Request): Promise<NextResponse | { sub: string }> {
  const session = await getOrRefreshSession(req);
  if (!session) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!Array.isArray(session.scopes) || !session.scopes.includes("files")) {
    auditServer("files", "scope-denied", { ok: false });
    return NextResponse.json({ error: "insufficient_scope" }, { status: 403 });
  }
  if (!rateLimit.consume(`session:${session.sub}`).allowed) {
    auditServer("files", "rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  return { sub: session.sub };
}

export async function GET(req: Request) {
  const gate = await auth(req);
  if (!("sub" in gate)) return gate;

  try {
    const root = defaultFilesRoot();
    const entries = await fs.readdir(root, { withFileTypes: true });
    const files = entries
      .filter((e) => !e.isSymbolicLink())
      .map((e) => ({ name: e.name, isDir: e.isDirectory() }))
      .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    auditServer("files", "list", { ok: true, detail: `${files.length} entries` });
    return NextResponse.json({ root: "sandbox://files", files });
  } catch (err) {
    const reason = err instanceof Error ? err.name : "error";
    auditServer("files", "list-failed", { ok: false, detail: reason });
    return NextResponse.json({ error: "files_root_unavailable" }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  const gate = await auth(req);
  if (!("sub" in gate)) return gate;

  const body = (await req.json().catch(() => null)) as { path?: string } | null;
  const requested = body?.path;
  const rootDir = defaultFilesRoot();
  const verdict = resolveSandboxedPath(rootDir, requested);
  if (!verdict.ok) {
    auditServer("files", "path-rejected", { ok: false, detail: verdict.error });
    const status = verdict.error === "outside-root" ? 403 : 400;
    return NextResponse.json(
      { error: verdict.error === "outside-root" ? "outside_sandbox" : "invalid_path" },
      { status }
    );
  }

  try {
    // Anchor realRoot to the canonical sandbox root itself so a symlinked subdirectory cannot escape.
    const realRoot = await fs.realpath(rootDir);
    const realAbs = await fs.realpath(verdict.abs);
    if (!realPathInsideRoot(realRoot, realAbs)) {
      auditServer("files", "symlink-escape-blocked", { ok: false, detail: String(requested) });
      return NextResponse.json({ error: "outside_sandbox" }, { status: 403 });
    }

    const stat = await fs.stat(realAbs);
    if (!stat.isFile()) {
      return NextResponse.json({ error: "not_a_file" }, { status: 400 });
    }
    if (stat.size > FILE_READ_LIMIT_BYTES) {
      return NextResponse.json({ error: "file_too_large" }, { status: 413 });
    }
    const content = await fs.readFile(realAbs, "utf8");
    const safeRel = path.relative(realRoot, realAbs);
    auditServer("files", "read", { ok: true, detail: `${safeRel} (${stat.size} bytes)` });
    return NextResponse.json({ path: safeRel, content, bytes: stat.size });
  } catch {
    auditServer("files", "read-failed", { ok: false, detail: String(requested) });
    return NextResponse.json({ error: "file_not_found" }, { status: 404 });
  }
}