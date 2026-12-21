import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  buildAgensiSkills,
  buildSkillPackage,
  createZipArchive,
  verifySkillPackage,
  stripAgentFrontmatter,
  generateBuyerReadme,
  TARGET_SKILLS,
} from '../scripts/build-agensi.mjs';
import { reflowMarkdown } from '../scripts/reflow-docs.mjs';
import { RIG_ROOT } from '../bin/rig.mjs';

test('buildAgensiSkills builds all five standalone skill packages into outDir with zip archives', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-agensi-test-'));
  try {
    const results = buildAgensiSkills({ outDir: tmp, rigRoot: RIG_ROOT });
    assert.equal(results.length, 5);

    for (const skill of TARGET_SKILLS) {
      const skillDir = path.join(tmp, skill);
      const zipFile = path.join(tmp, `${skill}.zip`);

      assert.ok(existsSync(skillDir), `Expected directory ${skillDir} to exist`);
      assert.ok(existsSync(zipFile), `Expected archive ${zipFile} to exist`);

      assert.ok(existsSync(path.join(skillDir, 'SKILL.md')), `Expected ${skill}/SKILL.md to exist`);
      assert.ok(existsSync(path.join(skillDir, 'README.md')), `Expected ${skill}/README.md to exist`);
    }

    // Verify Free SDD & Hygiene skills vs Paid flagship skills
    const dispatchDir = path.join(tmp, 'dispatch');
    assert.ok(existsSync(path.join(dispatchDir, 'references/worker.md')));
    assert.ok(existsSync(path.join(dispatchDir, 'references/verifier.md')));
    assert.ok(existsSync(path.join(dispatchDir, 'references/ui-change-gate.md')));
    assert.ok(existsSync(path.join(dispatchDir, 'references/contract-change-gate.md')));
    assert.ok(existsSync(path.join(dispatchDir, 'references/AGENTS.md')));
    assert.ok(existsSync(path.join(dispatchDir, 'references/field-notes.md')));
    assert.ok(existsSync(path.join(dispatchDir, 'references/merge-to-main.md')));

    const rigOnboardDir = path.join(tmp, 'rig-onboard');
    assert.ok(existsSync(path.join(rigOnboardDir, 'references/verifier.md')));
    assert.ok(existsSync(path.join(rigOnboardDir, 'templates/AGENTS.md')));
    assert.ok(existsSync(path.join(rigOnboardDir, 'templates/docs/backlog.md')));
    assert.ok(existsSync(path.join(rigOnboardDir, 'templates/docs/adr/0001-record-architecture-decisions.md')));

    const secDir = path.join(tmp, 'secure-credential-handoff');
    assert.equal(existsSync(path.join(secDir, 'references')), false);
    assert.equal(existsSync(path.join(secDir, 'scripts')), false);

    // doc-audit and wrap-up bundle scripts without unlinked repo-specific ADR 0001
    for (const skill of ['doc-audit', 'wrap-up']) {
      const dir = path.join(tmp, skill);
      assert.equal(existsSync(path.join(dir, 'references/0001-record-architecture-decisions.md')), false);
      assert.equal(existsSync(path.join(dir, 'references')), false);
      assert.ok(existsSync(path.join(dir, 'scripts/check-doc-links.mjs')));
      assert.ok(existsSync(path.join(dir, 'scripts/reflow-docs.mjs')));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('stripAgentFrontmatter removes model: and tools: keys while preserving name and description', () => {
  const sample = `---
name: verifier
model: {{SUBAGENT_MODEL_VERIFIER}}
description: >-
  Cold, read-only verification subagent.
tools:
  - run_command
  - read_file
---

# Content
`;
  const stripped = stripAgentFrontmatter(sample);
  assert.ok(stripped.includes('name: verifier'));
  assert.ok(stripped.includes('Cold, read-only verification subagent.'));
  assert.equal(stripped.includes('model:'), false);
  assert.equal(stripped.includes('tools:'), false);
  assert.equal(stripped.includes('run_command'), false);
  assert.ok(stripped.includes('# Content'));

  // When all frontmatter keys are stripped
  const onlyAgentKeys = `---
model: gpt-4
tools: Bash
---

# Only body
`;
  const strippedOnly = stripAgentFrontmatter(onlyAgentKeys);
  assert.equal(strippedOnly.startsWith('---'), false);
  assert.ok(strippedOnly.startsWith('# Only body'));

  // When no frontmatter exists
  const noFm = '# No Frontmatter\nBody text.\n';
  assert.equal(stripAgentFrontmatter(noFm), noFm);
});

test('template merging in rig-onboard/templates/AGENTS.md merges hydrated rules, docs index, and project context', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-onboard-test-'));
  try {
    buildSkillPackage('rig-onboard', { outDir: tmp, rigRoot: RIG_ROOT });
    const agentsPath = path.join(tmp, 'rig-onboard/templates/AGENTS.md');
    assert.ok(existsSync(agentsPath));

    const content = readFileSync(agentsPath, 'utf8');
    assert.ok(content.includes('<!-- AGENT-RIG:START -->'));
    assert.ok(content.includes('<!-- AGENT-RIG:END -->'));
    assert.ok(content.includes('Universal Agentic Engineering Rules'));

    assert.ok(content.includes('<!-- AGENT-RIG:DOCS:START -->'));
    assert.ok(content.includes('<!-- AGENT-RIG:DOCS:END -->'));
    assert.ok(content.includes('docs/backlog.md'));
    assert.ok(content.includes('docs/adr/0001-record-architecture-decisions.md'));

    assert.ok(content.includes('# Project Context'));
    assert.ok(content.includes('Test & verification gate'));

    assert.equal(/\{\{[A-Z0-9_]+\}\}/.test(content), false);
    assert.equal(/<!--\s*RIG:/.test(content), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('bundled scripts in scripts/ are valid standalone tools', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-scripts-test-'));
  try {
    buildSkillPackage('dispatch', { outDir: tmp, rigRoot: RIG_ROOT });
    const scriptsDir = path.join(tmp, 'dispatch/scripts');
    const cdl = path.join(scriptsDir, 'check-doc-links.mjs');
    const rf = path.join(scriptsDir, 'reflow-docs.mjs');

    assert.ok(existsSync(cdl));
    assert.ok(existsSync(rf));

    const cdlContent = readFileSync(cdl, 'utf8');
    assert.ok(cdlContent.includes('export function runCli'));

    const rfContent = readFileSync(rf, 'utf8');
    assert.ok(rfContent.includes('export function reflowMarkdown'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('zip archive contains single top-level folder with zero symlinks or binaries and passes python zipfile verification', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-zip-test-'));
  try {
    buildSkillPackage('dispatch', { outDir: tmp, rigRoot: RIG_ROOT });
    const zipPath = path.join(tmp, 'dispatch.zip');
    assert.ok(existsSync(zipPath));

    const pyCheck = spawnSync('python3', [
      '-c',
      `
import zipfile, sys
z = zipfile.ZipFile("${zipPath}", "r")
err = z.testzip()
if err:
    sys.exit(f"Zip test failed on {err}")
names = z.namelist()
for n in names:
    if not n.startswith("dispatch/"):
        sys.exit(f"Entry {n} does not start with top-level dispatch/")
print(f"OK:{len(names)}")
`,
    ], { encoding: 'utf8' });

    assert.equal(pyCheck.status, 0, pyCheck.stderr);
    assert.ok(pyCheck.stdout.startsWith('OK:11'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('verifySkillPackage catches invalid frontmatter, placeholders, broken links, and reflow formatting', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-verify-fail-'));
  try {
    buildSkillPackage('secure-credential-handoff', { outDir: tmp, rigRoot: RIG_ROOT });
    const pkgDir = path.join(tmp, 'secure-credential-handoff');
    const skillPath = path.join(pkgDir, 'SKILL.md');

    // 1. Valid package passes
    const passRes = verifySkillPackage(pkgDir);
    assert.equal(passRes.valid, true);

    // 2. Catches unhydrated placeholder
    const origSkill = readFileSync(skillPath, 'utf8');
    writeFileSync(skillPath, origSkill + '\nPlaceholder: {{UNRESOLVED_TOKEN}}\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /unhydrated placeholder/);

    // 3. Catches leftover RIG comment
    writeFileSync(skillPath, origSkill + '\n<!-- RIG:IF harness=agensi -->foo<!-- RIG:ENDIF -->\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /leftover RIG comment/);

    // 4. Catches broken relative link
    writeFileSync(skillPath, origSkill + '\n[Missing Link](./references/does-not-exist.md)\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /broken relative link/);

    // 5. Catches escaping relative link
    writeFileSync(skillPath, origSkill + '\n[Escaping Link](../../outside.md)\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /link escapes package root/);

    // 6. Catches one-sentence-per-line formatting violation
    writeFileSync(skillPath, origSkill + '\nFirst sentence. Second sentence on the same line.\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /one-sentence-per-line/);

    // 7. Catches missing SKILL.md
    rmSync(skillPath);
    assert.throws(() => verifySkillPackage(pkgDir), /Missing SKILL\.md/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI node scripts/build-agensi.mjs supports --outDir and --skill flags', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-cli-build-'));
  try {
    const res = spawnSync('node', [
      path.resolve(RIG_ROOT, 'scripts/build-agensi.mjs'),
      '--outDir',
      tmp,
      '--skill',
      'secure-credential-handoff',
    ], { encoding: 'utf8' });

    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('Successfully built 1 skill package'));
    assert.ok(existsSync(path.join(tmp, 'secure-credential-handoff/SKILL.md')));
    assert.ok(existsSync(path.join(tmp, 'secure-credential-handoff.zip')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI node scripts/build-agensi.mjs --outDir creates non-existent nested directory from scratch without chdir ENOENT', () => {
  const baseTmp = mkdtempSync(path.join(tmpdir(), 'rig-cli-nested-'));
  const nestedOutDir = path.join(baseTmp, 'deeply', 'nested', 'target');
  try {
    const res = spawnSync('node', [
      path.resolve(RIG_ROOT, 'scripts/build-agensi.mjs'),
      '--outDir',
      nestedOutDir,
      '--skill',
      'secure-credential-handoff',
    ], { encoding: 'utf8' });

    assert.equal(res.status, 0, res.stderr);
    assert.ok(existsSync(nestedOutDir));
    assert.ok(existsSync(path.join(nestedOutDir, 'secure-credential-handoff/SKILL.md')));
    assert.ok(existsSync(path.join(nestedOutDir, 'secure-credential-handoff.zip')));
  } finally {
    rmSync(baseTmp, { recursive: true, force: true });
  }
});

test('importing reflowMarkdown from scripts/reflow-docs.mjs does not chdir or throw ENOENT when CLI args contain non-existent directory', () => {
  const cwdBefore = process.cwd();
  const res = spawnSync('node', [
    '--input-type=module',
    '-e',
    `
    import { reflowMarkdown } from './scripts/reflow-docs.mjs';
    import assert from 'node:assert/strict';
    assert.equal(typeof reflowMarkdown, 'function');
    console.log('IMPORTED_OK');
    `,
    '--',
    '--outDir',
    '/non-existent-dir-for-import-test',
  ], { encoding: 'utf8', cwd: RIG_ROOT });

  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes('IMPORTED_OK'));
  assert.equal(process.cwd(), cwdBefore);
});

test('rig-onboard preserves ./templates/ markdown links for starter templates in SKILL.md', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-onboard-links-'));
  try {
    buildSkillPackage('rig-onboard', { outDir: tmp, rigRoot: RIG_ROOT });
    const skillPath = path.join(tmp, 'rig-onboard/SKILL.md');
    assert.ok(existsSync(skillPath));

    const content = readFileSync(skillPath, 'utf8');
    assert.ok(content.includes('[`templates/AGENTS.md`](./templates/AGENTS.md)'));
    assert.ok(content.includes('[`templates/docs/backlog.md`](./templates/docs/backlog.md)'));
    assert.ok(content.includes('[`templates/docs/adr/0001-record-architecture-decisions.md`](./templates/docs/adr/0001-record-architecture-decisions.md)'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('dispatch rewrites only genuine bundledRef links and never routes other SKILL.md links to merge-to-main.md', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-dispatch-fidelity-'));
  try {
    buildSkillPackage('dispatch', { outDir: tmp, rigRoot: RIG_ROOT });
    const dispatchDir = path.join(tmp, 'dispatch');

    // Genuine merge-to-main links rewrite to merge-to-main.md
    const skillMd = readFileSync(path.join(dispatchDir, 'SKILL.md'), 'utf8');
    assert.ok(skillMd.includes('[`skills/merge-to-main/SKILL.md`](./references/merge-to-main.md)'));
    assert.ok(skillMd.includes('`skills/ground/SKILL.md`'));
    assert.equal(skillMd.includes('[`skills/ground/SKILL.md`]('), false);
    assert.ok(skillMd.includes('`skills/wrap-up/SKILL.md`'));
    assert.equal(skillMd.includes('[`skills/wrap-up/SKILL.md`]('), false);

    // Every non-self unbundled SKILL.md cited in references/AGENTS.md stays inline code
    const agentsMd = readFileSync(path.join(dispatchDir, 'references/AGENTS.md'), 'utf8');
    assert.ok(agentsMd.includes('[`skills/merge-to-main/SKILL.md`](./merge-to-main.md)'));
    for (const unbundled of [
      'skills/ground/SKILL.md',
      'skills/handoff/SKILL.md',
      'skills/doc-audit/SKILL.md',
      'skills/code-audit/SKILL.md',
      'skills/rig-onboard/SKILL.md',
      'skills/wrap-up/SKILL.md',
      'skills/rig-update/SKILL.md',
      'skills/secure-credential-handoff/SKILL.md',
    ]) {
      assert.ok(agentsMd.includes(`\`${unbundled}\``), `Expected inline code for ${unbundled}`);
      assert.equal(
        agentsMd.includes(`[\`${unbundled}\`](`),
        false,
        `Unexpected markdown link for unbundled ${unbundled}`,
      );
    }

    // Same-dir relative link inside references/verifier.md still resolves via repo-relative path
    const verifierMd = readFileSync(path.join(dispatchDir, 'references/verifier.md'), 'utf8');
    assert.ok(verifierMd.includes('[`agents/worker.md`](./worker.md)'));
    assert.ok(verifierMd.includes('[`rules/AGENTS.md`](./AGENTS.md)'));
    assert.ok(verifierMd.includes('[`skills/dispatch/SKILL.md`](../SKILL.md)'));

    // field-notes.md keeps genuine merge-to-main link and unwraps other SKILL.md links
    const fieldNotesMd = readFileSync(path.join(dispatchDir, 'references/field-notes.md'), 'utf8');
    assert.ok(fieldNotesMd.includes('[`skills/merge-to-main/SKILL.md`](./merge-to-main.md)'));
    for (const unbundled of [
      'skills/secure-credential-handoff/SKILL.md',
      'skills/ground/SKILL.md',
      'skills/code-audit/SKILL.md',
    ]) {
      assert.equal(
        fieldNotesMd.includes(`[\`${unbundled}\`](`),
        false,
        `Unexpected markdown link for unbundled ${unbundled} in field-notes.md`,
      );
    }

    // Exhaustive check across all generated markdown files in dispatch: no merge-to-main.md link for any other target
    const mdFiles = [
      'SKILL.md',
      'README.md',
      'references/worker.md',
      'references/verifier.md',
      'references/ui-change-gate.md',
      'references/contract-change-gate.md',
      'references/AGENTS.md',
      'references/field-notes.md',
      'references/merge-to-main.md',
    ];
    for (const rel of mdFiles) {
      const content = readFileSync(path.join(dispatchDir, rel), 'utf8');
      for (const m of content.matchAll(/\[([^\]]*)\]\(([^)\s]+merge-to-main\.md[^)\s]*)\)/g)) {
        assert.ok(
          m[1].includes('merge-to-main'),
          `${rel} routed non-merge-to-main link ${m[0]} to merge-to-main.md`,
        );
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('verifySkillPackage and createZipArchive reject valid and dangling symlinks via lstatSync', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-symlink-reject-'));
  try {
    buildSkillPackage('secure-credential-handoff', { outDir: tmp, rigRoot: RIG_ROOT });
    const pkgDir = path.join(tmp, 'secure-credential-handoff');
    const refsDir = path.join(pkgDir, 'references');
    mkdirSync(refsDir, { recursive: true });

    const outsideTarget = path.join(tmp, 'outside.md');
    writeFileSync(outsideTarget, '# Outside\n', 'utf8');

    // Valid symlink pointing outside package root
    const validLink = path.join(refsDir, 'linked.md');
    symlinkSync(outsideTarget, validLink);
    assert.throws(() => verifySkillPackage(pkgDir), /Symlink found in skill package/);
    assert.throws(() => createZipArchive(pkgDir, path.join(tmp, 'out1.zip')), /Symlink found in skill package/);

    // Dangling symlink (statSync would throw ENOENT instead of reporting a symlink)
    rmSync(validLink);
    const danglingLink = path.join(refsDir, 'dangling.md');
    symlinkSync(path.join(tmp, 'missing-target.md'), danglingLink);
    assert.throws(() => verifySkillPackage(pkgDir), /Symlink found in skill package/);
    assert.throws(() => createZipArchive(pkgDir, path.join(tmp, 'out2.zip')), /Symlink found in skill package/);
    unlinkSync(danglingLink);

    // Dot-prefixed symlink (both valid and dangling) must not slip past symlink detection
    const dotValidLink = path.join(pkgDir, '.hidden-valid-link');
    symlinkSync(outsideTarget, dotValidLink);
    assert.throws(() => verifySkillPackage(pkgDir), /Symlink found in skill package: \.hidden-valid-link/);
    assert.throws(() => createZipArchive(pkgDir, path.join(tmp, 'out3.zip')), /Symlink found in skill package: \.hidden-valid-link/);
    unlinkSync(dotValidLink);

    const dotDanglingLink = path.join(pkgDir, '.hidden-dangling-link');
    symlinkSync(path.join(tmp, 'missing-dot-target.md'), dotDanglingLink);
    assert.throws(() => verifySkillPackage(pkgDir), /Symlink found in skill package: \.hidden-dangling-link/);
    assert.throws(() => createZipArchive(pkgDir, path.join(tmp, 'out4.zip')), /Symlink found in skill package: \.hidden-dangling-link/);
    unlinkSync(dotDanglingLink);

    // Regular dot-prefixed file is still skipped normally
    writeFileSync(path.join(pkgDir, '.DS_Store'), 'ignored', 'utf8');
    assert.equal(verifySkillPackage(pkgDir).valid, true);
    createZipArchive(pkgDir, path.join(tmp, 'out-hidden-ok.zip'));
    assert.ok(existsSync(path.join(tmp, 'out-hidden-ok.zip')));

    // Dangling and valid SKILL.md symlinks must be reported as forbidden symlinks, not Missing SKILL.md
    const skillPath = path.join(pkgDir, 'SKILL.md');
    const origSkill = readFileSync(skillPath, 'utf8');
    rmSync(skillPath);
    symlinkSync(path.join(tmp, 'missing-skill.md'), skillPath);
    assert.throws(() => verifySkillPackage(pkgDir), /Symlink found in skill package: SKILL\.md/);

    unlinkSync(skillPath);
    symlinkSync(outsideTarget, skillPath);
    assert.throws(() => verifySkillPackage(pkgDir), /Symlink found in skill package: SKILL\.md/);

    unlinkSync(skillPath);
    writeFileSync(skillPath, origSkill, 'utf8');
    assert.equal(verifySkillPackage(pkgDir).valid, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildAgensiSkills resolves relative outDir against process.cwd() rather than rigRoot', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-agensi-cwd-'));
  try {
    const scriptUrl = new URL('../scripts/build-agensi.mjs', import.meta.url).href;
    const res = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { buildAgensiSkills } from ${JSON.stringify(scriptUrl)};
buildAgensiSkills({ outDir: 'rel-out', skills: ['secure-credential-handoff'] });`,
      ],
      { encoding: 'utf8', cwd: tmp },
    );

    assert.equal(res.status, 0, res.stderr);
    assert.ok(existsSync(path.join(tmp, 'rel-out/secure-credential-handoff/SKILL.md')));
    assert.ok(existsSync(path.join(tmp, 'rel-out/secure-credential-handoff.zip')));
    assert.equal(existsSync(path.join(RIG_ROOT, 'rel-out')), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI executes scripts/build-agensi.mjs when invoked through a symlinked entrypoint', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-symlink-cli-'));
  const outDir = path.join(tmp, 'out');
  const symlinkPath = path.join(tmp, 'build-agensi-symlink.mjs');
  try {
    symlinkSync(path.resolve(RIG_ROOT, 'scripts/build-agensi.mjs'), symlinkPath);
    const res = spawnSync('node', [
      symlinkPath,
      '--outDir',
      outDir,
      '--skill',
      'secure-credential-handoff',
    ], { encoding: 'utf8', cwd: tmp });

    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('Successfully built 1 skill package'));
    assert.ok(existsSync(path.join(outDir, 'secure-credential-handoff/SKILL.md')));
    assert.ok(existsSync(path.join(outDir, 'secure-credential-handoff.zip')));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('verifySkillPackage handles CommonMark tilde, length-matched, and nested fences for headings, links, and citations', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'rig-verify-fences-'));
  try {
    buildSkillPackage('secure-credential-handoff', { outDir: tmp, rigRoot: RIG_ROOT });
    const pkgDir = path.join(tmp, 'secure-credential-handoff');
    const skillPath = path.join(pkgDir, 'SKILL.md');
    const origSkill = readFileSync(skillPath, 'utf8');

    // 1. Valid content with tilde and 4-char nested fences (plus shorter/different inner fences and info-string lines) passes
    const validFenced = [
      origSkill.trimEnd(),
      '',
      '~~~~markdown',
      '~~~',
      '```',
      '# fake-tilde-heading',
      '[Ignored in tilde](./references/missing-in-tilde.md)',
      'Run `./scripts/missing-in-tilde.mjs` inside the fence.',
      '~~~~not-a-close',
      '~~~~   ',
      '',
      '````markdown',
      '```',
      '~~~',
      '# fake-backtick-heading',
      '[Ignored in backtick](./references/missing-in-backtick.md)',
      'Run `./scripts/missing-in-backtick.mjs` inside the fence.',
      '````',
      '',
      '~~~text',
      '# also-fake',
      '[Ignored until longer tilde](./references/missing-short-tilde.md)',
      '~~~~~',
      '',
      '## Real Fence Heading',
      '',
      'See [Real section](#real-fence-heading).',
      '',
    ].join('\n');
    writeFileSync(skillPath, validFenced, 'utf8');
    assert.equal(verifySkillPackage(pkgDir).valid, true);

    // 2. Fake heading inside tilde fence is not indexed as a valid local anchor
    writeFileSync(skillPath, validFenced + '\n[Bad tilde anchor](#fake-tilde-heading)\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /broken local anchor #fake-tilde-heading/);

    // 3. Fake heading inside 4-backtick nested fence is not indexed as a valid local anchor
    writeFileSync(skillPath, validFenced + '\n[Bad backtick anchor](#fake-backtick-heading)\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /broken local anchor #fake-backtick-heading/);

    // 4. Broken relative link after a closing tilde fence is caught
    writeFileSync(skillPath, validFenced + '\n[Broken after tilde](./references/after-tilde.md)\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /broken relative link '\.\/references\/after-tilde\.md'/);

    // 5. Broken citation after a closing 4-backtick fence is caught
    writeFileSync(skillPath, validFenced + '\nSee `./scripts/after-backtick.mjs`.\n', 'utf8');
    assert.throws(() => verifySkillPackage(pkgDir), /cited path '\.\/scripts\/after-backtick\.mjs' does not exist/);

    // 6. Info-string backtick line inside a 3-backtick fence does not prematurely close the fence
    const infoStringInsideFence = [
      origSkill.trimEnd(),
      '',
      '```markdown',
      '```yaml',
      '[Ignored after info line](./references/still-fenced.md)',
      '```',
      '',
    ].join('\n');
    writeFileSync(skillPath, infoStringInsideFence, 'utf8');
    assert.equal(verifySkillPackage(pkgDir).valid, true);

    // 7. Inline triple-backtick code span does not open a fence and hide a link on the same line
    writeFileSync(
      skillPath,
      origSkill.trimEnd() + '\nInline ```code``` and [Broken](./references/after-inline.md)\n',
      'utf8',
    );
    assert.throws(() => verifySkillPackage(pkgDir), /broken relative link '\.\/references\/after-inline\.md'/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
