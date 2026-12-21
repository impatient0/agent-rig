import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  RIG_ROOT,
  initRepo,
  updateRepo,
  runPreCommitHook,
  runCheckDocs,
  installRig,
} from '../bin/rig.mjs';
import {
  MANAGED_DOCS_START,
  MANAGED_DOCS_END,
  parseDocFrontmatter,
  parseAdrStatus,
  isEphemeralDoc,
  buildDocsIndexBlock,
  buildCollectionDocsIndexBlock,
  extractManagedAgentsBlock,
  extractManagedDocsBlock,
  mergeManagedAgentsFile,
} from '../scripts/check-doc-links.mjs';
import { checkEditTarget } from '../hooks/guard-main-checkout-edits.mjs';

const CHECKER = path.resolve(RIG_ROOT, 'scripts/check-doc-links.mjs');

let suiteHome = null;
const originalHome = process.env.HOME;

before(() => {
  suiteHome = mkdtempSync(path.join(tmpdir(), 'rig-docs-index-suite-home-'));
  process.env.HOME = suiteHome;
});

after(() => {
  if (originalHome === undefined) {
    delete process.env.HOME;
  } else {
    process.env.HOME = originalHome;
  }
  if (suiteHome) {
    rmSync(suiteHome, { recursive: true, force: true });
    suiteHome = null;
  }
});

function makeGitRepo(prefix = 'rig-docs-test-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  const git = (...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  return { dir, git, cleanup };
}

test('parseAdrStatus extracts titles and tags correctly across status variants', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'adr-status-'));
  try {
    const f1 = path.join(dir, '0001.md');
    writeFileSync(f1, '# ADR 0001: First Decision\n\n## Status\n\nAccepted.\n');
    assert.deepEqual(parseAdrStatus(f1), {
      title: 'ADR 0001: First Decision',
      rawStatus: 'Accepted.',
      statusTag: null,
    });

    const f2 = path.join(dir, '0002.md');
    writeFileSync(f2, '# ADR 0002: Second Decision\n\n## Status\n\nSuperseded by ADR 0003.\n');
    assert.deepEqual(parseAdrStatus(f2), {
      title: 'ADR 0002: Second Decision',
      rawStatus: 'Superseded by ADR 0003.',
      statusTag: 'Superseded by ADR 0003',
    });

    const f3 = path.join(dir, '0003.md');
    writeFileSync(f3, '# ADR 0003: Linked Superseded\n\n## Status\n\nSuperseded by [ADR 0004](0004-next.md).\n');
    assert.deepEqual(parseAdrStatus(f3), {
      title: 'ADR 0003: Linked Superseded',
      rawStatus: 'Superseded by [ADR 0004](0004-next.md).',
      statusTag: 'Superseded by ADR 0004',
    });

    const f4 = path.join(dir, '0004.md');
    writeFileSync(f4, '# ADR 0004: Deprecated Feature\n\n## Status\n\nDeprecated.\n');
    assert.deepEqual(parseAdrStatus(f4), {
      title: 'ADR 0004: Deprecated Feature',
      rawStatus: 'Deprecated.',
      statusTag: 'Deprecated',
    });

    const f5 = path.join(dir, '0005.md');
    writeFileSync(f5, '# ADR 0005: Proposed RFC\n\n## Status\n\nProposed.\n');
    assert.deepEqual(parseAdrStatus(f5), {
      title: 'ADR 0005: Proposed RFC',
      rawStatus: 'Proposed.',
      statusTag: 'Proposed',
    });

    const fMissing = path.join(dir, 'missing.md');
    assert.equal(parseAdrStatus(fMissing), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isEphemeralDoc recognizes ephemeral paths and markers', () => {
  assert.equal(isEphemeralDoc('docs/epics/epic-1.md', '# Epic 1\n'), true); // check-doc-links:ignore
  assert.equal(isEphemeralDoc('docs/design/mockup.md', '---\nephemeral: true\n---\n# Mockup\n'), true); // check-doc-links:ignore
  assert.equal(isEphemeralDoc('docs/temp.md', '<!-- ephemeral -->\n# Temp\n'), true); // check-doc-links:ignore
  assert.equal(isEphemeralDoc('docs/cleanup.md', '# Cleanup\nDelete this file when slice 3 is merged.\n'), true); // check-doc-links:ignore
  assert.equal(isEphemeralDoc('docs/backlog.md', '# Backlog\n'), false);
  assert.equal(isEphemeralDoc('docs/adr/0001-init.md', '# ADR 0001\n'), false); // check-doc-links:ignore
  // Body horizontal rules surrounding text mentioning ephemeral: true must not trigger frontmatter detection
  assert.equal(
    isEphemeralDoc('docs/guide.md', '# Guide\n\n---\n\nAdd `ephemeral: true` in frontmatter.\n\n---\n'), // check-doc-links:ignore
    false,
  );
  assert.equal(
    isEphemeralDoc('docs/guide.md', '# Guide\n\n---\nephemeral: true\n---\n'), // check-doc-links:ignore
    false,
  );
  assert.equal(
    isEphemeralDoc('docs/temp-crlf.md', '\uFEFF---\r\nephemeral: true\r\n---\r\n# Temp\r\n'), // check-doc-links:ignore
    true,
  );
});

test('parseDocFrontmatter preserves True/False-prefixed unquoted strings and only coerces exact booleans', () => {
  const fm = [
    '---',
    'description: True story about caching in distributed systems.',
    'summary: False positive rate dropped after tuning.',
    'flag_slug: true-ish',
    'other_slug: false-alarm',
    'collection: true',
    'ephemeral: False',
    'bool_true_comment: true # keep enabled',
    'bool_false_comment: false # disable here',
    'bool_upper_tab_comment: TRUE\t# uppercase',
    'hash_no_space: true#not-a-comment',
    'quoted_true: "true"',
    "quoted_false: 'false'",
    '---',
    '# Title',
  ].join('\n');

  assert.deepEqual(parseDocFrontmatter(fm), {
    description: 'True story about caching in distributed systems.',
    summary: 'False positive rate dropped after tuning.',
    flag_slug: 'true-ish',
    other_slug: 'false-alarm',
    collection: true,
    ephemeral: false,
    bool_true_comment: true,
    bool_false_comment: false,
    bool_upper_tab_comment: true,
    hash_no_space: 'true#not-a-comment',
    quoted_true: 'true',
    quoted_false: 'false',
  });
});

test('extractManagedAgentsBlock and extractManagedDocsBlock match standalone lines outside fenced code blocks', () => {
  const inlineAndFencedAgents = [
    'Inline `<!-- AGENT-RIG:START -->` and `<!-- AGENT-RIG:END -->` must be ignored.',
    '~~~~markdown',
    '<!-- AGENT-RIG:START -->',
    'fake inside tilde fence',
    '```',
    '<!-- AGENT-RIG:END -->',
    '~~~~',
    '<!-- AGENT-RIG:START -->',
    'real rules',
    '```markdown',
    '<!-- AGENT-RIG:END -->',
    '```',
    '<!-- AGENT-RIG:END -->',
    'tail',
  ].join('\n');
  const agentsRes = extractManagedAgentsBlock(inlineAndFencedAgents);
  assert.equal(agentsRes.hasBlock, true);
  assert.equal(
    agentsRes.block,
    [
      '<!-- AGENT-RIG:START -->',
      'real rules',
      '```markdown',
      '<!-- AGENT-RIG:END -->',
      '```',
      '<!-- AGENT-RIG:END -->',
    ].join('\n'),
  );
  assert.equal(agentsRes.before + agentsRes.block + agentsRes.after, inlineAndFencedAgents);

  const inlineAndFencedDocs = [
    'See `<!-- AGENT-RIG:DOCS:START -->` inline.',
    '````markdown',
    '```',
    '<!-- AGENT-RIG:DOCS:START -->',
    'fake docs',
    '<!-- AGENT-RIG:DOCS:END -->',
    '````',
    '<!-- AGENT-RIG:DOCS:START -->\r',
    'real docs\r',
    '<!-- AGENT-RIG:DOCS:END -->',
  ].join('\n');
  const docsRes = extractManagedDocsBlock(inlineAndFencedDocs);
  assert.equal(docsRes.hasBlock, true);
  assert.equal(
    docsRes.block,
    '<!-- AGENT-RIG:DOCS:START -->\r\nreal docs\r\n<!-- AGENT-RIG:DOCS:END -->',
  );
  assert.equal(docsRes.before + docsRes.block + docsRes.after, inlineAndFencedDocs);

  // Only inline or fenced markers -> no block found
  const onlyFake = 'Inline `<!-- AGENT-RIG:START -->` `<!-- AGENT-RIG:END -->`\n~~~\n<!-- AGENT-RIG:DOCS:START -->\n<!-- AGENT-RIG:DOCS:END -->\n~~~\n';
  assert.equal(extractManagedAgentsBlock(onlyFake).hasBlock, false);
  assert.equal(extractManagedDocsBlock(onlyFake).hasBlock, false);
});

test('extractManagedAgentsBlock and extractManagedDocsBlock skip leading YAML frontmatter', () => {
  const withFrontmatter = [
    '---',
    'description: Example frontmatter',
    '<!-- AGENT-RIG:START -->',
    'fake rules in frontmatter',
    '<!-- AGENT-RIG:END -->',
    '<!-- AGENT-RIG:DOCS:START -->',
    'fake docs in frontmatter',
    '<!-- AGENT-RIG:DOCS:END -->',
    '```',
    '---',
    '',
    '<!-- AGENT-RIG:START -->',
    'real rules',
    '<!-- AGENT-RIG:END -->',
    '',
    '<!-- AGENT-RIG:DOCS:START -->',
    'real docs',
    '<!-- AGENT-RIG:DOCS:END -->',
    '',
  ].join('\n');

  const agentsRes = extractManagedAgentsBlock(withFrontmatter);
  assert.equal(agentsRes.hasBlock, true);
  assert.equal(agentsRes.block, '<!-- AGENT-RIG:START -->\nreal rules\n<!-- AGENT-RIG:END -->');
  assert.equal(agentsRes.before + agentsRes.block + agentsRes.after, withFrontmatter);

  const docsRes = extractManagedDocsBlock(withFrontmatter);
  assert.equal(docsRes.hasBlock, true);
  assert.equal(docsRes.block, '<!-- AGENT-RIG:DOCS:START -->\nreal docs\n<!-- AGENT-RIG:DOCS:END -->');
  assert.equal(docsRes.before + docsRes.block + docsRes.after, withFrontmatter);

  // Only markers inside leading YAML frontmatter -> no block found
  const fmOnly = [
    '---',
    '<!-- AGENT-RIG:START -->',
    'fake rules',
    '<!-- AGENT-RIG:END -->',
    '<!-- AGENT-RIG:DOCS:START -->',
    'fake docs',
    '<!-- AGENT-RIG:DOCS:END -->',
    '---',
    '',
    '# Body',
    '',
  ].join('\n');
  assert.equal(extractManagedAgentsBlock(fmOnly).hasBlock, false);
  assert.equal(extractManagedDocsBlock(fmOnly).hasBlock, false);

  // UTF-8 BOM + CRLF frontmatter preserves exact slicing offsets
  const bomCrlf = [
    '\uFEFF---',
    '<!-- AGENT-RIG:DOCS:START -->',
    'fake docs',
    '<!-- AGENT-RIG:DOCS:END -->',
    '---',
    '',
    '<!-- AGENT-RIG:DOCS:START -->',
    'real docs',
    '<!-- AGENT-RIG:DOCS:END -->',
    '',
  ].join('\r\n');
  const bomRes = extractManagedDocsBlock(bomCrlf);
  assert.equal(bomRes.hasBlock, true);
  assert.equal(bomRes.block, '<!-- AGENT-RIG:DOCS:START -->\r\nreal docs\r\n<!-- AGENT-RIG:DOCS:END -->');
  assert.equal(bomRes.before + bomRes.block + bomRes.after, bomCrlf);

  // Body horizontal rules are not mistaken for frontmatter
  const bodyHrs = [
    '# Header',
    '',
    '---',
    '<!-- AGENT-RIG:DOCS:START -->',
    'real docs between hrs',
    '<!-- AGENT-RIG:DOCS:END -->',
    '---',
    '',
  ].join('\n');
  const hrRes = extractManagedDocsBlock(bodyHrs);
  assert.equal(hrRes.hasBlock, true);
  assert.equal(hrRes.block, '<!-- AGENT-RIG:DOCS:START -->\nreal docs between hrs\n<!-- AGENT-RIG:DOCS:END -->');
  assert.equal(hrRes.before + hrRes.block + hrRes.after, bodyHrs);

  // mergeManagedAgentsFile preserves fake marker lines inside YAML frontmatter intact
  const fmPrefix = [
    '---',
    '<!-- AGENT-RIG:DOCS:START -->',
    'fake docs in frontmatter',
    '<!-- AGENT-RIG:DOCS:END -->',
    '---',
  ].join('\n');
  const mergedInput = `${fmPrefix}\n\n<!-- AGENT-RIG:START -->\nRules\n<!-- AGENT-RIG:END -->\n\n# Context\n`;
  const mergedOut = mergeManagedAgentsFile(
    mergedInput,
    '<!-- AGENT-RIG:START -->\nUpdated Rules\n<!-- AGENT-RIG:END -->',
    '',
    '<!-- AGENT-RIG:DOCS:START -->\nUpdated Docs\n<!-- AGENT-RIG:DOCS:END -->',
  );
  assert.equal(
    mergedOut,
    `${fmPrefix}\n\n<!-- AGENT-RIG:START -->\nUpdated Rules\n<!-- AGENT-RIG:END -->\n\n<!-- AGENT-RIG:DOCS:START -->\nUpdated Docs\n<!-- AGENT-RIG:DOCS:END -->\n\n# Context\n`,
  );
});

test('buildDocsIndexBlock scans docs and adrs and formats documentation index', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'build-docs-index-'));
  try {
    assert.equal(buildDocsIndexBlock(dir), '');

    mkdirSync(path.join(dir, 'docs', 'adr'), { recursive: true });
    mkdirSync(path.join(dir, 'docs', 'epics'), { recursive: true });

    writeFileSync(path.join(dir, 'docs', 'backlog.md'), '# Backlog\n');
    writeFileSync(path.join(dir, 'docs', 'field-notes.md'), '# Field Notes\n');
    writeFileSync(path.join(dir, 'docs', 'epics', 'epic-1.md'), '# Epic 1\nDelete this file when done.\n');
    writeFileSync(
      path.join(dir, 'docs', 'adr', '0001-setup.md'),
      '# ADR 0001: Setup\n\n## Status\n\nSuperseded by ADR 0002.\n',
    );
    writeFileSync(path.join(dir, 'docs', 'adr', '0002-migrate.md'), '# ADR 0002: Migrate\n\n## Status\n\nAccepted.\n');

    const block = buildDocsIndexBlock(dir);
    assert.ok(block.includes(MANAGED_DOCS_START));
    assert.ok(block.includes(MANAGED_DOCS_END));
    assert.ok(block.includes('## Documentation Index'));
    assert.ok(block.includes('- [`docs/backlog.md`](docs/backlog.md) — Backlog'));
    assert.ok(block.includes('- [`docs/field-notes.md`](docs/field-notes.md) — Field Notes'));
    assert.ok(block.includes('- [`docs/adr/0001-setup.md`](docs/adr/0001-setup.md) — ADR 0001: Setup (Superseded by ADR 0002)'));
    assert.ok(block.includes('- [`docs/adr/0002-migrate.md`](docs/adr/0002-migrate.md) — ADR 0002: Migrate'));
    assert.equal(block.includes('docs/epics/epic-1.md'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mergeManagedAgentsFile merges rules, docs index, and user project context in canonical order', () => {
  const rules = '<!-- AGENT-RIG:START -->\nRules\n<!-- AGENT-RIG:END -->';
  const docs = '<!-- AGENT-RIG:DOCS:START -->\nDocs Index\n<!-- AGENT-RIG:DOCS:END -->';
  const ctx = '# Project Context\n\nCustom user context.';

  // Fresh merge
  const fresh = mergeManagedAgentsFile('', rules, ctx, docs);
  assert.equal(fresh, `${rules}\n\n${docs}\n\n${ctx}\n`);

  // Update both blocks while preserving user context
  const newRules = '<!-- AGENT-RIG:START -->\nUpdated Rules\n<!-- AGENT-RIG:END -->';
  const newDocs = '<!-- AGENT-RIG:DOCS:START -->\nUpdated Docs Index\n<!-- AGENT-RIG:DOCS:END -->';
  const updated = mergeManagedAgentsFile(fresh, newRules, '', newDocs);
  assert.equal(updated, `${newRules}\n\n${newDocs}\n\n${ctx}\n`);

  // Omitting docsIndexBlock preserves existing docs block
  const preserved = mergeManagedAgentsFile(updated, rules);
  assert.equal(preserved, `${rules}\n\n${newDocs}\n\n${ctx}\n`);

  // Passing empty string removes docs block
  const removed = mergeManagedAgentsFile(updated, rules, '', '');
  assert.equal(removed, `${rules}\n\n${ctx}\n`);
});

test('mergeManagedAgentsFile emits preamble above AGENT-RIG:START exactly once', () => {
  const preamble = '<!-- File header -->';
  const rules = '<!-- AGENT-RIG:START -->\nRules\n<!-- AGENT-RIG:END -->';
  const newRules = '<!-- AGENT-RIG:START -->\nUpdated Rules\n<!-- AGENT-RIG:END -->';
  const docs = '<!-- AGENT-RIG:DOCS:START -->\nDocs\n<!-- AGENT-RIG:DOCS:END -->';
  const newDocs = '<!-- AGENT-RIG:DOCS:START -->\nUpdated Docs\n<!-- AGENT-RIG:DOCS:END -->';
  const ctx = '# Project Context\n\nCustom user context.';

  // Standard order: preamble -> rules -> docs -> context
  const withPreamble = `${preamble}\n\n${rules}\n\n${docs}\n\n${ctx}\n`;
  const updated = mergeManagedAgentsFile(withPreamble, newRules, '', newDocs);
  assert.equal(updated, `${preamble}\n\n${newRules}\n\n${newDocs}\n\n${ctx}\n`);
  assert.equal(updated.split(preamble).length - 1, 1);

  // Without existing docs block, preserving preamble and filling default context
  const preambleAndRulesOnly = `${preamble}\n\n${rules}\n`;
  const withDefaultCtx = mergeManagedAgentsFile(preambleAndRulesOnly, newRules, ctx, newDocs);
  assert.equal(withDefaultCtx, `${preamble}\n\n${newRules}\n\n${newDocs}\n\n${ctx}\n`);
  assert.equal(withDefaultCtx.split(preamble).length - 1, 1);

  // Docs block positioned before rules block is canonicalized without duplicating preamble
  const docsBeforeRules = `${preamble}\n\n${docs}\n\n${rules}\n\n${ctx}\n`;
  const canonicalized = mergeManagedAgentsFile(docsBeforeRules, newRules);
  assert.equal(canonicalized, `${preamble}\n\n${newRules}\n\n${docs}\n\n${ctx}\n`);
  assert.equal(canonicalized.split(preamble).length - 1, 1);
});

test('buildCollectionDocsIndexBlock indexes collection children while buildDocsIndexBlock indexes docs/ collections', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'build-docs-collection-'));
  try {
    mkdirSync(path.join(dir, 'docs', 'guides'), { recursive: true });
    writeFileSync(
      path.join(dir, 'docs', 'guides', 'README.md'),
      '---\ncollection: true\ndescription: Guides.\n---\n\n# Guides\n',
    );
    writeFileSync(path.join(dir, 'docs', 'guides', 'start.md'), '# Start\n');

    const colBlock = buildCollectionDocsIndexBlock(path.join(dir, 'docs', 'guides'), dir);
    const rootBlock = buildDocsIndexBlock(dir);
    assert.ok(colBlock.includes('- [`start.md`](start.md) — Start'));
    assert.equal(colBlock.includes('README.md'), false);
    assert.ok(rootBlock.includes('- [`docs/guides/README.md`](docs/guides/README.md) — Guides — Guides.'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('initRepo scaffolds AGENTS.md with documentation index and does not scaffold README.md', () => {
  const { dir, git, cleanup } = makeGitRepo('init-docs-index-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'init-docs-home-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'], rigRoot: RIG_ROOT });

    initRepo(dir, { selfContained: false, homeDir: fakeHome, rigRoot: RIG_ROOT, worktrees: false });

    // Verify README.md is NOT scaffolded
    assert.equal(existsSync(path.join(dir, 'README.md')), false);

    // Verify AGENTS.md contains both managed blocks
    const agentsText = readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    const { hasBlock: hasRules, block: rulesBlock } = extractManagedAgentsBlock(agentsText);
    const { hasBlock: hasDocs, block: docsBlock } = extractManagedDocsBlock(agentsText);
    assert.ok(hasRules);
    assert.ok(rulesBlock.includes('<!-- AGENT-RIG:START -->'));
    assert.ok(hasDocs);
    assert.ok(docsBlock.includes('docs/backlog.md'));
    assert.ok(docsBlock.includes('docs/adr/0001-record-architecture-decisions.md'));
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('guard-main-checkout-edits rejects edits inside AGENT-RIG:DOCS block', () => {
  const { dir, git, cleanup } = makeGitRepo('guard-docs-block-');
  try {
    mkdirSync(path.join(dir, '.rig/hooks'), { recursive: true });
    writeFileSync(path.join(dir, '.rig/hooks/pre-commit'), '#!/bin/sh\n');

    const agentsContent =
      '<!-- AGENT-RIG:START -->\nRules\n<!-- AGENT-RIG:END -->\n\n' +
      '<!-- AGENT-RIG:DOCS:START -->\n## Documentation Index\n- [`docs/backlog.md`](docs/backlog.md)\n<!-- AGENT-RIG:DOCS:END -->\n\n' +
      '# Project Context\n\nUser context.\n';
    writeFileSync(path.join(dir, 'AGENTS.md'), agentsContent, 'utf8');

    // Edit targeting inside docs block is blocked
    const denyEdit = checkEditTarget('AGENTS.md', {
      harness: 'antigravity',
      cwd: dir,
      homeDir: suiteHome,
      toolArgs: { Target: '- [`docs/backlog.md`](docs/backlog.md)' },
    });
    assert.match(denyEdit, /AGENT-RIG:DOCS:START/);

    // Edit targeting user context is allowed
    const allowEdit = checkEditTarget('AGENTS.md', {
      harness: 'antigravity',
      cwd: dir,
      homeDir: suiteHome,
      toolArgs: { Target: 'User context.' },
    });
    assert.equal(allowEdit, null);
  } finally {
    cleanup();
  }
});

test('pre-commit hook refuses modified AGENT-RIG:DOCS block unless matching canonical buildDocsIndexBlock', () => {
  const { dir, git, cleanup } = makeGitRepo('pre-commit-docs-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'precommit-docs-home-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'], rigRoot: RIG_ROOT });

    initRepo(dir, { selfContained: false, homeDir: fakeHome, rigRoot: RIG_ROOT, worktrees: false });

    // Initial commit
    git('add', '-A');
    const initRes = runPreCommitHook(dir, { homeDir: fakeHome });
    assert.equal(initRes.status, 0);
    git('commit', '-m', 'chore: initial');

    // Tamper with AGENTS.md documentation index manually
    const agentsPath = path.join(dir, 'AGENTS.md');
    const currentAgents = readFileSync(agentsPath, 'utf8');
    const tampered = currentAgents.replace(
      '<!-- AGENT-RIG:DOCS:START -->',
      '<!-- AGENT-RIG:DOCS:START -->\n- [tampered](tampered.md)',
    );
    writeFileSync(agentsPath, tampered, 'utf8');
    git('add', 'AGENTS.md');

    // Pre-commit must reject tampered documentation index
    const rejectRes = runPreCommitHook(dir, { homeDir: fakeHome });
    assert.equal(rejectRes.status, 1);
    assert.match(rejectRes.stderr, /modified agent-rig documentation index in AGENTS.md/);

    // Adding a real ADR and updating via updateRepo makes pre-commit succeed
    writeFileSync(
      path.join(dir, 'docs/adr/0002-another.md'),
      '# ADR 0002: Another Decision\n\n## Status\n\nAccepted.\n',
    );
    const expected = buildDocsIndexBlock(dir);
    const { block: currentRulesBlock } = extractManagedAgentsBlock(currentAgents);
    assert.ok(currentRulesBlock);
    const validUpdate = mergeManagedAgentsFile(currentAgents, currentRulesBlock, '', expected);
    assert.ok(validUpdate.includes(currentRulesBlock));
    writeFileSync(agentsPath, validUpdate, 'utf8');
    git('add', 'AGENTS.md', 'docs/adr/0002-another.md');

    const passRes = runPreCommitHook(dir, { homeDir: fakeHome });
    assert.equal(passRes.status, 0);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('check-doc-links treats doc linked only from README as orphan and passes when linked from AGENTS.md', () => {
  const { dir, git, cleanup } = makeGitRepo('orphan-readme-');
  try {
    mkdirSync(path.join(dir, 'docs'), { recursive: true });
    writeFileSync(path.join(dir, 'README.md'), '# Readme\n\nSee [docs/feature.md](docs/feature.md).\n'); // check-doc-links:ignore
    writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n');
    writeFileSync(path.join(dir, 'docs/feature.md'), '# Feature\n'); // check-doc-links:ignore

    // Not reachable from AGENTS.md, only README.md -> orphan!
    const fail = spawnSync(process.execPath, [CHECKER, dir], { encoding: 'utf8' });
    assert.notEqual(fail.status, 0);
    assert.match(fail.stderr, /docs\/feature\.md: orphan — not reachable from AGENTS\.md/);

    // Link from AGENTS.md -> passes!
    writeFileSync(path.join(dir, 'AGENTS.md'), '# Agents\n\nSee [docs/feature.md](docs/feature.md).\n'); // check-doc-links:ignore
    const ok = spawnSync(process.execPath, [CHECKER, dir], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
  } finally {
    cleanup();
  }
});

test('check-doc-links --fix updates AGENTS.md documentation index automatically', () => {
  const { dir, git, cleanup } = makeGitRepo('check-docs-fix-');
  try {
    mkdirSync(path.join(dir, '.rig'), { recursive: true });
    mkdirSync(path.join(dir, 'docs', 'adr'), { recursive: true });
    writeFileSync(
      path.join(dir, 'AGENTS.md'),
      '<!-- AGENT-RIG:START -->\nRules\n<!-- AGENT-RIG:END -->\n\n# Project Context\n',
    );
    writeFileSync(path.join(dir, 'docs', 'backlog.md'), '# Backlog\n');
    writeFileSync(
      path.join(dir, 'docs', 'adr', '0001-init.md'), // check-doc-links:ignore
      '# ADR 0001: Initial\n\n## Status\n\nAccepted.\n',
    );

    // Running check-doc-links without --fix reports error
    const fail = runCheckDocs(dir);
    assert.notEqual(fail.status, 0);
    assert.match(fail.stderr, /documentation index is missing or out of date/);

    // Running check-doc-links with --fix updates AGENTS.md
    const fixed = runCheckDocs(dir, { fix: true });
    assert.equal(fixed.status, 0, fixed.stderr);

    const updatedText = readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    assert.ok(updatedText.includes(MANAGED_DOCS_START));
    assert.ok(updatedText.includes('docs/adr/0001-init.md'));
  } finally {
    cleanup();
  }
});
