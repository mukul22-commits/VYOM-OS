/* Security-testing assessments — deterministic, input-driven evaluation
   functions. They NEVER attack anything: they evaluate configuration and
   data the operator supplies (HTTP header snapshots, TLS configs, cloud
   configs, scan output text). Results feed the verification stage of the
   cyber pipeline. */

export interface AssessmentFinding {
  id: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  title: string;
  detail: string;
  remediation?: string;
}

export interface AssessmentResult {
  ok: boolean;
  verified: boolean;
  target: string;
  findings: AssessmentFinding[];
  summary: string;
}

const SEVERITY_ORDER: Record<AssessmentFinding["severity"], number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export function summarizeFindings(findings: AssessmentFinding[]): string {
  const counts = new Map<string, number>();
  for (const f of findings) counts.set(f.severity, (counts.get(f.severity) ?? 0) + 1);
  const order: AssessmentFinding["severity"][] = ["critical", "high", "medium", "low", "info"];
  return order.filter((s) => counts.has(s)).map((s) => `${counts.get(s)} ${s}`).join(", ") || "no findings";
}

/** Assess a captured set of HTTP response headers (e.g. from a scan fixture). */
export function assessHttpHeaders(headers: Record<string, string>, target: string): AssessmentResult {
  const findings: AssessmentFinding[] = [];
  const add = (severity: AssessmentFinding["severity"], title: string, detail: string, remediation?: string) =>
    findings.push({ id: `hdr-${findings.length + 1}`, severity, title, detail, remediation });

  const missing = (name: string) => !Object.keys(headers).some((k) => k.toLowerCase() === name.toLowerCase());
  if (missing("content-security-policy")) add("high", "Missing Content-Security-Policy", "No CSP header detected; XSS mitigation absent.", "Add a restrictive CSP header.");
  if (missing("x-frame-options") && missing("frame-ancestors")) add("medium", "Clickjacking protection missing", "No X-Frame-Options or frame-ancestors CSP directive.", "Add X-Frame-Options: DENY or a frame-ancestors directive.");
  if (missing("strict-transport-security")) add("medium", "Missing HSTS", "No Strict-Transport-Security header.", "Add HSTS with a long max-age.");
  if (missing("x-content-type-options")) add("low", "Missing X-Content-Type-Options", "Sniffing protection absent.", "Add X-Content-Type-Options: nosniff.");
  if (headers["server"]?.toLowerCase().includes("apache") && !headers["server-version-hidden"]) {
    add("low", "Server banner disclosed", "Server header reveals the platform.", "Obfuscate or remove the Server header.");
  }

  return {
    ok: true,
    verified: true,
    target,
    findings,
    summary: summarizeFindings(findings),
  };
}

/** Assess a TLS configuration object (e.g. from an openssl/sslyze-style fixture). */
export function assessTlsConfig(
  config: { protocol: string; ciphers: string[]; certExpiryDays?: number },
  target: string
): AssessmentResult {
  const findings: AssessmentFinding[] = [];
  const add = (severity: AssessmentFinding["severity"], title: string, detail: string, remediation?: string) =>
    findings.push({ id: `tls-${findings.length + 1}`, severity, title, detail, remediation });

  if (/sslv3|tls1[01]/i.test(config.protocol)) {
    add("critical", "Legacy protocol enabled", `Protocol ${config.protocol} is deprecated.`, "Disable SSLv3/TLS 1.0/1.1.");
  }
  const weak = config.ciphers.filter((c) => /RC4|DES|3DES|MD5|CBC/i.test(c));
  if (weak.length > 0) {
    add("high", "Weak ciphers enabled", `Ciphers: ${weak.join(", ")}.`, "Remove weak ciphers.");
  }
  if (config.certExpiryDays !== undefined && config.certExpiryDays < 30) {
    add("medium", "Certificate expiring soon", `${config.certExpiryDays} days left.`, "Renew the certificate.");
  }
  if (findings.length === 0) {
    add("info", "No TLS issues found", "Protocol and ciphers are acceptable.");
  }
  return { ok: true, verified: true, target, findings, summary: summarizeFindings(findings) };
}

/** Assess a cloud configuration (e.g. a service account / bucket fixture). */
export function assessCloudConfig(
  config: { buckets: { name: string; public: boolean }[]; mfaEnabled?: boolean; passwordPolicy?: { minLength: number } },
  target: string
): AssessmentResult {
  const findings: AssessmentFinding[] = [];
  const add = (severity: AssessmentFinding["severity"], title: string, detail: string, remediation?: string) =>
    findings.push({ id: `cloud-${findings.length + 1}`, severity, title, detail, remediation });

  for (const bucket of config.buckets) {
    if (bucket.public) add("critical", `Public bucket: ${bucket.name}`, "Object storage is publicly readable.", "Apply private ACLs.");
  }
  if (config.mfaEnabled === false) add("high", "MFA disabled", "No multi-factor authentication on the account.", "Enable MFA.");
  if (config.passwordPolicy && config.passwordPolicy.minLength < 12) {
    add("medium", "Weak password policy", `Minimum length ${config.passwordPolicy.minLength}.`, "Raise minimum to 12+.");
  }
  return { ok: true, verified: true, target, findings, summary: summarizeFindings(findings) };
}

/** Assess configuration drift: keys present in the baseline but missing now. */
export function assessConfigBaseline(
  baseline: Record<string, string>,
  current: Record<string, string>,
  target: string
): AssessmentResult {
  const findings: AssessmentFinding[] = [];
  const add = (severity: AssessmentFinding["severity"], title: string, detail: string, remediation?: string) =>
    findings.push({ id: `cfg-${findings.length + 1}`, severity, title, detail, remediation });

  for (const [key, expected] of Object.entries(baseline)) {
    const actual = current[key];
    if (actual === undefined) {
      add("high", `Missing setting: ${key}`, `Expected '${expected}', absent from current config.`, `Restore ${key}.`);
    } else if (actual !== expected) {
      add("medium", `Drifted setting: ${key}`, `Expected '${expected}', found '${actual}'.`, `Reconcile ${key}.`);
    }
  }
  return { ok: true, verified: true, target, findings, summary: summarizeFindings(findings) };
}

/** Parse a structured port-scan fixture (e.g. nmap -oG output) — input only. */
export function parsePortScan(output: string, target: string): AssessmentResult {
  const findings: AssessmentFinding[] = [];
  const lines = output.split("\n").filter((l) => /open/.test(l) || /Ports:/.test(l));
  for (const line of lines) {
    const ports = (line.match(/\d+\/open\/tcp/g) ?? []).map((p) => p.split("/")[0]);
    if (ports.length > 0) {
      findings.push({
        id: `scan-${findings.length + 1}`,
        severity: "info",
        title: `Open TCP ports: ${ports.join(", ")}`,
        detail: line.slice(0, 160),
      });
    }
  }
  if (findings.length === 0) {
    findings.push({ id: "scan-0", severity: "info", title: "No open ports in fixture", detail: "Provided scan output shows no open TCP ports." });
  }
  return { ok: true, verified: true, target, findings, summary: summarizeFindings(findings) };
}

/** Remediation verification — does the current config actually fix the issue? */
export function verifyRemediation(
  issue: AssessmentFinding,
  current: Record<string, string>,
  checks: Record<string, (v: string | undefined) => boolean>
): { fixed: boolean; detail: string } {
  const key = issue.id.startsWith("hdr-") ? issue.title.toLowerCase() : issue.title.toLowerCase();
  for (const [name, check] of Object.entries(checks)) {
    if (key.includes(name.toLowerCase())) {
      const fixed = check(current[name]);
      return { fixed, detail: fixed ? "remediation verified" : "remediation not yet applied" };
    }
  }
  return { fixed: false, detail: "no verification check mapped to this issue" };
}

export { SEVERITY_ORDER };