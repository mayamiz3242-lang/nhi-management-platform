export interface Redacted {
  text: string;
  count: number;
}

interface Rule {
  pattern: RegExp;
  replace: (match: string, ...groups: string[]) => string;
}

const mask = (secret: string) => `${secret.slice(0, 4)}…${secret.slice(-4)}`;

// Order matters: whole private-key blocks first, so the token rules never see their content.
const RULES: Rule[] = [
  {
    // With no END line (a partial paste), everything from the header to the end of the text goes.
    pattern:
      /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|[\s\S]*$)/g,
    replace: () => '[REDACTED PRIVATE KEY]',
  },
  {
    // aws_secret_access_key / SecretAccessKey / secret_access_key, also as a quoted JSON key.
    pattern:
      /((?:aws_)?secret_?access_?key["']?\s*[:=]\s*["']?)[A-Za-z0-9/+=]{40}(?![A-Za-z0-9/+=])/gi,
    replace: (_match, prefix) => `${prefix}[REDACTED]`,
  },
  { pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: mask },
  {
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g,
    replace: mask,
  },
  { pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, replace: mask },
  { pattern: /\bAIza[0-9A-Za-z_-]{35}/g, replace: mask },
  { pattern: /\bATATT[A-Za-z0-9_=-]{20,}/g, replace: mask },
  { pattern: /\bihk_[A-Za-z0-9_-]{20,}/g, replace: mask },
  { pattern: /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, replace: mask },
];

/**
 * Masks known secret formats before text leaves for Jira (decision S5): most become
 * `first4…last4`, private keys and AWS secret keys are replaced entirely. Pattern-based, so
 * it lowers the risk but can't catch every format.
 */
export function redactSecrets(text: string): Redacted {
  let count = 0;
  const redacted = RULES.reduce(
    (current, rule) =>
      current.replace(rule.pattern, (...args: string[]) => {
        count++;
        return rule.replace(...(args as [string, ...string[]]));
      }),
    text,
  );
  return { text: redacted, count };
}
