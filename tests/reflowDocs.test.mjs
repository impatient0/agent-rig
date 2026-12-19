import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reflowMarkdown } from '../scripts/reflow-docs.mjs';

const REFLOW = path.resolve(import.meta.dirname, '../scripts/reflow-docs.mjs');

test('splits a paragraph into one sentence per line and is idempotent', () => {
  const input = '# Heading\n\nFirst sentence here. Second sentence follows!\n';
  const expected = '# Heading\n\nFirst sentence here.\nSecond sentence follows!\n';
  assert.equal(reflowMarkdown(input), expected);
  assert.equal(reflowMarkdown(expected), expected);
});

test('reflowMarkdown skips YAML frontmatter and checks inFence and standalone lines before AGENT-RIG:DOCS markers', () => {
  const withFrontmatterMarker = [
    '---',
    'description: First sentence. Second sentence.',
    '<!-- AGENT-RIG:DOCS:START -->',
    '---',
    '',
    'Body first. Body second.',
    '',
  ].join('\n');
  assert.equal(
    reflowMarkdown(withFrontmatterMarker),
    [
      '---',
      'description: First sentence. Second sentence.',
      '<!-- AGENT-RIG:DOCS:START -->',
      '---',
      '',
      'Body first.',
      'Body second.',
      '',
    ].join('\n'),
  );

  const withFencedMarker = [
    '```markdown',
    '<!-- AGENT-RIG:DOCS:START -->',
    'Fence first. Fence second.',
    '```',
    '',
    'After fence first. After fence second.',
    '',
  ].join('\n');
  assert.equal(
    reflowMarkdown(withFencedMarker),
    [
      '```markdown',
      '<!-- AGENT-RIG:DOCS:START -->',
      'Fence first. Fence second.',
      '```',
      '',
      'After fence first.',
      'After fence second.',
      '',
    ].join('\n'),
  );

  const withRealDocsBlock = [
    'Intro one. Intro two.',
    '',
    '<!-- AGENT-RIG:DOCS:START -->',
    '- [`docs/a.md`](docs/a.md) — First. Second.',
    '<!-- AGENT-RIG:DOCS:END -->',
    '',
    'Outro one. Outro two.',
    '',
  ].join('\n');
  assert.equal(
    reflowMarkdown(withRealDocsBlock),
    [
      'Intro one.',
      'Intro two.',
      '',
      '<!-- AGENT-RIG:DOCS:START -->',
      '- [`docs/a.md`](docs/a.md) — First. Second.',
      '<!-- AGENT-RIG:DOCS:END -->',
      '',
      'Outro one.',
      'Outro two.',
      '',
    ].join('\n'),
  );

  const withLeadingHrOnly = '---\n\nFirst sentence. Second sentence.\n';
  assert.equal(reflowMarkdown(withLeadingHrOnly), '---\n\nFirst sentence.\nSecond sentence.\n');

  const withInlineMarker = 'See `<!-- AGENT-RIG:DOCS:START -->` marker. Next sentence follows.\n';
  assert.equal(
    reflowMarkdown(withInlineMarker),
    'See `<!-- AGENT-RIG:DOCS:START -->` marker.\nNext sentence follows.\n',
  );

  const withTildeFence = [
    '~~~~markdown',
    '~~~',
    '<!-- AGENT-RIG:DOCS:START -->',
    '```',
    'Tilde first. Tilde second.',
    '~~~~',
    '',
    'After tilde first. After tilde second.',
    '',
  ].join('\n');
  assert.equal(
    reflowMarkdown(withTildeFence),
    [
      '~~~~markdown',
      '~~~',
      '<!-- AGENT-RIG:DOCS:START -->',
      '```',
      'Tilde first. Tilde second.',
      '~~~~',
      '',
      'After tilde first.',
      'After tilde second.',
      '',
    ].join('\n'),
  );

  const withFourBacktickFence = [
    '````markdown',
    '```',
    'Nested first. Nested second.',
    '~~~',
    '````',
    '',
    'Outside first. Outside second.',
    '',
  ].join('\n');
  assert.equal(
    reflowMarkdown(withFourBacktickFence),
    [
      '````markdown',
      '```',
      'Nested first. Nested second.',
      '~~~',
      '````',
      '',
      'Outside first.',
      'Outside second.',
      '',
    ].join('\n'),
  );
});

test('reflow-docs CLI --check exits 0 when canonical and non-zero without rewriting when dirty', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-reflow-cli-'));
  try {
    mkdirSync(path.join(dir, 'docs'), { recursive: true });
    writeFileSync(path.join(dir, 'README.md'), '# App\n\nFirst sentence.\nSecond sentence.\n');
    const clean = spawnSync(process.execPath, [REFLOW, dir, '--check'], { encoding: 'utf8' });
    assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
    assert.match(clean.stdout, /all one sentence per line\. OK\./);

    const dirtyPath = path.join(dir, 'docs', 'dirty.md');
    const dirtyContent = '# Dirty\n\nFirst sentence. Second sentence.\n';
    writeFileSync(dirtyPath, dirtyContent);

    const fail = spawnSync(process.execPath, [REFLOW, dir, '--check'], { encoding: 'utf8' });
    assert.notEqual(fail.status, 0);
    assert.match(fail.stderr, /docs\/dirty\.md/);
    assert.equal(readFileSync(dirtyPath, 'utf8'), dirtyContent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
