/* Sync types — operations, conflicts, and transport envelopes. Every op
   carries explicit provenance; the transport is a labeled abstraction. */

import type { DataProvenance } from "../security/provenance";
import type { SyncScope } from "../devices/runtime";

export type SyncOpKind = "put" | "delete";

export interface SyncOp {
  id: string;
  scope: SyncScope;
  key: string;
  op: SyncOpKind;
  value?: string;
  deviceId: string;
  ts: number;
  /** Data provenance — sync never fabricates live data. */
  provenance: DataProvenance;
}

export interface SyncConflict {
  key: string;
  scope: SyncScope;
  winner: SyncOp;
  loser: SyncOp;
  resolvedAt: number;
}

export interface SyncResult {
  accepted: SyncOp[];
  rejected: SyncOp[];
  conflicts: SyncConflict[];
}

export interface SyncEnvelope {
  channel: string;
  payload: string; // encrypted
  nonce: string;
  deviceId: string;
  sessionToken: string;
}

export interface Transport {
  id: string;
  /** LABELED transport identity — loopback is explicitly a local lab channel. */
  label: string;
  send(envelope: SyncEnvelope): Promise<SyncEnvelope>;
}