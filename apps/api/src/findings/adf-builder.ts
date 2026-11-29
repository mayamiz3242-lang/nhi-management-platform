import {
  ENVIRONMENT_LABELS,
  FINDING_TYPE_LABELS,
  IDENTITY_TYPE_LABELS,
  PLATFORM_LABELS,
  SEVERITY_LABELS,
  type CreateFindingRequest,
  type FindingSource,
} from '@identityhub/shared';

export interface AdfNode {
  type: string;
  version?: number;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: { type: string }[];
}

export type FindingContent = Omit<CreateFindingRequest, 'projectKey'>;

const SOURCE_LABELS: Record<FindingSource, string> = {
  user: 'IdentityHub user',
  service_account: 'IdentityHub API (service account)',
  automation: 'IdentityHub automation',
};

const text = (value: string, bold = false): AdfNode => ({
  type: 'text',
  text: value,
  ...(bold ? { marks: [{ type: 'strong' }] } : {}),
});

// Windows clients send \r\n; a stray \r would otherwise end up in the ticket text.
const unixLines = (value: string) => value.replace(/\r\n?/g, '\n');

/** Splits on newlines into text and hardBreak nodes; ADF rejects empty text nodes. */
function paragraph(value: string): AdfNode {
  const content = unixLines(value)
    .split('\n')
    .flatMap((line, i): AdfNode[] => [
      ...(i > 0 ? [{ type: 'hardBreak' }] : []),
      ...(line ? [text(line)] : []),
    ]);
  return { type: 'paragraph', content };
}

const heading = (value: string): AdfNode => ({
  type: 'heading',
  attrs: { level: 3 },
  content: [text(value)],
});

/**
 * The Jira description as ADF (decision J2): who reported it, a "Finding details" table and
 * the free-text notes. User text only ever becomes plain text nodes, so it can't inject markup.
 */
export function buildDescription(
  finding: FindingContent,
  source: FindingSource,
  reporter: string,
): AdfNode {
  const rows: [string, string | undefined][] = [
    ['Severity', SEVERITY_LABELS[finding.severity]],
    ['Finding type', FINDING_TYPE_LABELS[finding.findingType]],
    ['Identity type', IDENTITY_TYPE_LABELS[finding.identityType]],
    ['Identity', finding.identityIdentifier],
    ['Platform', finding.platform && PLATFORM_LABELS[finding.platform]],
    ['Environment', finding.environment && ENVIRONMENT_LABELS[finding.environment]],
    ['Source', SOURCE_LABELS[source]],
  ];
  const table: AdfNode = {
    type: 'table',
    attrs: { isNumberColumnEnabled: false, layout: 'default' },
    content: rows
      .filter((row): row is [string, string] => Boolean(row[1]))
      .map(([label, value]) => ({
        type: 'tableRow',
        content: [
          { type: 'tableHeader', attrs: {}, content: [paragraph(label)] },
          { type: 'tableCell', attrs: {}, content: [paragraph(value)] },
        ],
      })),
  };
  const notes = unixLines(finding.description ?? '')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);

  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [text('Reported via IdentityHub by '), text(reporter, true)] },
      heading('Finding details'),
      table,
      ...(notes.length > 0 ? [heading('Notes'), ...notes.map(paragraph)] : []),
    ],
  };
}
