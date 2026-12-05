"use client";

/* Distributed runtime panel — device registration with scoped sync access,
   authentication (fingerprint + secret), sync/pull over the LAB loopback
   transport, offline queues, conflicts, knowledge facts, and mesh status.
   Honest labeling: the transport is a local lab channel; there is no remote
   execution anywhere in this runtime. */

import { useEffect, useState } from "react";
import { useShellStore } from "@/stores/shell";
import { controlPlane } from "@/core/distributed/control-plane";
import { SYNC_SCOPES, type SyncScope } from "@/core/devices/runtime";
import { loopbackTransport, sealPayload, openPayload, httpTransport, createHttpTransport } from "@/core/sync/engine";
import type { Transport } from "@/core/sync/types";
import { vault } from "@/core/security/vault";
import type { DeviceIdentity } from "@/core/devices/identity";
import type { MeshStatus } from "@/core/distributed/control-plane";

export function DistributedPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [devices, setDevices] = useState<DeviceIdentity[]>([]);
  const [status, setStatus] = useState<MeshStatus | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("laptop");
  const [secret, setSecret] = useState("");
  const [scopes, setScopes] = useState<SyncScope[]>(["events", "settings"]);
  const [token, setToken] = useState<string | null>(null);
  const [relayEndpoint, setRelayEndpoint] = useState("");
  const [relayToken, setRelayToken] = useState("");
  const [activeTransport, setActiveTransport] = useState<Transport | null>(null);
  const [msg, setMsg] = useState("");

  const refresh = () => {
    setDevices(controlPlane.meshStatus().devices);
    setStatus(controlPlane.meshStatus());
  };

  useEffect(() => {
    refresh();
  }, []);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 6000);
  };

  const selected = selectedId ? devices.find((d) => d.id === selectedId) ?? null : null;

  const register = async () => {
    if (!name.trim() || !secret.trim()) {
      flash("device name and secret are required");
      return;
    }
    try {
      const device = await controlPlane.register({ name: name.trim(), kind: kind as DeviceIdentity["kind"], secret, scopes }, "operator");
      setName("");
      setSecret("");
      refresh();
      setSelectedId(device.id);
      flash(`registered ${device.name} (${device.id}) — fingerprint ${device.fingerprint.slice(0, 12)}…`);
    } catch (err) {
      flash(`register failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const authenticate = async () => {
    if (!selected || !secret.trim()) {
      flash("select a device and enter its secret");
      return;
    }
    const session = await controlPlane.authenticate(selected.id, secret, controlPlane.scopes(selected.id));
    if (session) {
      setToken(session.token);
      flash(`authenticated ${selected.name} — session active, scopes: ${session.scopes.join(", ")}`);
    } else {
      setToken(null);
      flash(`authentication denied for ${selected.name} (wrong secret or untrusted device)`);
    }
    refresh();
  };

  const doSync = () => {
    if (!selected || !token) {
      flash("authenticate first");
      return;
    }
    const result = controlPlane.sync(token, [
      { id: `ui-${Date.now()}`, scope: "settings", key: "theme", op: "put", value: "dark", deviceId: selected.id, ts: Date.now(), provenance: "live" },
    ]);
    flash(`sync: accepted=${result.accepted.length} rejected=${result.rejected.length} conflicts=${result.conflicts.length}`);
    refresh();
  };

  const doPull = () => {
    if (!selected || !token) {
      flash("authenticate first");
      return;
    }
    const ops = controlPlane.pull(token);
    flash(`pulled ${ops.length} ops for scopes: ${controlPlane.scopes(selected.id).join(", ")}`);
  };

  const testTransport = async () => {
    try {
      const sealed = await sealPayload("mesh probe", "distributed-panel");
      const opened = await openPayload(sealed.payload, sealed.nonce, "distributed-panel");
      await loopbackTransport.send({
        channel: "vyom-mesh",
        payload: sealed.payload,
        nonce: sealed.nonce,
        deviceId: selected?.id ?? "local",
        sessionToken: token ?? "none",
      });
      flash(`loopback OK — AES-GCM roundtrip "${opened}" via vault key`);
    } catch (err) {
      flash(`transport refused: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const tryHttp = async () => {
    try {
      await httpTransport.send({ channel: "x", payload: "", nonce: "", deviceId: "local", sessionToken: "" });
    } catch (err) {
      flash(`http transport: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const connectRelay = async () => {
    try {
      if (!relayEndpoint.trim() || !relayToken.trim()) throw new Error("endpoint and relay token required");
      const transport = createHttpTransport(relayEndpoint.trim(), relayToken.trim());
      const sealed = await sealPayload("relay probe", "vyom-mesh");
      await transport.send({ channel: "vyom-mesh", payload: sealed.payload, nonce: sealed.nonce, deviceId: selected?.id ?? "local", sessionToken: token ?? "none" });
      setActiveTransport(transport);
      flash(`relay connected: ${transport.label} — probe envelope accepted`);
    } catch (err) {
      setActiveTransport(null);
      flash(`relay connect failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Distributed Runtime</div>
      <div className="personal-line dim">
        Transport: LAB in-memory loopback (vault-encrypted). No remote execution — devices sync granted scopes only.
        Vault is {vault.isUnlocked ? "unlocked" : "LOCKED — sync refused"}.
      </div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-card">
        <div className="personal-card-title">Register device</div>
        <div className="personal-input-row">
          <input className="personal-input" placeholder="device name…" value={name} onChange={(e) => setName(e.target.value)} />
          <select className="personal-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {["desktop", "laptop", "mobile", "tablet", "xr", "server-edge"].map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input className="personal-input" placeholder="pairing secret…" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </div>
        <div className="personal-line dim">
          sync scopes:
          {SYNC_SCOPES.map((s) => (
            <button
              key={s}
              className={`action-btn tiny ${scopes.includes(s) ? "selected" : ""}`}
              onClick={() => setScopes((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="personal-input-row">
          <button className="action-btn tiny" onClick={register}>
            REGISTER
          </button>
          <button className="action-btn tiny" onClick={closePanel}>
            CLOSE
          </button>
        </div>
      </div>

      <div className="settings-group-label">Devices ({devices.length})</div>
      {devices.map((d) => (
        <button
          key={d.id}
          className={`personal-line select-line ${selectedId === d.id ? "selected-line" : ""}`}
          onClick={() => {
            setSelectedId(d.id);
            setToken(null);
          }}
        >
          {d.name} <span className="personal-row-meta dim">{d.kind} · {d.trust} · scopes: {controlPlane.scopes(d.id).join(", ") || "none"}</span>
        </button>
      ))}

      {selected && (
        <div className="personal-card">
          <div className="personal-card-title">
            {selected.name} <span className="personal-row-meta dim">{selected.id} · fp {selected.fingerprint.slice(0, 16)}…</span>
          </div>
          <div className="personal-input-row">
            <input className="personal-input" placeholder="secret to authenticate…" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <button className="action-btn tiny" onClick={authenticate}>
              AUTHENTICATE
            </button>
          </div>
          <div className="personal-input-row">
            <button className="action-btn tiny" onClick={doSync}>
              SYNC OP
            </button>
            <button className="action-btn tiny" onClick={doPull}>
              PULL
            </button>
            <button
              className="action-btn tiny"
              onClick={() => {
                controlPlane.revoke(selected.id, "operator");
                setToken(null);
                refresh();
                flash(`${selected.name} revoked — sessions ended, auth refused`);
              }}
            >
              REVOKE
            </button>
          </div>
          <div className="personal-line dim">
            offline queue: {controlPlane.offline(selected.id).length} pending · session: {token ? "ACTIVE" : "none"}
          </div>
        </div>
      )}

      <div className="settings-group-label">Transport & mesh</div>
      <div className="personal-input-row">
        <button className="action-btn tiny" onClick={testTransport}>
          TEST LOOPBACK
        </button>
        <button className="action-btn tiny" onClick={tryHttp}>
          TRY HTTP
        </button>
      </div>
      <div className="personal-line dim">
        Real relay (tools/vyom-relay.mjs): opaque sealed envelopes only — the relay cannot read them.
        {activeTransport ? ` Active: ${activeTransport.label}` : " No relay connected."}
      </div>
      <div className="personal-input-row">
        <input className="personal-input" placeholder="relay endpoint, e.g. http://localhost:8787" value={relayEndpoint} onChange={(e) => setRelayEndpoint(e.target.value)} />
        <input className="personal-input" placeholder="relay token…" value={relayToken} onChange={(e) => setRelayToken(e.target.value)} />
        <button className="action-btn tiny" onClick={() => void connectRelay()}>
          CONNECT
        </button>
      </div>
      {status && (
        <div className="personal-line dim">
          mesh: {status.devices.length} devices · {status.sessions} active sessions · {status.syncedOps} synced ops · {status.pendingConflicts} conflicts ·{" "}
          {status.knowledgeFacts} facts · capabilities: {controlPlane.capabilities().join(", ")}
        </div>
      )}
    </div>
  );
}
