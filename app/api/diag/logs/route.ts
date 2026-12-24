import { NextResponse } from "next/server";
import { openSync, readSync, fstatSync, closeSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getOrRefreshSession } from "../../_lib/session";
import { getRateLimitProvider } from "../../_lib/rate-limit";
import { clientBucket } from "../../_lib/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOG_FILE = join(process.cwd(), ".data", "audit.ndjson");
const MAX_READ_BYTES = 256 * 1024;
const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 100;
const ALLOWED_SEVERITIES = new Set(["info", "warn", "critical"]);

const logsRateLimit = getRateLimitProvider(60_000, 120);

export interface ServerLogEntry {
  id: string;
  ts: number;
  severity: "info" | "warn" | "critical";
  source: string;
  action: string;
  ok: boolean;
  detail?: string;
  scope: "server";
}

function cleanText(raw: unknown, maxLen: number): string {
  if (raw === undefined || raw === null) return "";
  return String(raw)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function readTailLines(filePath: string, maxBytes: number): string[] {
  if (!existsSync(filePath)) return [];
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const stat = fstatSync(fd);
    if (!stat.size) return [];
    const readSize = Math.min(stat.size, maxBytes);
    const start = stat.size - readSize;
    const buffer = Buffer.alloc(readSize);
    readSync(fd, buffer, 0, readSize, start);
    const chunk = buffer.toString("utf8");
    const lines = chunk.split(/\r?\n/);
    if (start > 0 && lines.length > 0) {
      lines.shift();
    }
    return lines.filter((line) => line.trim().length > 0);
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore close failure */
      }
    }
  }
}

/**
 * GET /api/diag/logs — authenticated, rate-limited tail of sanitized server
 * audit entries from .data/audit.ndjson for real-time Diagnostics monitoring.
 */
export async function GET(req: Request) {
  if (!logsRateLimit.consume(clientBucket(req)).allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const session = await getOrRefreshSession(req).catch(() => null);
  if (!session) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(rawLimit)))
    : DEFAULT_LIMIT;
  const severityParam = (url.searchParams.get("severity") ?? "").trim().toLowerCase();
  const severityFilter = ALLOWED_SEVERITIES.has(severityParam) ? severityParam : "";
  const sourceFilter = cleanText(url.searchParams.get("source") ?? "", 48).toLowerCase();
  const queryFilter = cleanText(url.searchParams.get("q") ?? "", 80).toLowerCase();

  const lines = readTailLines(LOG_FILE, MAX_READ_BYTES);
  const parsed: ServerLogEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    try {
      const obj = JSON.parse(lines[i]) as Record<string, unknown>;
      const rawTs = obj.ts;
      const tsNum =
        typeof rawTs === "number" && Number.isFinite(rawTs)
          ? rawTs
          : typeof rawTs === "string"
            ? Date.parse(rawTs)
            : NaN;
      if (!Number.isFinite(tsNum)) continue;

      const rawSev = typeof obj.severity === "string" ? obj.severity.toLowerCase() : "";
      const ok = typeof obj.ok === "boolean" ? obj.ok : true;
      const severity: "info" | "warn" | "critical" =
        rawSev === "critical" || rawSev === "warn" || rawSev === "info"
          ? rawSev
          : ok
            ? "info"
            : "critical";

      const source = cleanText(obj.source ?? "system", 48) || "system";
      const action = cleanText(obj.action ?? "event", 80) || "event";
      const detailClean = cleanText(obj.detail, 300);

      if (severityFilter && severity !== severityFilter) continue;
      if (sourceFilter && !source.toLowerCase().includes(sourceFilter)) continue;
      if (queryFilter) {
        const hay = `${source} ${action} ${detailClean}`.toLowerCase();
        if (!hay.includes(queryFilter)) continue;
      }

      parsed.push({
        id: `srv-${tsNum}-${i}`,
        ts: tsNum,
        severity,
        source,
        action,
        ok,
        ...(detailClean ? { detail: detailClean } : {}),
        scope: "server",
      });
    } catch {
      // Skip malformed NDJSON lines safely.
    }
  }

  const total = parsed.length;
  const logs = parsed.slice(-limit);

  return NextResponse.json(
    {
      ok: true,
      logs,
      total,
      capturedAt: Date.now(),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
