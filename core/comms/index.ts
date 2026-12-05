/* VYOM Communication & AI Receptionist facade. */

export { commsStore, DEFAULT_RECEPTIONIST_POLICY } from "./store";
export {
  evaluateReceptionistPolicy,
  isWithinQuietHours,
  findContactByHandle,
  upsertContact,
  receiveMessage,
  applyTriageOutput,
  authorizeAndSendReply,
  dismissDraft,
  escalateMessage,
  archiveMessage,
  convertMessageToTask,
} from "./receptionist";
export type {
  CommChannel,
  CommFolder,
  CommStatus,
  CommUrgency,
  CommCategory,
  ContactTier,
  ReceptionistMode,
  PersonaTone,
  Contact,
  CommMessage,
  ReceptionistPolicy,
  ReceptionistDecisionKind,
  ReceptionistEvent,
  ReceptionistTriageResult,
  PolicyEvaluation,
} from "./types";
