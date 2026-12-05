"use client";

/* Developer OS panel — repository workspace, indexing, code search,
   analysis/diagnostics, recommendations, the approval gate for mutations,
   controlled tools, and verification. Pipeline:
   Repository → Analyzer → Context → Recommendation → Approval → Tool → Verify. */

import { useEffect, useState } from "react";
import { useShellStore } from "@/stores/shell";
import { addRepository, listRepositories, getRepository } from "@/core/developer/repository";
import { indexRepository, indexedFiles, languageOf } from "@/core/developer/indexer";
import { searchRepository } from "@/core/developer/search";
import { analyzeRepository } from "@/core/developer/analyzer";
import { generateRecommendations } from "@/core/developer/recommendations";
import { runDeveloperPipeline, executeApprovedChange } from "@/core/developer/pipeline";
import { listChanges, approveChange, rejectChange } from "@/core/developer/approval";
import { runTool } from "@/core/developer/tools";
import type { Repository } from "@/core/developer/types";

export function DeveloperPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [repos, setRepos] = useState<Repository[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [filesText, setFilesText] = useState("");
  const [term, setTerm] = useState("");
  const [instruction, setInstruction] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = () => setRepos(listRepositories());
  useEffect(() => {
    refresh();
  }, []);

  const selected = selectedId ? getRepository(selectedId) ?? null : null;
  const analysis = selected ? analyzeRepository(selected.id) : null;
  const recommendations = selected ? generateRecommendations(selected.id) : [];
  const changes = listChanges().filter((c) => (selected ? c.repoId === selected.id : true));
  const pending = listChanges("pending");

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 6000);
  };

  const createRepo = () => {
    if (!name.trim()) return;
    const files = filesText
      .split(/\n(?=---\s)/)
      .map((block) => {
        const m = /^---\s*(\S+)\s*\n?([\s\S]*)$/.exec(block.trim());
        return m ? { path: m[1], content: m[2] } : null;
      })
      .filter((f): f is { path: string; content: string } => f !== null);
    if (files.length === 0) {
      flash("no files — add at least one '--- path.ext' block");
      return;
    }
    const repo = addRepository({ name: name.trim(), kind: "workspace", files }, "operator");
    indexRepository(repo.id);
    setName("");
    setFilesText("");
    refresh();
    setSelectedId(repo.id);
    flash(`repository ${repo.id} created and indexed (${files.length} files)`);
  };

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Developer OS</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-card">
        <div className="personal-card-title">Repository workspace</div>
        <div className="personal-line dim">
          Only files explicitly added by the operator are visible. No implicit filesystem access; destructive changes require approval.
        </div>
        <input className="personal-input" placeholder="repository name…" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea
          className="personal-input soc-log-input"
          placeholder={'--- src/app.ts\nconsole.log("hi");\n\n--- src/util.ts\nconst x = 1;'}
          value={filesText}
          onChange={(e) => setFilesText(e.target.value)}
        />
        <div className="personal-input-row">
          <button className="action-btn tiny" onClick={createRepo}>
            CREATE + INDEX
          </button>
          <button className="action-btn tiny" onClick={closePanel}>
            CLOSE
          </button>
        </div>
        {repos.length === 0 && <div className="personal-line dim">No repositories yet.</div>}
        {repos.map((r) => (
          <button key={r.id} className={`personal-line select-line ${selectedId === r.id ? "selected-line" : ""}`} onClick={() => setSelectedId(r.id)}>
            {r.name} <span className="personal-row-meta dim">{r.files.length} files · {r.kind}</span>
          </button>
        ))}
      </div>

      {selected && analysis && (
        <>
          <div className="personal-card">
            <div className="personal-card-title">Analysis</div>
            <div className="personal-line dim">
              {analysis.fileCount} files · {analysis.totalLines} lines · {analysis.diagnostics.length} diagnostics · {analysis.todoCount} TODO(s)
            </div>
            <div className="personal-line dim">
              languages: {Object.entries(analysis.languages).map(([l, n]) => `${l}×${n}`).join(", ") || "none"}
            </div>
            <div className="personal-line dim">modules: {analysis.modules.join(", ") || "none"}</div>
            <div className="personal-input-row">
              <input className="personal-input" placeholder="search term…" value={term} onChange={(e) => setTerm(e.target.value)} />
              <button
                className="action-btn tiny"
                onClick={() => {
                  const results = searchRepository({ repoId: selected.id, term });
                  flash(results.length > 0 ? results.slice(0, 8).map((r) => `${r.path}:${r.line} ${r.snippet}`).join("\n") : "no matches");
                }}
              >
                SEARCH
              </button>
            </div>
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Diagnostics ({analysis.diagnostics.length})</div>
            {analysis.diagnostics.length === 0 && <div className="personal-line dim">Clean.</div>}
            {analysis.diagnostics.slice(0, 20).map((d, i) => (
              <div key={i} className="personal-line dim">
                {d.severity} {d.code} {d.path}:{d.line} — {d.message}
              </div>
            ))}
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Recommendations ({recommendations.length})</div>
            {recommendations.length === 0 && <div className="personal-line dim">No recommendations.</div>}
            {recommendations.map((r) => (
              <div key={r.id} className="personal-line dim">
                [{r.priority}] {r.kind.toUpperCase()} — {r.title}: {r.detail}
              </div>
            ))}
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Pipeline (→ approval gate → tool → verify)</div>
            <div className="personal-input-row">
              <input
                className="personal-input"
                placeholder="instruction, e.g. 'add a README', 'add tests'…"
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
              <button
                className="action-btn tiny"
                onClick={() => {
                  const run = runDeveloperPipeline(selected.id, instruction, "operator");
                  flash(
                    run.proposed.length > 0
                      ? `proposed ${run.proposed.length} change(s): ${run.proposed.map((c) => `${c.kind} ${c.path}`).join(", ")}`
                      : `blocked: ${run.blocked.join(" ")}`
                  );
                  refresh();
                }}
              >
                RUN PIPELINE
              </button>
            </div>
            <div className="personal-line dim">pending approvals: {pending.length}</div>
            {changes.map((c) => (
              <div key={c.id} className="personal-line dim">
                {c.status.toUpperCase()} {c.kind} {c.path} — {c.description}
                {c.status === "pending" && (
                  <span className="personal-input-row">
                    <button
                      className="action-btn tiny"
                      onClick={() => {
                        approveChange(c.id, "operator");
                        refresh();
                        flash(`change ${c.id} approved — apply to execute`);
                      }}
                    >
                      APPROVE
                    </button>
                    <button
                      className="action-btn tiny"
                      onClick={() => {
                        rejectChange(c.id, "operator");
                        refresh();
                      }}
                    >
                      REJECT
                    </button>
                  </span>
                )}
                {c.status === "approved" && (
                  <button
                    className="action-btn tiny"
                    onClick={() =>
                      void executeApprovedChange(c.id, "operator").then((r) => {
                        refresh();
                        flash(r.applied ? `applied: ${String(r.verification)}` : "apply failed");
                      })
                    }
                  >
                    APPLY + VERIFY
                  </button>
                )}
                {c.verification && <span className="personal-row-meta dim"> · {c.verification.message}</span>}
              </div>
            ))}
          </div>

          <div className="personal-card">
            <div className="personal-card-title">Controlled tools (allowlist)</div>
            <div className="personal-line dim">
              read-only: read-file, list-files, search, show-diagnostics, run-tests, run-build · mutating (need approval): create-file, edit-file, delete-file, apply-diff
            </div>
            <div className="personal-input-row">
              <button className="action-btn tiny" onClick={() => flash(runTool("list-files", { repoId: selected.id }, "operator").output)}>
                LIST FILES
              </button>
              <button className="action-btn tiny" onClick={() => flash(runTool("show-diagnostics", { repoId: selected.id }, "operator").output)}>
                DIAGNOSTICS
              </button>
              <button className="action-btn tiny" onClick={() => flash(runTool("run-tests", { repoId: selected.id }, "operator").output)}>
                RUN TESTS
              </button>
              <button className="action-btn tiny" onClick={() => flash(runTool("run-build", { repoId: selected.id }, "operator").output)}>
                RUN BUILD
              </button>
              <button className="action-btn tiny" onClick={() => flash(runTool("edit-file", { changeId: "not-approved" }, "operator").output)}>
                TRY UNAPPROVED EDIT
              </button>
            </div>
            <div className="personal-line dim">
              indexed files: {indexedFiles(selected.id).map((f) => `${f.path} (${languageOf(f.path)})`).join(", ")}
            </div>
          </div>
        </>
      )}

      <button className="action-btn tiny" onClick={closePanel}>
        CLOSE
      </button>
    </div>
  );
}