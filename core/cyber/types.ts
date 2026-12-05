/* VYOM Cybersecurity Core — domain model. The safety architecture is:
     Authorization → Scope Validation → Permission Engine → Tool Execution
     → Logging → Result Verification
   No operation ever runs outside an explicit, operator-issued grant. */

export type TargetKind = "owned" | "lab" | "ctf" | "authorized";

export interface CyberTarget {
  id: string;
  label: string;
  kind: TargetKind;
  /** Hostname/IP/workspace reference — informational; never resolved to an
   *  actionable address by the core itself. */
  host?: string;
}

export interface ScopeDefinition {
  id: string;
  name: string;
  kind: TargetKind;
  description: string;
  targets: CyberTarget[];
  /** Rules of engagement — human-readable, operator-confirmed. */
  rulesOfEngagement: string[];
}

export interface AuthorizationGrant {
  id: string;
  operator: string; // audit identity of the operator
  scopeId: string;
  capabilities: string[];
  grantedAt: number;
  expiresAt: number;
  revoked: boolean;
}

export type ImpactLevel = "low" | "medium" | "high";

export interface CyberOperationDef {
  id: string;
  name: string;
  category: "red" | "blue" | "dfir" | "intel" | "lab" | "report" | "vm";
  impact: ImpactLevel;
  /** Capability required in the operator's grant. */
  requiredCapability: string;
  /** High-impact ops always pass a confirmation gate. */
  requiresConfirmation: boolean;
  /** The ONLY code that may run for this op — structured input, no
   *  free-form commands. */
  execute(input: unknown, ctx: CyberOpContext): Promise<CyberOpOutput> | CyberOpOutput;
}

export interface CyberOpContext {
  operator: string;
  grant: AuthorizationGrant;
  scope: ScopeDefinition;
  signal: AbortSignal;
  audit: (action: string, opts: { ok?: boolean; detail?: string }) => void;
}

export interface CyberOpOutput {
  ok: boolean;
  /** Verification result — independent check that the op did what it claimed. */
  verified: boolean;
  data?: unknown;
  error?: string;
}

export interface CyberOpRequest {
  op: string;
  targetId: string;
  input?: unknown;
  operator: string;
  /** Operator's grant id — required for the authorization stage. */
  grantId?: string;
  /** Required for high-impact ops; the caller must pass the user's grant. */
  confirmation?: boolean;
}

export interface CyberOpResult {
  ok: boolean;
  op: string;
  targetId: string;
  stage: "authorization" | "scope" | "permission" | "confirmation" | "execution" | "verification";
  verified?: boolean;
  output?: unknown;
  error?: string;
  auditedAt: number;
}

export type CyberDeniedReason =
  | "unknown-operation"
  | "no-grant"
  | "grant-expired"
  | "grant-revoked"
  | "target-out-of-scope"
  | "capability-denied"
  | "confirmation-required"
  | "lab-confinement";