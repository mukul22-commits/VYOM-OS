/* Output validation — redacts credentials and enforces the ACTION contract.
   Pure functions so the tool layer and tests can use them directly. */

const CREDENTIAL_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "api-key", re: /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g },
  { name: "aws-access", re: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    name: "private-key",
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  { name: "card", re: /\b(?:\d[ -]?){13,16}\b/g },
  { name: "bearer", re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/gi },
];

export interface Redaction {
  name: string;
  redacted: number;
}

/** Redact credential-like strings from model output. Reports what was removed. */
export function sanitizeOutput(text: string, report: Redaction[] = []): string {
  let out = text;
  for (const { name, re } of CREDENTIAL_PATTERNS) {
    const hits = text.match(re);
    if (hits?.length) {
      out = out.replace(re, `[redacted:${name}]`);
      report.push({ name, redacted: hits.length });
    }
  }
  return out;
}

/** Strictly reject any other credential-like shape before it can leave the proxy. */
export function containsCredentialLike(text: string): boolean {
  return CREDENTIAL_PATTERNS.some(({ re }) => re.test(text));
}