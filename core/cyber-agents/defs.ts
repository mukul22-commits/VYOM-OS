/* Cyber agent definitions — nine specialized cybersecurity agents operating
   through AgentOS. Every agent declares identity, role, capabilities,
   permissions, allowed tools, TARGET SCOPE, resource limits, audit identity,
   and approval policy. Agents never bypass the pipeline: their tools verify
   the target scope against the operator-issued grant before any operation. */

import type { AgentConfig } from "@/core/agents/types";
import { withLimits, DEFAULT_POLICY, DEFAULT_APPROVAL_TTL_MS } from "@/core/policies/defaults";
import type { Scope } from "@/core/security/permissions";

export interface CyberAgentProfile {
  /** Role headline (human-readable). */
  role: string;
  /** Capabilities (cyber permission engine) this agent may exercise. */
  capabilities: string[];
  /** Target scope: scope ids the agent may operate in. */
  scopeIds: string[];
  /** Lab scope: labs the agent may operate in (confinement). */
  labIds: string[];
}

export interface CyberAgentDefinition {
  agent: Omit<AgentConfig, "resourceLimits" | "timeoutMs" | "policy">;
  profile: CyberAgentProfile;
  policy: "autonomous" | "suggest-only" | "manual";
  timeoutMs?: number;
}

const CYBER_SCOPE: Scope[] = ["cyber", "session"];

export const CYBER_AGENT_DEFS: CyberAgentDefinition[] = [
  {
    agent: {
      id: "agent.cyber-soc",
      name: "SOC Agent",
      description: "Alert triage, correlation, timelines, and risk assessment for the SOC queue.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.soc-list-alerts", "cyber.soc-timeline", "cyber.soc-correlate", "cyber.soc-hunt", "system.time"],
      auditIdentity: "agent:cyber-soc",
    },
    profile: {
      role: "Security Operations Center analyst",
      capabilities: ["soc.read", "soc.write", "hunt.run"],
      scopeIds: [],
      labIds: [],
    },
    policy: "suggest-only",
  },
  {
    agent: {
      id: "agent.cyber-ti",
      name: "Threat Intelligence Agent",
      description: "Indicator enrichment, correlation, confidence scoring, and campaign/actor mapping.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.ti-enrich", "cyber.ti-ingest-ioc", "cyber.ti-report", "system.time"],
      auditIdentity: "agent:cyber-ti",
    },
    profile: {
      role: "Threat intelligence analyst",
      capabilities: ["ti.enrich"],
      scopeIds: [],
      labIds: [],
    },
    policy: "suggest-only",
  },
  {
    agent: {
      id: "agent.cyber-dfir",
      name: "DFIR Agent",
      description: "Case management, evidence registration with hash verification, timeline and chain-of-custody.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.dfir-create-case", "cyber.dfir-register-evidence", "cyber.dfir-verify-evidence", "cyber.dfir-report", "system.time"],
      auditIdentity: "agent:cyber-dfir",
    },
    profile: {
      role: "Digital forensics and incident response investigator",
      capabilities: ["dfir.write", "report.write"],
      scopeIds: [],
      labIds: [],
    },
    policy: "manual",
  },
  {
    agent: {
      id: "agent.cyber-vm",
      name: "Vulnerability Management Agent",
      description: "Configuration assessments, remediation verification, and scan-fixture analysis.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.assess-config", "cyber.verify-remediation", "cyber.parse-scan", "system.time"],
      auditIdentity: "agent:cyber-vm",
    },
    profile: {
      role: "Vulnerability management engineer",
      capabilities: ["vm.assess"],
      scopeIds: [],
      labIds: [],
    },
    policy: "suggest-only",
  },
  {
    agent: {
      id: "agent.cyber-detection",
      name: "Detection Engineering Agent",
      description: "Hunting queries, correlation runs, and detection rule operations over ingested logs.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.soc-correlate", "cyber.soc-hunt", "cyber.soc-list-alerts", "system.time"],
      auditIdentity: "agent:cyber-detection",
    },
    profile: {
      role: "Detection engineer",
      capabilities: ["hunt.run", "soc.read", "soc.write"],
      scopeIds: [],
      labIds: [],
    },
    policy: "suggest-only",
  },
  {
    agent: {
      id: "agent.cyber-malware",
      name: "Malware Analysis Assistant",
      description: "Indicator classification, hash verification, and enrichment for suspicious artifacts.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.ti-enrich", "cyber.dfir-verify-evidence", "system.time"],
      auditIdentity: "agent:cyber-malware",
    },
    profile: {
      role: "Malware analysis assistant",
      capabilities: ["ti.enrich", "dfir.write"],
      scopeIds: [],
      labIds: [],
    },
    policy: "manual",
  },
  {
    agent: {
      id: "agent.cyber-cloud",
      name: "Cloud Security Agent",
      description: "Cloud configuration assessments and indicator enrichment for cloud exposures.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.assess-cloud", "cyber.ti-enrich", "system.time"],
      auditIdentity: "agent:cyber-cloud",
    },
    profile: {
      role: "Cloud security engineer",
      capabilities: ["cloud.assess", "ti.enrich"],
      scopeIds: [],
      labIds: [],
    },
    policy: "suggest-only",
  },
  {
    agent: {
      id: "agent.cyber-assessment",
      name: "Security Assessment Agent",
      description: "HTTP/TLS assessments and scan-fixture analysis — authorized targets and controlled environments only.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.assess-http", "cyber.assess-tls", "cyber.parse-scan", "system.time"],
      auditIdentity: "agent:cyber-assessment",
    },
    profile: {
      role: "Security assessment engineer",
      capabilities: ["web.assess", "network.assess", "lab.run"],
      scopeIds: [],
      labIds: [],
    },
    policy: "manual",
  },
  {
    agent: {
      id: "agent.cyber-report",
      name: "Cyber Report Agent",
      description: "Generates forensic, intelligence, and assessment reports from verified artifacts.",
      permissions: CYBER_SCOPE,
      allowedTools: ["cyber.verify-scope", "cyber.dfir-report", "cyber.ti-report", "cyber.soc-list-alerts", "system.time"],
      auditIdentity: "agent:cyber-report",
    },
    profile: {
      role: "Security reporting analyst",
      capabilities: ["report.write"],
      scopeIds: [],
      labIds: [],
    },
    policy: "manual",
  },
];