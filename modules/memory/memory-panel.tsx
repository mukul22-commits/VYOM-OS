"use client";

/* Memory panel — inspect, filter, approve, inline-edit, delete, disable and
   export long-term memory. Pending (conversation-derived) entries are listed
   first so the user always has explicit control over what becomes permanent. */

import { useEffect, useMemo, useState } from "react";
import { useMemoryStore } from "@/stores/memory";
import { memoryOS, type MemoryEntry } from "@/core/memory";
import { audit } from "@/core/security/audit-log";
import { useShellStore } from "@/stores/shell";

function download(name: string, content: string): void {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function MemoryPanel() {
  const entries = useMemoryStore((s) => s.entries);
  const settings = useMemoryStore((s) => s.settings);
  const refresh = useMemoryStore((s) => s.refresh);
  const approve = useMemoryStore((s) => s.approve);
  const deleteEntry = useMemoryStore((s) => s.deleteEntry);
  const setEnabled = useMemoryStore((s) => s.setEnabled);
  const closePanel = useShellStore((s) => s.closePanel);

  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSummary, setEditSummary] = useState("");
  const [editContent, setEditContent] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<string[]>([]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const kinds = useMemo(() => {
    const unique = Array.from(new Set(entries.map((e) => e.kind))).sort();
    return ["all", ...unique];
  }, [entries]);

  const filtered = useMemo(() => {
    if (kindFilter === "all") return entries;
    return entries.filter((e) => e.kind === kindFilter);
  }, [entries, kindFilter]);

  const pending = filtered.filter((e) => !e.approved);
  const stored = filtered.filter((e) => e.approved);

  const startEdit = (e: MemoryEntry) => {
    setEditingId(e.id);
    setEditSummary(e.summary ?? "");
    setEditContent(e.content);
  };

  const saveEdit = async (id: string) => {
    await memoryOS.edit(id, {
      summary: editSummary.trim() || undefined,
      content: editContent.trim(),
    });
    audit("memory", "ui:edit", { ok: true, detail: id });
    setEditingId(null);
    await refresh();
  };

  const runQuery = async () => {
    const result = await memoryOS.retrieve(query, {
      permitted: settings?.enabled ?? true,
      ...(kindFilter !== "all" ? { kind: kindFilter as MemoryEntry["kind"] } : {}),
    });
    setResults(
      result.results.length === 0
        ? [result.reason ?? "No matching memory."]
        : result.results.map(
            (r) =>
              `[${r.entry.kind} · ${r.entry.source.ref} · ${Math.round(r.confidence * 100)}%] ${r.entry.summary ?? r.entry.content.slice(0, 120)}`
          )
    );
    audit("memory", "ui:query", { ok: true, detail: query.slice(0, 60) });
  };

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Memory & Knowledge</div>

      <div className="personal-input-row">
        <input
          className="personal-input"
          placeholder="search approved memory…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void runQuery()}
        />
        <button className="action-btn tiny" onClick={() => void runQuery()}>
          QUERY
        </button>
        <button
          className={`action-btn tiny ${settings?.enabled ? "" : "muted"}`}
          onClick={() => void setEnabled(!settings?.enabled)}
          title={settings?.enabled ? "Disable memory" : "Enable memory"}
        >
          {settings?.enabled ? "MEMORY ON" : "MEMORY OFF"}
        </button>
      </div>

      {kinds.length > 1 && (
        <div className="diag-filter-group" role="tablist" aria-label="Filter memory by kind" style={{ marginBottom: 6 }}>
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kindFilter === k}
              className={`action-btn tiny ${kindFilter === k ? "selected" : ""}`}
              onClick={() => setKindFilter(k)}
            >
              {k.toUpperCase()}
            </button>
          ))}
        </div>
      )}

      {results.length > 0 && (
        <div className="personal-card">
          <div className="personal-card-title">Retrieval results</div>
          {results.map((r, i) => (
            <div key={i} className="personal-line dim">
              {r}
            </div>
          ))}
        </div>
      )}

      {settings && (
        <div className="personal-card">
          <div className="personal-card-title">
            Retention <span className="personal-row-meta dim">encrypted at rest when vault is unlocked</span>
          </div>
          <div className="personal-input-row">
            <button
              className="action-btn tiny"
              onClick={() => void memoryOS.applyRetention().then(() => refresh())}
              title="Prune entries beyond the retention policy"
            >
              PRUNE NOW
            </button>
            <button
              className="action-btn tiny"
              onClick={() => void memoryOS.export().then((raw) => download("vyom-memory.json", raw))}
            >
              EXPORT
            </button>
          </div>
          <div className="personal-line dim">
            Retention: {settings.retentionDays === null ? "keep forever" : `${settings.retentionDays} days`} ·{" "}
            {settings.maxEntries} max entries · auto-approve sources: {settings.autoApproveSources ? "on" : "off"}
          </div>
        </div>
      )}

      {pending.length > 0 && (
        <div className="personal-col">
          <div className="settings-group-label">Pending approval ({pending.length}) — conversations never become memory silently</div>
          {pending.map((e) => (
            <div key={e.id} className="personal-card">
              <div className="personal-card-title">
                {e.kind} <span className="personal-row-meta dim">{e.source.ref}</span>
              </div>
              <div className="personal-line">{e.summary ?? e.content.slice(0, 160)}</div>
              <div className="personal-input-row">
                <button className="approval-grant" onClick={() => void approve(e.id, true)}>
                  APPROVE
                </button>
                <button className="approval-deny" onClick={() => void deleteEntry(e.id)}>
                  DISCARD
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="settings-group-label">Stored memory ({stored.length})</div>
      {stored.length === 0 && <div className="personal-line dim">Nothing stored yet.</div>}
      {stored.map((e) => (
        <div key={e.id} className="personal-card">
          <div className="personal-card-title">
            {e.kind} <span className="personal-row-meta dim">{e.source.ref}</span>
            <span className="personal-row-meta dim"> · {Math.round(e.confidence * 100)}% · {e.encrypted ? "encrypted" : "local"}</span>
          </div>
          {editingId === e.id ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
              <input
                className="personal-input"
                aria-label="Edit memory summary"
                placeholder="Summary (optional)"
                value={editSummary}
                onChange={(e) => setEditSummary(e.target.value)}
              />
              <textarea
                className="personal-input soc-log-input"
                aria-label="Edit memory content"
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
              />
              <div className="personal-input-row">
                <button type="button" className="approval-grant" onClick={() => void saveEdit(e.id)}>
                  SAVE
                </button>
                <button type="button" className="action-btn tiny" onClick={() => setEditingId(null)}>
                  CANCEL
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="personal-line">{e.summary ?? e.content.slice(0, 160)}</div>
              {confirmId === e.id ? (
                <div className="personal-input-row">
                  <button className="approval-deny" onClick={() => setConfirmId(null)}>
                    KEEP
                  </button>
                  <button
                    className="approval-grant"
                    onClick={() => {
                      void deleteEntry(e.id);
                      setConfirmId(null);
                    }}
                  >
                    DELETE
                  </button>
                </div>
              ) : (
                <div className="personal-input-row">
                  <button type="button" className="action-btn tiny" onClick={() => startEdit(e)}>
                    EDIT
                  </button>
                  <button className="approval-deny" onClick={() => setConfirmId(e.id)}>
                    DELETE?
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ))}

      <button className="action-btn tiny" onClick={closePanel}>
        CLOSE
      </button>
    </div>
  );
}