"use client";

/* Application launcher — lists all VYOM OS apps with their glass card role/work,
   category, and instant open action (opens workspace or focuses card). */

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { MODULES, type ModuleConfig } from "@/modules/registry";
import { useSceneStore } from "@/stores/scene";
import { useShellStore } from "@/stores/shell";
import { useNotificationStore } from "@/stores/notifications";
import { audit } from "@/core/security/audit-log";

export function Launcher() {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return MODULES;
    return MODULES.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.tagline.toLowerCase().includes(q) ||
        m.work.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.id.includes(q)
    );
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
    setCursor(0);
  }, []);

  const launch = (config: ModuleConfig) => {
    const idx = MODULES.indexOf(config);
    if (idx >= 0) {
      useSceneStore.getState().openModule(idx);
    }
    const shell = useShellStore.getState();
    if (config.panel === "module-app") {
      shell.openModuleApp(config.id);
    } else if (config.panel !== "none") {
      shell.openPanel(config.panel);
    } else {
      shell.closePanel();
    }
    audit("launcher", `open:${config.id}`, { ok: true });
    useNotificationStore.getState().push("info", config.name.toUpperCase(), config.work);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      useShellStore.getState().closePanel();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const config = filtered[cursor];
      if (config) launch(config);
    }
  };

  return (
    <div
      className="modal launcher-modal"
      role="dialog"
      aria-modal="true"
      aria-label="All Applications"
      style={{ width: "min(680px, 94vw)" }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="modal-title">
        <span>ALL APPLICATIONS ({MODULES.length})</span>
        <button className="modal-close" onClick={() => useShellStore.getState().closePanel()} title="Close applications" aria-label="Close">
          <X size={14} />
        </button>
      </div>
      <input
        ref={inputRef}
        className="vault-input launcher-search"
        placeholder="Search apps, glass cards, or what they do…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setCursor(0);
        }}
        onKeyDown={onKey}
      />
      <div className="launcher-grid" style={{ maxHeight: "56vh" }} role="listbox" aria-label="Applications">
        {filtered.map((m, i) => (
          <button
            key={m.id}
            role="option"
            aria-selected={i === cursor}
            className={`launcher-item ${i === cursor ? "selected" : ""}`}
            style={{ ["--acc" as string]: m.accent }}
            onMouseEnter={() => setCursor(i)}
            onClick={() => launch(m)}
          >
            <span className="launcher-dot" />
            <span className="launcher-name">{m.name}</span>
            <span className="launcher-tag">{m.work}</span>
            <span className="launcher-key">{m.category.split(" ")[0].toUpperCase()}</span>
          </button>
        ))}
        {filtered.length === 0 && <div className="launcher-empty">no matches</div>}
      </div>
    </div>
  );
}