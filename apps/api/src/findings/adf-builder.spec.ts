import { buildDescription, type AdfNode, type FindingContent } from './adf-builder.js';

const finding: FindingContent = {
  title: 'Stale service account: svc-deploy-prod',
  severity: 'high',
  identityType: 'service_account',
  identityIdentifier: 'svc-deploy-prod',
  findingType: 'stale',
  platform: 'aws',
  environment: 'prod',
  description: 'Last used 143 days ago.\nOwner unknown.\n\nRotate or delete.',
};

const rowsOf = (doc: AdfNode) =>
  doc
    .content!.find((node) => node.type === 'table')!
    .content!.map((row) => row.content!.map((cell) => cell.content![0]!.content![0]!.text));

const texts = (node: AdfNode): string[] =>
  node.type === 'text' ? [node.text!] : (node.content ?? []).flatMap(texts);

describe('buildDescription', () => {
  it('starts with the reporter, in bold', () => {
    const [intro] = buildDescription(finding, 'user', 'alice@identityhub.test').content!;
    expect(intro).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Reported via IdentityHub by ' },
        { type: 'text', text: 'alice@identityhub.test', marks: [{ type: 'strong' }] },
      ],
    });
  });

  it('lists every field in the details table, with readable labels', () => {
    expect(rowsOf(buildDescription(finding, 'service_account', 'service account "ci"'))).toEqual([
      ['Severity', 'High'],
      ['Finding type', 'Stale / unused'],
      ['Identity type', 'Service account'],
      ['Identity', 'svc-deploy-prod'],
      ['Platform', 'AWS'],
      ['Environment', 'Production'],
      ['Source', 'IdentityHub API (service account)'],
    ]);
  });

  it('leaves out rows for optional fields that were not given, and the notes section', () => {
    const minimal = {
      ...finding,
      platform: undefined,
      environment: undefined,
      description: undefined,
    };
    const doc = buildDescription(minimal, 'user', 'alice');
    expect(rowsOf(doc).map(([label]) => label)).not.toContain('Platform');
    expect(rowsOf(doc).map(([label]) => label)).not.toContain('Environment');
    expect(texts(doc)).not.toContain('Notes');
  });

  it('turns notes into paragraphs with line breaks, without empty text nodes', () => {
    const doc = buildDescription(finding, 'user', 'alice');
    const notes = doc.content!.slice(doc.content!.findIndex((n) => texts(n).includes('Notes')) + 1);
    expect(notes).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Last used 143 days ago.' },
          { type: 'hardBreak' },
          { type: 'text', text: 'Owner unknown.' },
        ],
      },
      { type: 'paragraph', content: [{ type: 'text', text: 'Rotate or delete.' }] },
    ]);
    expect(JSON.stringify(doc)).not.toContain('"text":""');
  });

  it('leaves no \\r in the ticket when a Windows client sends \\r\\n', () => {
    const doc = buildDescription(
      { ...finding, description: 'One\r\nTwo\r\n\r\nThree' },
      'user',
      'a',
    );
    expect(texts(doc).some((value) => value.includes('\r'))).toBe(false);
    expect(texts(doc)).toEqual(expect.arrayContaining(['One', 'Two', 'Three']));
  });

  it('keeps markup-looking user text as plain text', () => {
    const markup = '*bold* [link](http://evil) <b>x</b> {code}';
    const doc = buildDescription({ ...finding, description: markup }, 'user', 'a');
    expect(doc.content!.at(-1)).toEqual({
      type: 'paragraph',
      content: [{ type: 'text', text: markup }],
    });
  });
});
