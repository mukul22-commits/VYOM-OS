/* Developer OS types — the pipeline is
   Repository → Analyzer → Context Builder → AI (Recommendation)
   → Developer Approval → Controlled Tool → Verification.
   The developer OS works only over repositories explicitly added by the
   operator; tools are allowlisted and destructive changes require approval. */

export type RepositoryKind = "workspace" | "project";

export interface RepositoryFile {
  path: string;
  content: string;
}

export interface Repository {
  id: string;
  name: string;
  kind: RepositoryKind;
  description?: string;
  files: RepositoryFile[];
  indexedAt: number | null;
  addedBy: string;
}

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface Diagnostic {
  path: string;
  line: number;
  severity: DiagnosticSeverity;
  code: string;
  message: string;
}

export interface RepoAnalysis {
  repositoryId: string;
  fileCount: number;
  totalLines: number;
  languages: Record<string, number>;
  diagnostics: Diagnostic[];
  modules: string[];
  exports: string[];
  imports: { from: string; to: string }[];
  todoCount: number;
  complexity: Record<string, number>;
}

export interface DeveloperContext {
  repositoryId: string;
  focusPath?: string;
  files: { path: string; lines: number; language: string }[];
  diagnostics: Diagnostic[];
  exports: string[];
  modules: string[];
  imports: { from: string; to: string }[];
  summary: string;
}

export interface Recommendation {
  id: string;
  kind: "test" | "refactor" | "docs" | "security" | "diagnostic" | "structure";
  title: string;
  detail: string;
  priority: "high" | "medium" | "low";
}

export type ChangeKind = "create-file" | "edit-file" | "delete-file" | "apply-diff";

export interface DeveloperChange {
  id: string;
  repoId: string;
  kind: ChangeKind;
  path: string;
  description: string;
  content?: string;
  diff?: string;
  proposedBy: string;
  requestedAt: number;
  status: "pending" | "approved" | "rejected" | "applied" | "failed";
  approvedBy?: string;
  appliedAt?: number;
  verification?: VerificationResult;
}

export interface VerificationResult {
  ok: boolean;
  diagnosticsBefore: number;
  diagnosticsAfter: number;
  message: string;
}

export type ToolKind =
  | "read-file"
  | "list-files"
  | "search"
  | "show-diagnostics"
  | "run-tests"
  | "run-build"
  | "create-file"
  | "edit-file"
  | "delete-file"
  | "apply-diff";

export interface ToolCallResult {
  ok: boolean;
  kind: ToolKind;
  output: string;
  neededApproval: boolean;
  approved: boolean;
}