import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, lstatSync, symlinkSync, rmSync, readdirSync, copyFileSync, chmodSync, readlinkSync, statSync, utimesSync } from 'node:fs';
import { reflowMarkdown } from '../scripts/reflow-docs.mjs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  RIG_ROOT,
  ROLES,
  detectHarnesses,
  installRig,
  updateRig,
  readRigState,
  initRepo,
  updateRepo,
  detectRepoHarness,
  rewriteDocLinks,
  statusRepo,
  runCheckDocs,
  runReflowDocs,
  normalizeGitignore,
  attachMainCheckout,
  INIT_WORKTREE_BRANCH,
  loadCatalog,
  resolveSubagentModel,
  resolveProfile,
  hydrateText,
  listProfiles,
  useProfile,
  setProfileRole,
  resolveRoleModel,
  buildRigWrapperScript,
  resolveNodeBinary,
  buildHookCommand,
  hydrateAntigravityHooksJson,
  linkSafe,
  mergeClaudeSettings,
  DEFAULT_SYSTEM_PATH,
  detectExistingHookManager,
  getHookChainingGuidance,
  buildNodeFallbackShell,
  attachRepo,
  ejectRepo,
  writeRigState,
  isSelfContainedRepo,
  validateRepoCleanForUpdate,
  checkRepoPendingUpdates,
  VENDORED_RIG_FILES,
  listSkills,
  isIgnoredFsEntry,
  harnessConfigMirrorPath,
  parseCliArgs,
  copyFileSafe,
} from '../bin/rig.mjs';
import { isRiggedRepo } from '../hooks/lib/hook-io.mjs';

let suiteHome = null;
const originalHome = process.env.HOME;

before(() => {
  suiteHome = mkdtempSync(path.join(tmpdir(), 'rig-cli-suite-home-'));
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

function makeRepoWithHistory(prefix) {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  writeFileSync(path.join(root, 'README.md'), '# legacy\n\nSee [`AGENTS.md`](AGENTS.md).\n');
  writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n*.log\n');
  writeFileSync(path.join(root, 'app.js'), 'console.log(1);\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'initial');
  mkdirSync(path.join(root, 'node_modules'));
  return { root, git, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('normalizeGitignore ignores .worktrees/ and .rig/deny.local and drops the trailing slash from node_modules/', () => {
  assert.deepEqual(normalizeGitignore('node_modules/\n*.log\n'), {
    content: 'node_modules\n*.log\n.worktrees/\n.rig/deny.local\n',
    changed: true,
  });
  assert.deepEqual(normalizeGitignore('/node_modules/\n'), {
    content: '/node_modules\n.worktrees/\n.rig/deny.local\n',
    changed: true,
  });
  assert.deepEqual(normalizeGitignore('node_modules\n.worktrees/\n.rig/deny.local\n'), {
    content: 'node_modules\n.worktrees/\n.rig/deny.local\n',
    changed: false,
  });
  assert.deepEqual(normalizeGitignore(''), { content: '.worktrees/\n.rig/deny.local\n', changed: true });
});

test('attachMainCheckout re-attaches a detached clean checkout to main and detects dirty state', () => {
  const { root, cleanup } = makeRepoWithHistory('rig-attach-');
  try {
    // Detach HEAD first
    spawnSync('git', ['switch', '--detach', 'main'], { cwd: root });
    assert.equal(attachMainCheckout(root).status, 'attached');
    assert.equal(spawnSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim(), 'main');

    // Already attached returns already-attached
    assert.equal(attachMainCheckout(root).status, 'already-attached');

    // Detached with tracked edits reports dirty
    spawnSync('git', ['switch', '--detach', 'main'], { cwd: root });
    writeFileSync(path.join(root, 'app.js'), 'console.log(2);\n');
    assert.equal(attachMainCheckout(root).status, 'dirty');
  } finally {
    cleanup();
  }
});

test('initRepo on a main checkout with history scaffolds into a linked worktree that can commit', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-init-history-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-init-history-home-'));
  try {
    const res = initRepo(root, { worktrees: true, homeDir: fakeHome });
    const wt = path.join(root, '.worktrees/rig-init');
    assert.equal(res.initWorktree.path, wt);
    assert.equal(res.initWorktree.branch, INIT_WORKTREE_BRANCH);
    assert.equal(res.dir, wt);
    assert.equal(res.hooksConfigured, true);

    // Scaffolding lands in the worktree, never in the main checkout.
    assert.ok(existsSync(path.join(wt, 'AGENTS.md')));
    assert.ok(existsSync(path.join(wt, '.rig/hooks/pre-commit')));
    assert.ok(existsSync(path.join(wt, '.rig/hooks/pre-merge-commit')));
    assert.equal(existsSync(path.join(root, 'AGENTS.md')), false);

    // The worktree shares node_modules through a symlink, and .gitignore covers it, .worktrees/, and .rig/deny.local.
    assert.ok(lstatSync(path.join(wt, 'node_modules')).isSymbolicLink());
    assert.equal(readFileSync(path.join(wt, '.gitignore'), 'utf8'), 'node_modules\n*.log\n.worktrees/\n.rig/deny.local\n');

    // The main checkout stays attached to main, and the worktree stays on its branch.
    assert.equal(res.mainCheckoutHead.status, 'already-attached');
    assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD').stdout.trim(), 'main');
    assert.equal(git(wt, 'symbolic-ref', '--short', 'HEAD').stdout.trim(), INIT_WORKTREE_BRANCH);

    // Everything written is staged, so the doc linters pass and the next step is a plain commit.
    assert.ok(res.staged.includes('AGENTS.md'));
    assert.ok(res.staged.includes('.gitignore'));
    assert.equal(git(wt, 'status', '--porcelain').stdout.trim().split('\n').every((l) => l.startsWith('A ') || l.startsWith('M ')), true);
    const checkLinks = runCheckDocs(wt);
    assert.equal(checkLinks.status, 0, `${checkLinks.stdout}${checkLinks.stderr}`);

    const commit = git(wt, 'commit', '-qm', 'chore(rig): initialize agent-rig');
    assert.equal(commit.status, 0, commit.stderr);

    // Running rig init again reuses the worktree instead of failing.
    const again = initRepo(root, { worktrees: true, homeDir: fakeHome });
    assert.equal(again.initWorktree.reused, true);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('initRepo on a repository without README does not scaffold README.md', () => {
  const { root, git, cleanup } = makeRepoWithHistory('custom-service-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-init-noreadme-home-'));
  try {
    git(root, 'rm', '-q', 'README.md');
    git(root, 'commit', '-qm', 'remove legacy readme');
    const res = initRepo(root, { worktrees: true, homeDir: fakeHome });
    const wt = res.initWorktree.path;
    assert.equal(existsSync(path.join(wt, 'README.md')), false);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('initRepo targeting a linked worktree scaffolds in place and leaves the main checkout attached', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-init-linked-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-init-linked-home-'));
  try {
    const wt = path.join(root, '.worktrees/onboard');
    git(root, 'worktree', 'add', '-q', '-b', 'chore/onboard', wt, 'main');
    const res = initRepo(wt, { worktrees: true, homeDir: fakeHome });
    assert.equal(res.initWorktree, null);
    assert.equal(res.dir, wt);
    assert.ok(existsSync(path.join(wt, 'AGENTS.md')));
    assert.equal(res.mainCheckoutHead.status, 'already-attached');
    assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD').stdout.trim(), 'main');
    assert.equal(git(wt, 'symbolic-ref', '--short', 'HEAD').stdout.trim(), 'chore/onboard');
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('detectHarnesses, installRig, and updateRig manage state, hydrate roles, and prune dangling symlinks', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-home-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });

    const detected = detectHarnesses(fakeHome);
    assert.equal(detected.find((h) => h.id === 'antigravity').detected, true);
    assert.equal(detected.find((h) => h.id === 'claude').detected, true);
    assert.equal(detected.find((h) => h.id === 'codex').detected, false);

    const res = installRig({ homeDir: fakeHome });
    assert.deepEqual(res.installedHarnesses, ['antigravity', 'claude']);
    const wrapperBin = path.join(fakeHome, '.local/bin/rig');
    assert.ok(existsSync(wrapperBin) && !lstatSync(wrapperBin).isSymbolicLink());
    assert.match(readFileSync(wrapperBin, 'utf8'), /exec /);

    // Invoking rig via wrapper script must execute main()
    const cliRun = spawnSync(wrapperBin, ['status', RIG_ROOT], { encoding: 'utf8', env: { ...process.env, HOME: fakeHome } });
    assert.equal(cliRun.status, 0, cliRun.stderr);
    assert.equal(JSON.parse(cliRun.stdout).hasAgentsMd, true);

    const state = readRigState(fakeHome);
    assert.deepEqual(state.installedHarnesses, ['antigravity', 'claude']);
    assert.ok(state.installedSkills.includes('dispatch'));
    assert.ok(state.nodeBin);

    // Antigravity plugin directory with hydrated files, symlinked hooks, and plugins.json
    const agyPluginDir = path.join(fakeHome, '.gemini/config/plugins/agent-rig');
    assert.equal(lstatSync(agyPluginDir).isSymbolicLink(), false);
    assert.ok(lstatSync(path.join(agyPluginDir, 'hooks')).isSymbolicLink());
    assert.equal(existsSync(path.join(agyPluginDir, 'rules/AGENTS.md')), false);
    assert.equal(existsSync(path.join(agyPluginDir, 'rules/contract-change-gate.md')), false);
    assert.equal(existsSync(path.join(agyPluginDir, 'rules/ui-change-gate.md')), false);
    const agyVerifier = readFileSync(path.join(agyPluginDir, 'agents/verifier.md'), 'utf8');
    assert.match(agyVerifier, /gemini-4-hydrogen/);
    assert.match(agyVerifier, /^subagent: true$/m);
    assert.match(agyVerifier, /^mainAgent: false$/m);
    assert.match(agyVerifier, /^tools: \[read_file, run_command, manage_task\]$/m);
    assert.doesNotMatch(agyVerifier, /edit_file|write_file|Read, Grep/);
    assert.equal(agyVerifier.includes('{{'), false);
    assert.match(agyVerifier, /\(\.rig\/rules\/ui-change-gate\.md\)/);
    assert.doesNotMatch(agyVerifier, /\(\.\.\/rules\//);
    const agyWorker = readFileSync(path.join(agyPluginDir, 'agents/worker.md'), 'utf8');
    assert.match(agyWorker, /gemini-helium-tiered-xhigh/);
    assert.match(agyWorker, /^subagent: true$/m);
    assert.match(agyWorker, /^mainAgent: false$/m);
    assert.match(agyWorker, /^tools: \[read_file, edit_file, write_file, run_command, manage_task\]$/m);
    assert.doesNotMatch(agyWorker, /Read, Edit/);
    assert.equal(agyWorker.includes('{{'), false);
    assert.match(agyWorker, /\(\.rig\/rules\/contract-change-gate\.md\)/);
    assert.doesNotMatch(agyWorker, /\(\.\.\/rules\//);
    const pluginsJson = JSON.parse(readFileSync(path.join(fakeHome, '.gemini/config/plugins.json'), 'utf8'));
    assert.equal(pluginsJson.entries.length, 1);
    const agyHooks = JSON.parse(readFileSync(path.join(agyPluginDir, 'hooks.json'), 'utf8'));
    assert.match(agyHooks['remote-mutation-guard'].PreToolUse[0].hooks[0].command, /Run 'rig update'/);

    // Claude hydrated skills, verifier subagent, and settings.json
    assert.equal(lstatSync(path.join(fakeHome, '.claude/skills/dispatch')).isSymbolicLink(), false);
    const claudeSkill = readFileSync(path.join(fakeHome, '.claude/skills/dispatch/SKILL.md'), 'utf8');
    assert.match(claudeSkill, /claude-sonnet-5-5/);
    assert.equal(claudeSkill.includes('{{'), false);
    assert.match(claudeSkill, /\(\.rig\/rules\/ui-change-gate\.md\)/);
    assert.doesNotMatch(claudeSkill, /\(\.\.\/\.\.\/rules\//);
    const claudeVerifier = readFileSync(path.join(fakeHome, '.claude/agents/verifier.md'), 'utf8');
    assert.match(claudeVerifier, /model: sonnet/);
    assert.match(claudeVerifier, /^tools: Read, Grep, Glob, Bash$/m);
    assert.doesNotMatch(claudeVerifier, /^subagent:|^mainAgent:/m);
    assert.equal(claudeVerifier.includes('{{'), false);
    assert.match(claudeVerifier, /\(\.rig\/rules\/ui-change-gate\.md\)/);
    const claudeWorker = readFileSync(path.join(fakeHome, '.claude/agents/worker.md'), 'utf8');
    assert.match(claudeWorker, /model: sonnet/);
    assert.match(claudeWorker, /^tools: Read, Edit, Write, Grep, Glob, Bash$/m);
    assert.doesNotMatch(claudeWorker, /^subagent:|^mainAgent:/m);
    assert.equal(claudeWorker.includes('{{'), false);
    assert.match(claudeWorker, /\(\.rig\/rules\/contract-change-gate\.md\)/);
    assert.equal(existsSync(path.join(fakeHome, '.claude/rules/contract-change-gate.md')), false);
    assert.equal(existsSync(path.join(fakeHome, '.claude/rules/ui-change-gate.md')), false);
    const claudeSettings = JSON.parse(readFileSync(path.join(fakeHome, '.claude/settings.json'), 'utf8'));
    assert.equal(claudeSettings.hooks.PreToolUse.length, 3);
    assert.match(claudeSettings.hooks.PreToolUse[0].hooks[0].command, /Run 'rig update'/);

    // Plant a dangling symlink and verify updateRig prunes it without prompting
    const dangling = path.join(fakeHome, '.claude/hooks/removed-hook');
    symlinkSync(path.join(RIG_ROOT, 'hooks/does-not-exist'), dangling);
    assert.ok(lstatSync(dangling).isSymbolicLink());

    const upd = updateRig({ homeDir: fakeHome, nodeBin: '/mock/node/updated' });
    assert.deepEqual(upd.installedHarnesses, ['antigravity', 'claude']);
    assert.deepEqual(upd.pruned, [dangling]);
    assert.throws(() => lstatSync(dangling), { code: 'ENOENT' });
    assert.equal(upd.linked.length, 0);
    assert.ok(upd.skipped.length >= 1);

    const updatedAgyHooks = JSON.parse(readFileSync(path.join(agyPluginDir, 'hooks.json'), 'utf8'));
    assert.match(updatedAgyHooks['remote-mutation-guard'].PreToolUse[0].hooks[0].command, /NODE="\/mock\/node\/updated"/);
    const updatedClaudeSettings = JSON.parse(readFileSync(path.join(fakeHome, '.claude/settings.json'), 'utf8'));
    assert.equal(updatedClaudeSettings.hooks.PreToolUse[0].hooks.length, 3);
    assert.match(updatedClaudeSettings.hooks.PreToolUse[0].hooks[0].command, /NODE="\/mock\/node\/updated"/);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('linkSafe and updateRig are idempotent and do not recreate or re-count existing valid symlinks', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-idempotent-'));
  const testDir = mkdtempSync(path.join(tmpdir(), 'rig-linksafe-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    const first = installRig({ homeDir: fakeHome });
    assert.ok(first.linked.length >= 1);
    assert.equal(first.skipped.length, 0);

    const second = updateRig({ homeDir: fakeHome });
    assert.equal(second.linked.length, 0);
    assert.ok(second.skipped.length >= 1);

    // Direct linkSafe verification: already valid symlink is skipped even when force: true
    const targetFile = path.join(testDir, 'target.txt');
    const linkFile = path.join(testDir, 'link.txt');
    writeFileSync(targetFile, 'hello');
    const linked = [];
    const skipped = [];
    assert.equal(linkSafe(targetFile, linkFile, { force: true, linked, skipped }), true);
    assert.equal(linked.length, 1);
    assert.equal(skipped.length, 0);

    const linkedAgain = [];
    const skippedAgain = [];
    assert.equal(linkSafe(targetFile, linkFile, { force: true, linked: linkedAgain, skipped: skippedAgain }), false);
    assert.equal(linkedAgain.length, 0);
    assert.equal(skippedAgain.length, 1);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(testDir, { recursive: true, force: true });
  }
});

test('installRig and updateRig manage ~/.gemini/antigravity/bin rig wrapper and node/npm symlinks', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-agy-bin-home-'));
  const fakeBinDir = mkdtempSync(path.join(tmpdir(), 'rig-agy-node-bin-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    const fakeNode = path.join(fakeBinDir, 'node');
    const fakeNpm = path.join(fakeBinDir, 'npm');
    writeFileSync(fakeNode, '#!/bin/sh\necho node\n', { mode: 0o755 });
    writeFileSync(fakeNpm, '#!/bin/sh\necho npm\n', { mode: 0o755 });

    const agyBinDir = path.join(fakeHome, '.gemini/antigravity/bin');
    const agyRig = path.join(agyBinDir, 'rig');
    const agyNode = path.join(agyBinDir, 'node');
    const agyNpm = path.join(agyBinDir, 'npm');

    // 1. Initial install with explicit non-system nodeBin creates executable wrapper and symlinks node and npm
    const res1 = installRig({ homeDir: fakeHome, harnesses: ['antigravity'], nodeBin: fakeNode });
    assert.deepEqual(res1.installedHarnesses, ['antigravity']);
    assert.ok(existsSync(agyRig) && !lstatSync(agyRig).isSymbolicLink());
    assert.equal(lstatSync(agyRig).mode & 0o111, 0o111);
    assert.match(readFileSync(agyRig, 'utf8'), /exec /);
    assert.ok(res1.updated.includes(agyRig));

    assert.ok(lstatSync(agyNode).isSymbolicLink());
    assert.equal(readlinkSync(agyNode), fakeNode);
    assert.ok(res1.linked.includes(agyNode));

    assert.ok(lstatSync(agyNpm).isSymbolicLink());
    assert.equal(readlinkSync(agyNpm), fakeNpm);
    assert.ok(res1.linked.includes(agyNpm));

    // 2. Subsequent installRig and updateRig calls remain idempotent
    const res2 = installRig({ homeDir: fakeHome, harnesses: ['antigravity'], nodeBin: fakeNode });
    assert.ok(!res2.linked.includes(agyNode));
    assert.ok(!res2.linked.includes(agyNpm));
    assert.ok(!res2.updated.includes(agyRig));
    assert.ok(res2.skipped.includes(agyRig));
    assert.ok(res2.skipped.includes(agyNode));
    assert.ok(res2.skipped.includes(agyNpm));

    // Plant a dangling rig symlink in antigravity bin
    const dangling = path.join(agyBinDir, 'dangling-rig');
    symlinkSync(path.join(RIG_ROOT, 'bin/does-not-exist'), dangling);
    assert.ok(lstatSync(dangling).isSymbolicLink());

    const res3 = updateRig({ homeDir: fakeHome, nodeBin: fakeNode });
    assert.ok(!res3.linked.includes(agyNode));
    assert.ok(!res3.linked.includes(agyNpm));
    assert.ok(!res3.updated.includes(agyRig));
    assert.ok(res3.skipped.includes(agyRig));
    assert.ok(res3.skipped.includes(agyNode));
    assert.ok(res3.skipped.includes(agyNpm));
    assert.ok(res3.pruned.includes(dangling));
    assert.throws(() => lstatSync(dangling), { code: 'ENOENT' });

    // 3. installRig with nodeBin: 'node' does not create node or npm symlinks
    const fakeHomeSystem = mkdtempSync(path.join(tmpdir(), 'rig-agy-sys-home-'));
    try {
      mkdirSync(path.join(fakeHomeSystem, '.gemini'), { recursive: true });
      const resSys = installRig({ homeDir: fakeHomeSystem, harnesses: ['antigravity'], nodeBin: 'node' });
      const sysAgyBin = path.join(fakeHomeSystem, '.gemini/antigravity/bin');
      const sysRig = path.join(sysAgyBin, 'rig');
      const sysNode = path.join(sysAgyBin, 'node');
      const sysNpm = path.join(sysAgyBin, 'npm');

      assert.ok(existsSync(sysRig) && !lstatSync(sysRig).isSymbolicLink());
      assert.equal(lstatSync(sysRig).mode & 0o111, 0o111);
      assert.equal(existsSync(sysNode), false);
      assert.equal(existsSync(sysNpm), false);
      assert.ok(!resSys.linked.includes(sysNode));
      assert.ok(!resSys.linked.includes(sysNpm));
    } finally {
      rmSync(fakeHomeSystem, { recursive: true, force: true });
    }

    // 4. installRig with non-system node without adjacent npm only symlinks node
    const fakeBinSolo = mkdtempSync(path.join(tmpdir(), 'rig-agy-solo-'));
    const fakeHomeSolo = mkdtempSync(path.join(tmpdir(), 'rig-agy-solo-home-'));
    try {
      mkdirSync(path.join(fakeHomeSolo, '.gemini'), { recursive: true });
      const soloNode = path.join(fakeBinSolo, 'node');
      writeFileSync(soloNode, '#!/bin/sh\necho node\n', { mode: 0o755 });
      const resSolo = installRig({ homeDir: fakeHomeSolo, harnesses: ['antigravity'], nodeBin: soloNode });
      const soloBin = path.join(fakeHomeSolo, '.gemini/antigravity/bin');
      assert.ok(lstatSync(path.join(soloBin, 'node')).isSymbolicLink());
      assert.equal(existsSync(path.join(soloBin, 'npm')), false);
      assert.ok(resSolo.linked.includes(path.join(soloBin, 'node')));
      assert.ok(!resSolo.linked.includes(path.join(soloBin, 'npm')));
    } finally {
      rmSync(fakeBinSolo, { recursive: true, force: true });
      rmSync(fakeHomeSolo, { recursive: true, force: true });
    }
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(fakeBinDir, { recursive: true, force: true });
  }
});

test('installRig cleanly replaces legacy symlinked plugin directory without throwing ERR_FS_EISDIR', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-legacy-symlink-'));
  try {
    const pluginsDir = path.join(fakeHome, '.gemini/config/plugins');
    mkdirSync(pluginsDir, { recursive: true });
    const legacyTargetDir = path.join(fakeHome, 'legacy-target');
    mkdirSync(legacyTargetDir, { recursive: true });
    writeFileSync(path.join(legacyTargetDir, 'dummy.txt'), 'old\n');

    // Plant a symlink pointing to a directory
    const pluginLink = path.join(pluginsDir, 'agent-rig');
    symlinkSync(legacyTargetDir, pluginLink);
    assert.ok(lstatSync(pluginLink).isSymbolicLink());

    const res = installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });
    assert.deepEqual(res.installedHarnesses, ['antigravity']);
    assert.equal(lstatSync(pluginLink).isSymbolicLink(), false);
    assert.ok(existsSync(path.join(pluginLink, 'plugin.json')));
    assert.equal(existsSync(path.join(legacyTargetDir, 'dummy.txt')), true);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('updateRig refreshes repo git hooks without overwriting user-edited AGENTS.md or docs/backlog.md', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-upd-home-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-upd-repo-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });

    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    spawnSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
    spawnSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
    initRepo(repo, { selfContained: false, worktrees: true, homeDir: fakeHome });

    // User customizes AGENTS.md and docs/backlog.md
    writeFileSync(path.join(repo, 'AGENTS.md'), '# Custom Project Rules\n');
    writeFileSync(path.join(repo, 'docs/backlog.md'), '# Custom Backlog\n');
    // Simulate an outdated pre-commit hook and legacy pre-merge-commit
    mkdirSync(path.join(repo, 'scripts/git-hooks'), { recursive: true });
    writeFileSync(path.join(repo, 'scripts/git-hooks/pre-commit'), '#!/bin/sh\n# old\n');
    writeFileSync(path.join(repo, 'scripts/git-hooks/pre-merge-commit'), '#!/bin/sh\n# legacy\n');

    // 1. Default updateRig only inspects and reports notice without mutating disk
    const defaultUpd = updateRig({ homeDir: fakeHome });
    assert.equal(defaultUpd.updatedRepos.length, 0);
    assert.equal(defaultUpd.pendingRepos.length, 1);
    assert.match(defaultUpd.notice, /Notice: 1 initialized repository\(ies\) have pending agent-rig updates/);
    assert.equal(existsSync(path.join(repo, 'scripts/git-hooks/pre-commit')), true);

    // 2. updateRig with allRepos skips on dirty working tree
    const dirtyUpd = updateRig({ homeDir: fakeHome, allRepos: true });
    assert.equal(dirtyUpd.updatedRepos.length, 0);
    assert.equal(dirtyUpd.skippedRepos.length, 1);
    assert.equal(dirtyUpd.skippedRepos[0].reason, 'dirty');
    assert.match(dirtyUpd.warnings[0], /working tree has uncommitted changes/);
    assert.equal(existsSync(path.join(repo, 'scripts/git-hooks/pre-commit')), true);

    // 3. Clean and commit working tree on main
    spawnSync('git', ['-C', repo, 'add', '-A']);
    spawnSync('git', ['-C', repo, 'commit', '-m', 'chore: initial']);

    // 4. Explicit update with clean working tree updates hooks and cleans legacy files
    const upd = updateRig({ homeDir: fakeHome, allRepos: true });
    assert.equal(upd.updatedRepos.length, 1);
    const updatedAgents = readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
    assert.ok(updatedAgents.includes('# Custom Project Rules'));
    assert.ok(updatedAgents.includes('<!-- AGENT-RIG:START -->'));
    assert.ok(updatedAgents.includes('<!-- AGENT-RIG:END -->'));
    assert.equal(readFileSync(path.join(repo, 'docs/backlog.md'), 'utf8'), '# Custom Backlog\n');
    assert.ok(existsSync(path.join(repo, '.rig/hooks/pre-commit')));
    assert.equal(existsSync(path.join(repo, 'scripts/git-hooks/pre-commit')), false);
    assert.equal(existsSync(path.join(repo, 'scripts/git-hooks/pre-merge-commit')), false);
    assert.equal(existsSync(path.join(repo, 'scripts/git-hooks')), false);
    const hooksPath = spawnSync('git', ['-C', repo, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(hooksPath, '.rig/hooks');
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('lightweight initRepo scaffolds a clean project that passes rig check-docs and rig reflow-docs immediately', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-init-light-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-init-light-home-'));
  try {
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    const res = initRepo(dir, { selfContained: false, worktrees: true, ui: true, homeDir: fakeHome });
    assert.equal(res.hooksConfigured, true);
    assert.ok(existsSync(path.join(dir, 'AGENTS.md')));
    assert.ok(existsSync(path.join(dir, 'docs/backlog.md')));
    assert.ok(existsSync(path.join(dir, 'docs/adr/0001-record-architecture-decisions.md')));
    assert.ok(existsSync(path.join(dir, 'docs/design/mockup-scaffold.html')));
    assert.equal(existsSync(path.join(dir, 'skills')), false);

    const checkLinks = runCheckDocs(dir);
    assert.equal(checkLinks.status, 0, `${checkLinks.stdout}${checkLinks.stderr}`);

    const checkFormat = runReflowDocs(dir, { check: true });
    assert.equal(checkFormat.status, 0, `${checkFormat.stdout}${checkFormat.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('self-contained initRepo bundles skills, subagents, rules, hooks, and linters into the target repo', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-init-self-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-init-self-home-'));
  try {
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });

    // Fail-fast when no harness is detected or specified
    const failDir = mkdtempSync(path.join(tmpdir(), 'rig-fail-fast-'));
    try {
      spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: failDir });
      assert.throws(
        () => initRepo(failDir, { selfContained: true, worktrees: true, homeDir: false }),
        /No harness detected or specified for --self-contained mode\. Pass --harness <antigravity\|claude\|codex\|cursor> or create a harness dot-directory first\./,
      );
    } finally {
      rmSync(failDir, { recursive: true, force: true });
    }

    initRepo(dir, { selfContained: true, worktrees: true, harness: 'claude', homeDir: false });
    const st = statusRepo(dir, { homeDir: fakeHome });
    assert.equal(st.mode, 'self-contained');
    assert.equal(st.skills.local.length, listSkills(path.join(RIG_ROOT, 'skills')).length);
    assert.equal(st.skills.effective.length, listSkills(path.join(RIG_ROOT, 'skills')).length);
    assert.ok(st.skills.effective.includes('rig-onboard'));
    assert.equal('skillsPresent' in st, false);
    assert.equal(st.hooks.local.length, 4);
    assert.equal(st.hooks.effectiveGuards.length, 4);
    assert.equal('hooksPresent' in st, false);
    assert.equal(st.hooks.gitPreCommit, '.rig/hooks/pre-commit');
    assert.equal(st.hooks.gitPreMergeCommit, '.rig/hooks/pre-merge-commit');
    assert.ok(existsSync(path.join(dir, '.claude/agents/verifier.md')));
    assert.ok(existsSync(path.join(dir, '.claude/agents/worker.md')));
    assert.ok(existsSync(path.join(dir, '.claude/rules/contract-change-gate.md')));
    assert.ok(existsSync(path.join(dir, '.rig/bin/rig.mjs')));
    assert.ok(existsSync(path.join(dir, '.rig/hooks/pre-commit')));
    assert.ok(existsSync(path.join(dir, '.rig/hooks/pre-merge-commit')));

    const checkLinks = runCheckDocs(dir);
    assert.equal(checkLinks.status, 0, `${checkLinks.stdout}${checkLinks.stderr}`);
    const checkFormat = runReflowDocs(dir, { check: true });
    assert.equal(checkFormat.status, 0, `${checkFormat.stdout}${checkFormat.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('initRepo on a non-git directory automatically initializes git and registers in state.initializedRepos', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-init-nongit-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-nongit-home-'));
  try {
    const res = initRepo(dir, { worktrees: true, homeDir: fakeHome });
    assert.ok(existsSync(path.join(dir, '.git')));
    assert.equal(res.hooksConfigured, true);
    assert.ok(existsSync(path.join(dir, '.rig/hooks/pre-commit')));
    const hooksPath = spawnSync('git', ['-C', dir, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(hooksPath, '.rig/hooks');

    const state = readRigState(fakeHome);
    assert.ok(state.initializedRepos.includes(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('both Antigravity and Claude Code plugin manifests are valid and point to existing files', () => {
  const agyPlugin = JSON.parse(readFileSync(path.join(RIG_ROOT, 'plugin.json'), 'utf8'));
  assert.equal(agyPlugin.name, 'agent-rig');
  const agyHooks = JSON.parse(readFileSync(path.join(RIG_ROOT, 'hooks.json'), 'utf8'));
  assert.ok(agyHooks['remote-mutation-guard']);
  assert.ok(agyHooks['main-checkout-edits-guard']);
  assert.ok(agyHooks['symlinked-node-modules-guard']);
  assert.ok(agyHooks['secret-exposure-guard']);

  const claudePlugin = JSON.parse(readFileSync(path.join(RIG_ROOT, '.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(claudePlugin.skills, './skills');
  assert.equal(claudePlugin.agents, './agents');
  assert.equal(claudePlugin.hooks, './hooks/claude-hooks.json');
  assert.ok(existsSync(path.join(RIG_ROOT, claudePlugin.skills, 'dispatch/SKILL.md')));
  assert.ok(existsSync(path.join(RIG_ROOT, claudePlugin.agents, 'verifier.md')));
  assert.ok(existsSync(path.join(RIG_ROOT, claudePlugin.agents, 'worker.md')));
  assert.ok(existsSync(path.join(RIG_ROOT, claudePlugin.hooks)));
});

test('loadCatalog, resolveSubagentModel, resolveProfile, and hydrateText enforce data-driven resolution without hardcoded model names', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-profile-home-'));
  try {
    const catalog = loadCatalog(RIG_ROOT);
    assert.ok(catalog.harnesses.antigravity);
    assert.ok(catalog.harnesses.claude);
    assert.ok(catalog.models['gemini-4-carbon']);
    assert.ok(catalog.models['gemini-4-neon']);
    assert.ok(catalog.models['gemini-helium-tiered-xhigh']);
    assert.ok(catalog.models['gemini-helium']);
    assert.ok(catalog.models['gemini-4-hydrogen-tiered-high']);
    assert.ok(catalog.models['gemini-3.5-flash-lite']);
    assert.ok(catalog.models['claude-fable-5-2']);
    assert.ok(catalog.models['claude-opus-5-5']);
    assert.ok(catalog.models['gpt-6.3-astra']);

    // Builtin model mappings
    assert.equal(resolveSubagentModel('antigravity', 'gemini-4-carbon', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'inherit');
    assert.equal(resolveSubagentModel('antigravity', 'gemini-4-neon', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'inherit');
    assert.equal(resolveSubagentModel('antigravity', 'gemini-helium-tiered-xhigh', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'pro');
    assert.equal(resolveSubagentModel('antigravity', 'gemini-helium', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'pro');
    assert.equal(resolveSubagentModel('antigravity', 'gemini-4-hydrogen-tiered-high', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'flash');
    assert.equal(resolveSubagentModel('antigravity', 'gemini-4-hydrogen', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'flash');
    assert.equal(resolveSubagentModel('antigravity', 'gemini-3.5-flash-lite', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'flash_lite');
    assert.equal(resolveSubagentModel('claude', 'claude-fable-5-2', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'fable');
    assert.equal(resolveSubagentModel('claude', 'claude-opus-5-5', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'opus');
    assert.equal(resolveSubagentModel('claude', 'claude-sonnet-5-5', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'sonnet');
    assert.equal(resolveSubagentModel('claude', 'claude-haiku-5-5', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'haiku');

    // Explicit selector wins
    assert.equal(resolveSubagentModel('antigravity', 'gemini-4-neon', 'flash_lite', { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'flash_lite');

    // Custom user-defined model from config
    const customConfig = {
      models: {
        'custom-llama': {
          subagentSelector: {
            antigravity: 'flash',
          },
        },
      },
    };
    assert.equal(resolveSubagentModel('antigravity', 'custom-llama', null, { rigRoot: RIG_ROOT, homeDir: fakeHome, userConfig: customConfig }), 'flash');

    // Fallback for unknown model to harness defaultSubagentSelector
    assert.equal(resolveSubagentModel('antigravity', 'completely-unknown-model', null, { rigRoot: RIG_ROOT, homeDir: fakeHome }), 'inherit');

    // Profile resolution across built-in presets
    const profile = resolveProfile('antigravity', { rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(profile.harness, 'antigravity');
    assert.equal(profile.profileName, 'antigravity-pro');
    assert.deepEqual(Object.keys(profile.roles).sort(), ['architect', 'utility', 'verifier', 'worker']);
    assert.equal(profile.roles.worker.model, 'gemini-helium-tiered-xhigh');
    assert.equal(profile.roles.worker.subagentModel, 'pro');
    assert.equal(profile.roles.worker.effort, 'max');
    assert.equal(profile.roles.verifier.model, 'gemini-4-hydrogen-tiered-high');
    assert.equal(profile.roles.verifier.subagentModel, 'flash');
    assert.equal(profile.roles.utility.model, 'gemini-3.5-flash-lite');
    assert.equal(profile.roles.utility.subagentModel, 'flash_lite');

    const ultraProfile = resolveProfile('antigravity', { profileName: 'antigravity-ultra', rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(ultraProfile.roles.architect.model, 'gemini-4-carbon');
    assert.equal(ultraProfile.roles.worker.model, 'gemini-helium-tiered-xhigh');
    assert.equal(ultraProfile.roles.worker.subagentModel, 'pro');
    assert.equal(ultraProfile.roles.worker.effort, 'max');
    assert.equal(ultraProfile.roles.verifier.model, 'gemini-helium-tiered-xhigh');
    assert.equal(ultraProfile.roles.verifier.subagentModel, 'pro');
    assert.equal(ultraProfile.roles.verifier.effort, 'max');

    const claudePro = resolveProfile('claude', { profileName: 'claude-pro', rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(claudePro.roles.architect.model, 'claude-opus-5-5');
    assert.equal(claudePro.roles.architect.effort, 'medium');
    assert.equal(claudePro.roles.verifier.model, 'claude-sonnet-5-5');
    assert.equal(claudePro.roles.verifier.effort, 'medium');

    const claudeMax = resolveProfile('claude', { profileName: 'claude-max', rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(claudeMax.roles.worker.model, 'claude-sonnet-5-5');
    assert.equal(claudeMax.roles.worker.subagentModel, 'sonnet');
    assert.equal(claudeMax.roles.worker.effort, 'high');
    assert.equal(claudeMax.roles.verifier.effort, 'medium');

    const codexDefault = resolveProfile('codex', { profileName: 'codex-default', rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(codexDefault.roles.architect.model, 'gpt-6.3-astra');
    assert.equal(codexDefault.roles.architect.effort, 'high');
    assert.equal(codexDefault.roles.verifier.model, 'gpt-6.2-sol');
    assert.equal(codexDefault.roles.verifier.effort, 'medium');

    const cursorDefault = resolveProfile('cursor', { profileName: 'cursor-default', rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(cursorDefault.roles.architect.model, 'grok-4-7');
    assert.equal(cursorDefault.roles.architect.effort, 'high');
    assert.equal(cursorDefault.roles.worker.model, 'grok-4-7');
    assert.equal(cursorDefault.roles.verifier.model, 'grok-4-7');
    assert.equal(cursorDefault.roles.verifier.effort, 'medium');
    assert.equal(cursorDefault.roles.utility.model, 'composer-2-5');

    // Hydration replaces all placeholders
    const sampleTemplate = 'Profile: {{RIG_PROFILE}} for {{RIG_HARNESS}}. Worker: {{SUBAGENT_MODEL_WORKER}} ({{MODEL_WORKER}}, {{EFFORT_WORKER}}). Verifier: {{SUBAGENT_MODEL_VERIFIER}}.';
    const hydrated = hydrateText(sampleTemplate, profile);
    assert.equal(hydrated, 'Profile: antigravity-pro for antigravity. Worker: pro (gemini-helium-tiered-xhigh, max). Verifier: flash.');

    // Hydration fails on unresolved token
    assert.throws(
      () => hydrateText('Oops {{UNKNOWN_TOKEN}}', profile),
      /Unresolved template placeholder\(s\) in hydrated content: \{\{UNKNOWN_TOKEN\}\}/,
    );
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('rig profile and rig model resolve inspect, switch, and set profile roles', () => {
  const fakeRig = mkdtempSync(path.join(tmpdir(), 'rig-test-root-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-test-home-'));
  try {
    // Scaffold fake rig root with templates
    mkdirSync(path.join(fakeRig, 'templates'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'skills/dispatch'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'agents'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'rules'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'hooks'), { recursive: true });
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });

    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.json'), path.join(fakeRig, 'templates/profiles.json'));
    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.schema.json'), path.join(fakeRig, 'templates/profiles.schema.json'));
    copyFileSync(path.join(RIG_ROOT, 'plugin.json'), path.join(fakeRig, 'plugin.json'));
    copyFileSync(path.join(RIG_ROOT, 'hooks.json'), path.join(fakeRig, 'hooks.json'));
    writeFileSync(path.join(fakeRig, 'rules/AGENTS.md'), '# Rules\nProfile: {{RIG_PROFILE}}\nWorker: {{MODEL_WORKER}}\n');
    writeFileSync(path.join(fakeRig, 'agents/worker.md'), '# Worker\nProfile: {{RIG_PROFILE}}\nWorker: {{MODEL_WORKER}}\n');
    writeFileSync(path.join(fakeRig, 'skills/dispatch/SKILL.md'), '# Dispatch\nModel: {{SUBAGENT_MODEL_WORKER}}\n');

    // Install rig globally in fakeHome
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'], rigRoot: fakeRig });

    // Initial inspection: no config.json created yet until customized
    assert.equal(existsSync(path.join(fakeHome, '.config/agent-rig/config.json')), false);
    const initialProfiles = listProfiles(fakeRig, { homeDir: fakeHome });
    assert.equal(initialProfiles.activeProfiles.antigravity, 'antigravity-pro');
    assert.equal(initialProfiles.profiles['antigravity-pro'].isActive, true);

    const resolvedWorker = resolveRoleModel('worker', { harness: 'antigravity', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(resolvedWorker.model, 'gemini-helium-tiered-xhigh');
    assert.equal(resolvedWorker.subagentModel, 'pro');

    // Switch profile to antigravity-ultra (stores only pointer in ~/.config/agent-rig/config.json)
    useProfile('antigravity-ultra', { rigRoot: fakeRig, homeDir: fakeHome });
    const afterUse = listProfiles(fakeRig, { homeDir: fakeHome });
    assert.equal(afterUse.activeProfiles.antigravity, 'antigravity-ultra');
    assert.equal(existsSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/rules/AGENTS.md')), false);
    const hydratedWorker = readFileSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/agents/worker.md'), 'utf8');
    assert.match(hydratedWorker, /Profile: antigravity-ultra/);
    assert.match(hydratedWorker, /Worker: gemini-helium-tiered-xhigh/);

    // Update role in profile -> copy-on-write forks built-in preset to pinned antigravity-custom
    setProfileRole('worker', 'claude-opus-5-5', { effort: 'medium', rigRoot: fakeRig, homeDir: fakeHome, harness: 'antigravity' });
    const afterSet = resolveRoleModel('worker', { harness: 'antigravity', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(afterSet.profile, 'antigravity-custom');
    assert.equal(afterSet.model, 'claude-opus-5-5');
    assert.equal(afterSet.subagentModel, 'inherit'); // claude-opus-5-5 mapped to inherit on antigravity
    assert.equal(afterSet.effort, 'medium');
    // Built-in antigravity-ultra remains untouched
    const ultraWorker = resolveRoleModel('worker', { harness: 'antigravity', profileName: 'antigravity-ultra', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(ultraWorker.model, 'gemini-helium-tiered-xhigh');

    const rehydratedWorker = readFileSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/agents/worker.md'), 'utf8');
    assert.match(rehydratedWorker, /Profile: antigravity-custom/);
    assert.match(rehydratedWorker, /Worker: claude-opus-5-5/);

    // Switching back to a built-in preset clears antigravity-custom
    useProfile('antigravity-pro', { rigRoot: fakeRig, homeDir: fakeHome });
    const afterReset = listProfiles(fakeRig, { homeDir: fakeHome });
    assert.equal(afterReset.activeProfiles.antigravity, 'antigravity-pro');
    assert.equal(afterReset.profiles['antigravity-custom'], undefined);
    // Legacy .rig.local.json migration to ~/.config/agent-rig/config.json:
    // strips built-in preset duplicates and maps legacy antigravity-budget -> antigravity-pro
    rmSync(path.join(fakeHome, '.config/agent-rig/config.json'), { force: true });
    writeFileSync(
      path.join(fakeRig, '.rig.local.json'),
      JSON.stringify({
        activeProfiles: { antigravity: 'antigravity-budget', claude: 'claude-pro' },
        profiles: {
          'antigravity-budget': {
            harness: 'antigravity',
            roles: {
              architect: { model: 'gemini-4-argon', effort: 'high' },
              worker: { model: 'gemini-3-8-flash', effort: 'high' },
              verifier: { model: 'gemini-3-8-flash', effort: 'medium' },
              utility: { model: 'gemini-3-8-flash', effort: 'low' },
            },
          },
          'antigravity-pro': {
            harness: 'antigravity',
            roles: {
              architect: { model: 'gemini-4-argon', effort: 'high' },
              worker: { model: 'gemini-4-argon', effort: 'high' },
              verifier: { model: 'gemini-3-8-flash', effort: 'medium' },
              utility: { model: 'gemini-3-8-flash', effort: 'low' },
            },
          },
        },
      }),
    );
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'], rigRoot: fakeRig });
    assert.equal(existsSync(path.join(fakeRig, '.rig.local.json')), false);
    assert.equal(existsSync(path.join(fakeHome, '.config/agent-rig/config.json')), true);
    const migratedWorker = resolveRoleModel('worker', { harness: 'antigravity', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(migratedWorker.profile, 'antigravity-pro');
    assert.equal(migratedWorker.model, 'gemini-helium-tiered-xhigh');
  } finally {
    rmSync(fakeRig, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('sandboxed model resolution falls back to harness-local config mirror when ~/.config/agent-rig is hidden', () => {
  const fakeRig = mkdtempSync(path.join(tmpdir(), 'rig-sandbox-mirror-src-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-sandbox-mirror-home-'));
  try {
    mkdirSync(path.join(fakeRig, 'templates'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'rules'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'agents'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'skills', 'dispatch'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'hooks', 'lib'), { recursive: true });
    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.json'), path.join(fakeRig, 'templates/profiles.json'));
    copyFileSync(path.join(RIG_ROOT, 'plugin.json'), path.join(fakeRig, 'plugin.json'));
    copyFileSync(path.join(RIG_ROOT, 'hooks.json'), path.join(fakeRig, 'hooks.json'));
    writeFileSync(path.join(fakeRig, 'rules/AGENTS.md'), '# Rules\n');
    writeFileSync(path.join(fakeRig, 'agents/worker.md'), '# Worker\nModel: {{MODEL_WORKER}}\n');
    writeFileSync(path.join(fakeRig, 'skills/dispatch/SKILL.md'), '# Dispatch\nModel: {{SUBAGENT_MODEL_WORKER}}\n');

    installRig({ homeDir: fakeHome, harnesses: ['antigravity', 'claude', 'codex', 'cursor'], rigRoot: fakeRig });
    for (const h of ['antigravity', 'claude', 'codex', 'cursor']) {
      assert.equal(existsSync(harnessConfigMirrorPath(h, fakeHome)), true, `mirror missing for ${h}`);
    }

    // Activate antigravity-ultra and claude-max on the host
    useProfile('antigravity-ultra', { rigRoot: fakeRig, homeDir: fakeHome });
    useProfile('claude-max', { rigRoot: fakeRig, homeDir: fakeHome });

    // Simulate sandbox hiding ~/.config/agent-rig (ENOENT) while harness dirs remain readable
    rmSync(path.join(fakeHome, '.config', 'agent-rig'), { recursive: true, force: true });

    const agyWorker = resolveRoleModel('worker', { harness: 'antigravity', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(agyWorker.profile, 'antigravity-ultra');
    assert.equal(agyWorker.model, 'gemini-helium-tiered-xhigh');
    assert.equal(agyWorker.subagentModel, 'pro');

    const claudeWorker = resolveRoleModel('worker', { harness: 'claude', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(claudeWorker.profile, 'claude-max');
    assert.equal(claudeWorker.model, 'claude-sonnet-5-5');
    assert.equal(claudeWorker.subagentModel, 'sonnet');
    assert.equal(claudeWorker.effort, 'high');

    const listed = listProfiles(fakeRig, { homeDir: fakeHome });
    assert.equal(listed.activeProfiles.antigravity, 'antigravity-ultra');
    assert.equal(listed.activeProfiles.claude, 'claude-max');

    // Custom copy-on-write overrides also survive when ~/.config/agent-rig is hidden
    setProfileRole('worker', 'claude-opus-5-5', { effort: 'medium', rigRoot: fakeRig, homeDir: fakeHome, harness: 'antigravity' });
    rmSync(path.join(fakeHome, '.config', 'agent-rig'), { recursive: true, force: true });
    const customWorker = resolveRoleModel('worker', { harness: 'antigravity', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(customWorker.profile, 'antigravity-custom');
    assert.equal(customWorker.model, 'claude-opus-5-5');
    assert.equal(customWorker.subagentModel, 'inherit');

    // Canonical ~/.config/agent-rig/config.json takes precedence over a stale harness mirror
    mkdirSync(path.join(fakeHome, '.config', 'agent-rig'), { recursive: true });
    writeFileSync(
      path.join(fakeHome, '.config', 'agent-rig', 'config.json'),
      JSON.stringify({ activeProfiles: { antigravity: 'antigravity-pro' } }, null, 2) + '\n',
    );
    const canonicalWorker = resolveRoleModel('worker', { harness: 'antigravity', rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(canonicalWorker.profile, 'antigravity-pro');
    assert.equal(canonicalWorker.model, 'gemini-helium-tiered-xhigh');
  } finally {
    rmSync(fakeRig, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('resolveNodeBinary resolves node in systemPath or falls back to execPath', () => {
  // When systemPath has no node, falls back to execPath
  assert.equal(
    resolveNodeBinary({ execPath: '/mock/node/custom', systemPath: '/nonexistent/bin' }),
    '/mock/node/custom',
  );

  // When node is available in systemPath, returns 'node'
  const sysNodeDir = path.dirname(process.execPath);
  assert.equal(
    resolveNodeBinary({ execPath: '/mock/node/custom', systemPath: sysNodeDir }),
    'node',
  );
});

test('buildHookCommand wraps node execution with fail-safe error message', () => {
  const cmd = buildHookCommand('./hooks/guard-remote-mutation.mjs', '--harness=antigravity', {
    nodeBin: '/fake/node',
  });
  assert.match(cmd, /NODE="\/fake\/node"/);
  assert.match(cmd, /Run 'rig update' in your terminal to re-point hooks\./);
  assert.match(cmd, /exec "\$NODE" "\.\/hooks\/guard-remote-mutation\.mjs" --harness=antigravity/);

  // Executing the built command in shell when node does not exist exits 1 with the error message
  const failRun = spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8', env: { PATH: '/empty', HOME: '/empty' } });
  assert.equal(failRun.status, 1);
  assert.match(failRun.stderr, /agent-rig: Node runtime not found at '\/fake\/node'\. Run 'rig update'/);

  // Executing with a valid node (process.execPath) runs successfully
  const scriptFile = path.join(tmpdir(), `rig-test-hook-${Date.now()}.mjs`);
  writeFileSync(scriptFile, 'process.stdout.write("OK");');
  try {
    const passCmd = buildHookCommand(scriptFile, '', { nodeBin: process.execPath });
    const passRun = spawnSync('/bin/sh', ['-c', passCmd], { encoding: 'utf8', env: { ...process.env, HOME: '/empty' } });
    assert.equal(passRun.status, 0);
    assert.equal(passRun.stdout, 'OK');
  } finally {
    rmSync(scriptFile, { force: true });
  }
});

test('hydrateAntigravityHooksJson updates hooks.json commands with wrapped node binary and is idempotent', () => {
  const raw = {
    'remote-mutation-guard': {
      PreToolUse: [
        {
          matcher: 'run_command',
          hooks: [{ type: 'command', command: 'node ./hooks/guard-remote-mutation.mjs --harness=antigravity' }],
        },
      ],
    },
  };

  const hydrated = hydrateAntigravityHooksJson(JSON.stringify(raw), { nodeBin: '/opt/nvm/node' });
  const hookCmd = hydrated['remote-mutation-guard'].PreToolUse[0].hooks[0].command;
  assert.match(hookCmd, /NODE="\/opt\/nvm\/node"/);
  assert.match(hookCmd, /Run 'rig update'/);
  assert.match(hookCmd, /exec "\$NODE" "\.\/hooks\/guard-remote-mutation\.mjs" --harness=antigravity/);

  // Re-hydrating with a different node path updates the existing wrapped command without nesting
  const rehydrated = hydrateAntigravityHooksJson(JSON.stringify(hydrated), { nodeBin: '/new/nvm/node' });
  const rehookCmd = rehydrated['remote-mutation-guard'].PreToolUse[0].hooks[0].command;
  assert.match(rehookCmd, /NODE="\/new\/nvm\/node"/);
  assert.equal(rehookCmd.includes('/opt/nvm/node'), false);
  assert.equal(rehookCmd.split('Run \'rig update\'').length, 2);
});

test('mergeClaudeSettings updates existing agent-rig hooks in place when node binary changes', () => {
  const initialClaude = {
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [
            { type: 'command', command: 'node "/home/user/.claude/hooks/guard-remote-mutation.mjs" --harness=claude' },
            { type: 'command', command: 'my-custom-check.sh' },
          ],
        },
      ],
    },
  };

  const incoming = {
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [
            { type: 'command', command: buildHookCommand('/home/user/.claude/hooks/guard-remote-mutation.mjs', '--harness=claude', { nodeBin: '/new/node' }) },
          ],
        },
      ],
    },
  };

  const merged = mergeClaudeSettings(initialClaude, incoming);
  const bashHooks = merged.hooks.PreToolUse[0].hooks;
  assert.equal(bashHooks.length, 2);
  assert.equal(bashHooks[1].command, 'my-custom-check.sh');
  assert.match(bashHooks[0].command, /NODE="\/new\/node"/);
});

test('buildRigWrapperScript generates executable shell wrapper with fail-safe error message', () => {
  const wrapper = buildRigWrapperScript(path.join(RIG_ROOT, 'bin/rig.mjs'), { nodeBin: '/mock/nvm/node' });
  assert.match(wrapper, /NODE="\/mock\/nvm\/node"/);
  assert.match(wrapper, /Run 'rig update' in your terminal to re-point\./);
  assert.match(wrapper, /exec "\$NODE"/);

  // Executing the wrapper in shell when node does not exist exits 1 with diagnostic
  const failRun = spawnSync('/bin/sh', ['-c', wrapper, '--', 'status', RIG_ROOT], {
    encoding: 'utf8',
    env: { PATH: '/empty', HOME: '/empty' },
  });
  assert.equal(failRun.status, 1);
  assert.match(failRun.stderr, /agent-rig: Node runtime not found at '\/mock\/nvm\/node'\. Run 'rig update'/);

  // Executing with the real process.execPath executes successfully
  const validWrapper = buildRigWrapperScript(path.join(RIG_ROOT, 'bin/rig.mjs'), { nodeBin: process.execPath });
  const validRun = spawnSync('/bin/sh', ['-c', validWrapper, '--', 'status', RIG_ROOT], {
    encoding: 'utf8',
    env: { ...process.env, HOME: '/empty' },
  });
  assert.equal(validRun.status, 0, validRun.stderr);
  assert.equal(JSON.parse(validRun.stdout).hasAgentsMd, true);
});

test('initRepo and updateRepo accept --harness and probe target repo harness', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-harness-opt-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-harness-opt-home-'));
  try {
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });

    // 1. Explicit --harness antigravity on initRepo
    initRepo(dir, { selfContained: true, worktrees: true, harness: 'antigravity', homeDir: fakeHome });
    const workerContent = readFileSync(path.join(dir, '.gemini/agents/worker.md'), 'utf8');
    assert.match(workerContent, /model: pro/);
    assert.match(workerContent, /gemini-helium-tiered-xhigh/);
    assert.equal(workerContent.includes('claude-sonnet-5-5'), false);

    const verifierContent = readFileSync(path.join(dir, '.gemini/agents/verifier.md'), 'utf8');
    assert.match(verifierContent, /model: flash/);
    assert.match(verifierContent, /gemini-4-hydrogen/);

    const dispatchContent = readFileSync(path.join(dir, '.gemini/skills/dispatch/SKILL.md'), 'utf8');
    assert.match(dispatchContent, /subagent tier `pro` → `gemini-helium-tiered-xhigh`/);
    assert.match(dispatchContent, /subagent tier `flash` → `gemini-4-hydrogen-tiered-high`/);
    assert.doesNotMatch(dispatchContent, /target `gemini-helium-tiered-xhigh`/);

    // Links inside self-contained repo retain relative repo structure and pass check-doc-links
    const checkLinks = runCheckDocs(dir);
    assert.equal(checkLinks.status, 0, `${checkLinks.stdout}${checkLinks.stderr}`);

    // 2. updateRepo with explicit harness overrides
    updateRepo(dir, { harness: 'claude', homeDir: fakeHome });
    const updatedWorker = readFileSync(path.join(dir, '.claude/agents/worker.md'), 'utf8');
    assert.match(updatedWorker, /model: sonnet/);
    assert.match(updatedWorker, /claude-sonnet-5-5/);

    // 3. Probing target repo with .gemini directory
    mkdirSync(path.join(dir, '.gemini'), { recursive: true });
    assert.equal(detectRepoHarness(dir), 'antigravity');

    updateRepo(dir, { homeDir: fakeHome }); // probes .gemini -> antigravity
    const probedWorker = readFileSync(path.join(dir, '.gemini/agents/worker.md'), 'utf8');
    assert.match(probedWorker, /model: pro/);
    assert.match(probedWorker, /gemini-helium-tiered-xhigh/);

    // 4. CLI end-to-end init with --harness option
    const cliDir = mkdtempSync(path.join(tmpdir(), 'rig-cli-harness-'));
    const fakeCliHome = mkdtempSync(path.join(tmpdir(), 'rig-cli-home-'));
    try {
      spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: cliDir });
      const cliRes = spawnSync(process.execPath, [
        path.join(RIG_ROOT, 'bin/rig.mjs'),
        'init',
        cliDir,
        '--self-contained',
        '--harness',
        'antigravity',
      ], {
        encoding: 'utf8',
        env: { ...process.env, HOME: fakeCliHome },
      });
      assert.equal(cliRes.status, 0, cliRes.stderr);
      const cliWorker = readFileSync(path.join(cliDir, '.gemini/agents/worker.md'), 'utf8');
      assert.match(cliWorker, /model: pro/);
      assert.match(cliWorker, /gemini-helium-tiered-xhigh/);
    } finally {
      rmSync(cliDir, { recursive: true, force: true });
      rmSync(fakeCliHome, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('installRig rewrites relative inter-doc links for Codex and hydrates repo-relative docs links in global skills', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-links-home-'));
  try {
    const res = installRig({ homeDir: fakeHome, harnesses: ['codex', 'claude'] });
    assert.deepEqual(res.installedHarnesses, ['codex', 'claude']);

    // Global install does NOT write global AGENTS.md for Codex or Claude (rules live in per-repo demarcated blocks)
    assert.equal(existsSync(path.join(fakeHome, '.codex/AGENTS.md')), false);
    assert.equal(existsSync(path.join(fakeHome, '.claude/rules/AGENTS.md')), false);

    // Codex skills must point to repo-relative docs/backlog.md rather than ../../docs/backlog.md
    const codexWrapUpSkill = readFileSync(path.join(fakeHome, '.codex/skills/wrap-up/SKILL.md'), 'utf8');
    assert.match(codexWrapUpSkill, /\[`docs\/backlog\.md`\]\(docs\/backlog\.md\)/);
    assert.equal(codexWrapUpSkill.includes('../../docs/backlog.md'), false);

    // Global Claude skills also rewrite ../../docs/ to repo-relative docs/
    const claudeWrapUpSkill = readFileSync(path.join(fakeHome, '.claude/skills/wrap-up/SKILL.md'), 'utf8');
    assert.match(claudeWrapUpSkill, /\[`docs\/backlog\.md`\]\(docs\/backlog\.md\)/);
    assert.equal(claudeWrapUpSkill.includes('../../docs/backlog.md'), false);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('detectExistingHookManager and getHookChainingGuidance detect hook runners and provide chaining templates', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'rig-hookmgr-'));
  try {
    // Clean directory has no hook manager
    assert.equal(detectExistingHookManager(root), null);

    // Husky detection
    const huskyDir = path.join(root, '.husky');
    mkdirSync(huskyDir);
    const huskyMgr = detectExistingHookManager(root);
    assert.deepEqual(huskyMgr, { type: 'husky', name: 'Husky', path: '.husky' });
    const huskyGuide = getHookChainingGuidance(huskyMgr);
    assert.match(huskyGuide, /\.husky\/pre-commit/);
    assert.match(huskyGuide, /\.\/\.rig\/hooks\/pre-commit "\$@"/);
    rmSync(huskyDir, { recursive: true, force: true });

    // Lefthook detection
    const lefthookFile = path.join(root, 'lefthook.yml');
    writeFileSync(lefthookFile, 'pre-commit:\n  commands:\n');
    const lfMgr = detectExistingHookManager(root);
    assert.deepEqual(lfMgr, { type: 'lefthook', name: 'Lefthook', path: 'lefthook.yml' });
    const lfGuide = getHookChainingGuidance(lfMgr);
    assert.match(lfGuide, /lefthook\.yml/);
    assert.match(lfGuide, /run: \.\/\.rig\/hooks\/pre-commit/);
    rmSync(lefthookFile, { force: true });

    // Python pre-commit detection
    const preCommitFile = path.join(root, '.pre-commit-config.yaml');
    writeFileSync(preCommitFile, 'repos: []\n');
    const pcMgr = detectExistingHookManager(root);
    assert.deepEqual(pcMgr, { type: 'pre-commit', name: 'pre-commit', path: '.pre-commit-config.yaml' });
    const pcGuide = getHookChainingGuidance(pcMgr);
    assert.match(pcGuide, /\.pre-commit-config\.yaml/);
    assert.match(pcGuide, /entry: \.\/\.rig\/hooks\/pre-commit/);
    rmSync(preCommitFile, { force: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('initRepo preserves pre-existing hook runners and avoids destroying git hook configuration unless forced', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-init-hooks-home-'));
  try {
    // Test with .husky
    const { root: huskyRoot, git: gitHusky, cleanup: cleanupHusky } = makeRepoWithHistory('rig-init-husky-');
    try {
      mkdirSync(path.join(huskyRoot, '.husky'));
      const res = initRepo(huskyRoot, { worktrees: true, homeDir: fakeHome });
      assert.equal(res.hooksConfigured, false);
      assert.equal(res.existingHookManager?.name, 'Husky');
      assert.match(res.hookWarning, /Existing git hook manager detected \(Husky/);
      assert.match(res.chainingGuidance, /\.husky\/pre-commit/);
      // core.hooksPath should NOT be set
      const hooksPathRes = gitHusky(huskyRoot, 'config', '--get', 'core.hooksPath');
      assert.notEqual(hooksPathRes.stdout.trim(), '.rig/hooks');
      // Pre-commit script is still scaffolded so the user can chain it
      assert.ok(existsSync(path.join(res.dir, '.rig/hooks/pre-commit')));

      // Re-running with force: true overrides
      const forceRes = initRepo(huskyRoot, { worktrees: true, force: true, homeDir: fakeHome });
      assert.equal(forceRes.hooksConfigured, true);
      assert.equal(gitHusky(huskyRoot, 'config', '--get', 'core.hooksPath').stdout.trim(), '.rig/hooks');
    } finally {
      cleanupHusky();
    }

    // Test with lefthook.yml
    const { root: lfRoot, git: gitLf, cleanup: cleanupLf } = makeRepoWithHistory('rig-init-lf-');
    try {
      writeFileSync(path.join(lfRoot, 'lefthook.yml'), 'pre-commit:\n');
      const res = initRepo(lfRoot, { worktrees: true, homeDir: fakeHome });
      assert.equal(res.hooksConfigured, false);
      assert.equal(res.existingHookManager?.name, 'Lefthook');
      assert.match(res.hookWarning, /Lefthook/);
      assert.match(res.chainingGuidance, /lefthook\.yml/);
      assert.notEqual(gitLf(lfRoot, 'config', '--get', 'core.hooksPath').stdout.trim(), '.rig/hooks');
    } finally {
      cleanupLf();
    }

    // Test with .pre-commit-config.yaml
    const { root: pcRoot, git: gitPc, cleanup: cleanupPc } = makeRepoWithHistory('rig-init-pc-');
    try {
      writeFileSync(path.join(pcRoot, '.pre-commit-config.yaml'), 'repos: []\n');
      const res = initRepo(pcRoot, { worktrees: true, homeDir: fakeHome });
      assert.equal(res.hooksConfigured, false);
      assert.equal(res.existingHookManager?.name, 'pre-commit');
      assert.match(res.hookWarning, /pre-commit/);
      assert.match(res.chainingGuidance, /\.pre-commit-config\.yaml/);
      assert.notEqual(gitPc(pcRoot, 'config', '--get', 'core.hooksPath').stdout.trim(), '.rig/hooks');
    } finally {
      cleanupPc();
    }

    // Test with custom core.hooksPath already configured
    const { root: customRoot, git: gitCustom, cleanup: cleanupCustom } = makeRepoWithHistory('rig-init-custom-');
    try {
      gitCustom(customRoot, 'config', 'core.hooksPath', '.custom-hooks');
      const res = initRepo(customRoot, { worktrees: true, homeDir: fakeHome });
      assert.equal(res.hooksConfigured, false);
      assert.equal(res.existingHookManager?.type, 'custom');
      assert.equal(gitCustom(customRoot, 'config', '--get', 'core.hooksPath').stdout.trim(), '.custom-hooks');
    } finally {
      cleanupCustom();
    }

    // Test that core.hooksPath set to .rig/hooks or scripts/git-hooks is recognized as agent-rig (not custom)
    const { root: rigHooksRoot, git: gitRigHooks, cleanup: cleanupRigHooks } = makeRepoWithHistory('rig-init-righooks-');
    try {
      gitRigHooks(rigHooksRoot, 'config', 'core.hooksPath', '.rig/hooks');
      assert.equal(detectExistingHookManager(rigHooksRoot), null);
      gitRigHooks(rigHooksRoot, 'config', 'core.hooksPath', 'scripts/git-hooks');
      assert.equal(detectExistingHookManager(rigHooksRoot), null);
    } finally {
      cleanupRigHooks();
    }
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('buildRigWrapperScript and buildHookCommand fall back to PATH node or version manager shims when baked node is missing', () => {
  const tmpHome = mkdtempSync(path.join(tmpdir(), 'rig-home-shim-'));
  try {
    // 1. Fallback to PATH node when baked node is missing
    const wrapper = buildRigWrapperScript(path.join(RIG_ROOT, 'bin/rig.mjs'), {
      nodeBin: '/uninstalled/nvm/v99.0.0/bin/node',
    });
    // Running with PATH containing the active Node binary falls back and executes successfully
    const pathFallbackRun = spawnSync('/bin/sh', ['-c', wrapper, '--', 'status', RIG_ROOT], {
      encoding: 'utf8',
      env: { ...process.env, PATH: path.dirname(process.execPath), HOME: '/empty' },
    });
    assert.equal(pathFallbackRun.status, 0, pathFallbackRun.stderr);
    assert.equal(JSON.parse(pathFallbackRun.stdout).hasAgentsMd, true);

    // 2. Fallback to NVM structure in HOME when PATH does not have node
    const nvmBinDir = path.join(tmpHome, '.nvm/versions/node/v99.0.0/bin');
    mkdirSync(nvmBinDir, { recursive: true });
    const mockNvmNode = path.join(nvmBinDir, 'node');
    writeFileSync(mockNvmNode, '#!/bin/sh\necho "NVM_SHIM_OK"\n', { mode: 0o755 });

    const nvmFallbackRun = spawnSync('/bin/sh', ['-c', wrapper, '--', 'arg1'], {
      encoding: 'utf8',
      env: { PATH: '/empty', HOME: tmpHome },
    });
    assert.equal(nvmFallbackRun.status, 0, nvmFallbackRun.stderr);
    assert.equal(nvmFallbackRun.stdout.trim(), 'NVM_SHIM_OK');

    // 3. Fallback to fnm structure in HOME
    const emptyFnmHome = mkdtempSync(path.join(tmpdir(), 'rig-home-fnm-'));
    const fnmHomeCurrent = path.join(emptyFnmHome, '.local/share/fnm/current/bin');
    mkdirSync(fnmHomeCurrent, { recursive: true });
    writeFileSync(path.join(fnmHomeCurrent, 'node'), '#!/bin/sh\necho "FNM_SHIM_OK"\n', { mode: 0o755 });

    const fnmFallbackRun = spawnSync('/bin/sh', ['-c', wrapper, '--', 'arg1'], {
      encoding: 'utf8',
      env: { PATH: '/empty', HOME: emptyFnmHome },
    });
    assert.equal(fnmFallbackRun.status, 0, fnmFallbackRun.stderr);
    assert.equal(fnmFallbackRun.stdout.trim(), 'FNM_SHIM_OK');
    rmSync(emptyFnmHome, { recursive: true, force: true });

    // 4. Fallback in buildHookCommand
    const hookScript = path.join(tmpdir(), `rig-test-hook-fallback-${Date.now()}.mjs`);
    writeFileSync(hookScript, 'process.stdout.write("HOOK_FALLBACK_OK");');
    try {
      const hookCmd = buildHookCommand(hookScript, '', { nodeBin: '/dead/node' });
      const hookRun = spawnSync('/bin/sh', ['-c', hookCmd], {
        encoding: 'utf8',
        env: { PATH: path.dirname(process.execPath), HOME: '/empty' },
      });
      assert.equal(hookRun.status, 0, hookRun.stderr);
      assert.equal(hookRun.stdout, 'HOOK_FALLBACK_OK');
    } finally {
      rmSync(hookScript, { force: true });
    }
  } finally {
    rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('attachRepo configures hooks, re-attaches main, ensures pre-commit hook, and registers in state without worktrees', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-attach-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-fake-home-'));
  try {
    // Detach HEAD on main checkout
    git(root, 'checkout', '--detach', 'HEAD');
    assert.equal(git(root, 'symbolic-ref', '--short', '-q', 'HEAD').stdout.trim(), '');

    // Add AGENTS.md so repo has rig marker
    writeFileSync(path.join(root, 'AGENTS.md'), '# test project\n');

    const res = attachRepo(root, { homeDir: fakeHome });
    assert.equal(res.dir, root);
    assert.equal(res.hooksConfigured, true);
    assert.equal(res.mainCheckoutHead.status, 'attached');
    assert.equal(res.mainCheckoutHead.branch, 'main');
    assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD').stdout.trim(), 'main');
    assert.equal(git(root, 'config', '--get', 'core.hooksPath').stdout.trim(), '.rig/hooks');

    // pre-commit and pre-merge-commit hooks copied and made executable
    const hookPath = path.join(root, '.rig/hooks/pre-commit');
    assert.ok(existsSync(hookPath));
    assert.ok(existsSync(path.join(root, '.rig/hooks/pre-merge-commit')));
    assert.equal(git(root, 'config', '--get', 'branch.main.mergeOptions').stdout.trim(), '--no-ff');

    // Universal and gate rules vendored into repo-local .rig/rules/ (ADR 0004 Decision 4)
    assert.ok(existsSync(path.join(root, '.rig/rules/AGENTS.md')));
    assert.ok(existsSync(path.join(root, '.rig/rules/ui-change-gate.md')));
    assert.ok(existsSync(path.join(root, '.rig/rules/contract-change-gate.md')));

    // Registered in fakeHome state
    assert.ok(readRigState(fakeHome).initializedRepos.includes(root));

    // No worktree spawned
    assert.equal(existsSync(path.join(root, '.worktrees', 'rig-init')), false);

    // Calling attachRepo when targeting a linked worktree resolves main checkout
    const wt = path.join(root, '.worktrees', 'feat-x');
    git(root, 'worktree', 'add', '-q', '-b', 'feature/feat-x', wt, 'main');
    const resWt = attachRepo(wt, { homeDir: fakeHome });
    assert.equal(resWt.dir, root);
    assert.equal(resWt.hooksConfigured, true);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('attachRepo preserves existing hook managers unless forced', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-attach-husky-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-fake-home-'));
  try {
    mkdirSync(path.join(root, '.husky'));
    const res = attachRepo(root, { homeDir: fakeHome });
    assert.equal(res.hooksConfigured, false);
    assert.equal(res.existingHookManager?.name, 'Husky');
    assert.ok(res.hookWarning);
    assert.notEqual(git(root, 'config', '--get', 'core.hooksPath').stdout.trim(), '.rig/hooks');

    // Force override
    const forceRes = attachRepo(root, { homeDir: fakeHome, force: true });
    assert.equal(forceRes.hooksConfigured, true);
    assert.equal(git(root, 'config', '--get', 'core.hooksPath').stdout.trim(), '.rig/hooks');
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('initRepo on already-rigged repository delegates to attachRepo without spawning worktree', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-init-delegate-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-fake-home-'));
  try {
    writeFileSync(path.join(root, 'AGENTS.md'), '# Existing project\n');
    git(root, 'add', 'AGENTS.md');
    git(root, 'commit', '-qm', 'add AGENTS.md');

    // Detach HEAD to ensure attachRepo re-attaches it
    git(root, 'checkout', '--detach', 'HEAD');

    const res = initRepo(root, { worktrees: true, homeDir: fakeHome });
    assert.equal(res.delegatedToAttach, true);
    assert.equal(res.initWorktree, null);
    assert.equal(res.dir, root);
    assert.equal(res.copied.length, 0);
    assert.equal(res.skipped.length, 0);
    assert.equal(res.merged.length, 0);
    assert.equal(res.staged.length, 0);
    assert.equal(res.hooksConfigured, true);
    assert.equal(res.mainCheckoutHead.status, 'attached');
    assert.equal(res.mainCheckoutHead.branch, 'main');
    assert.equal(git(root, 'symbolic-ref', '--short', 'HEAD').stdout.trim(), 'main');
    assert.ok(readRigState(fakeHome).initializedRepos.includes(root));
    assert.equal(existsSync(path.join(root, '.worktrees', 'rig-init')), false);

    // End-to-end CLI execution: rig attach <root> --home <fakeHome>
    const cliRes = spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), 'attach', root, '--home', fakeHome], {
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(cliRes.status, 0, cliRes.stderr);
    assert.match(cliRes.stdout, /rig attach/);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('ejectRepo unsets core.hooksPath, deletes .rig/, prunes state, preserves AGENTS.md and docs, and leaves repo un-rigged', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-eject-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-fake-home-'));
  try {
    // 1. Rig the repo via attachRepo
    writeFileSync(path.join(root, 'AGENTS.md'), '# test project\n');
    mkdirSync(path.join(root, 'docs'), { recursive: true });
    writeFileSync(path.join(root, 'docs/backlog.md'), '# Backlog\n');
    const attachRes = attachRepo(root, { homeDir: fakeHome });
    assert.equal(attachRes.hooksConfigured, true);
    assert.equal(isRiggedRepo(root), true);
    assert.equal(existsSync(path.join(root, '.rig/hooks/pre-commit')), true);
    assert.equal(existsSync(path.join(root, '.rig/hooks/pre-merge-commit')), true);
    assert.equal(git(root, 'config', '--get', 'branch.main.mergeOptions').stdout.trim(), '--no-ff');
    assert.ok(readRigState(fakeHome).initializedRepos.includes(root));

    // 2. Call ejectRepo on main checkout
    const ejectRes = ejectRepo(root, { homeDir: fakeHome });
    assert.equal(ejectRes.dir, root);
    assert.equal(ejectRes.hooksUnset, true);
    assert.ok(ejectRes.removedPaths.includes(path.join(root, '.rig')));
    assert.equal(ejectRes.stateRemoved, true);

    // Verify git config core.hooksPath and branch.main.mergeOptions are unset
    const hooksCfg = git(root, 'config', '--get', 'core.hooksPath');
    assert.equal(hooksCfg.stdout.trim(), '');
    assert.equal(git(root, 'config', '--get', 'branch.main.mergeOptions').stdout.trim(), '');

    // Verify .rig/ is removed
    assert.equal(existsSync(path.join(root, '.rig')), false);

    // Verify removed from state.initializedRepos
    assert.equal(readRigState(fakeHome).initializedRepos.includes(root), false);

    // Verify durable documentation is preserved
    assert.equal(existsSync(path.join(root, 'AGENTS.md')), true);
    assert.equal(existsSync(path.join(root, 'docs/backlog.md')), true);

    // Verify repo is un-rigged
    assert.equal(isRiggedRepo(root), false);

    // 3. Calling ejectRepo again is idempotent
    const secondRes = ejectRepo(root, { homeDir: fakeHome });
    assert.equal(secondRes.dir, root);
    assert.equal(secondRes.hooksUnset, false);
    assert.equal(secondRes.removedPaths.length, 0);
    assert.equal(secondRes.stateRemoved, false);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('ejectRepo and CLI rig eject work from linked worktree and clean legacy scripts/git-hooks', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-eject-wt-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-fake-home-'));
  try {
    // Set up legacy scripts/git-hooks and register in state
    const legacyHooks = path.join(root, 'scripts/git-hooks');
    mkdirSync(legacyHooks, { recursive: true });
    writeFileSync(path.join(legacyHooks, 'pre-commit'), '#!/bin/sh\nexit 0\n');
    git(root, 'config', 'core.hooksPath', 'scripts/git-hooks');
    writeRigState(fakeHome, { initializedRepos: [root] });

    assert.equal(isRiggedRepo(root), true);

    // Add a linked worktree
    const wt = path.join(root, '.worktrees', 'feat-eject');
    git(root, 'worktree', 'add', '-q', '-b', 'feature/feat-eject', wt, 'main');

    // Eject from inside the worktree
    const res = ejectRepo(wt, { homeDir: fakeHome });
    assert.equal(res.dir, root);
    assert.equal(res.hooksUnset, true);
    assert.ok(res.removedPaths.includes(legacyHooks));
    assert.equal(res.stateRemoved, true);
    assert.equal(existsSync(legacyHooks), false);
    assert.equal(isRiggedRepo(root), false);
    assert.equal(isRiggedRepo(wt), false);
    assert.equal(readRigState(fakeHome).initializedRepos.includes(root), false);

    // Re-rig and test CLI end-to-end: rig eject <root> --home <fakeHome>
    attachRepo(root, { homeDir: fakeHome });
    assert.equal(isRiggedRepo(root), true);
    assert.ok(readRigState(fakeHome).initializedRepos.includes(root));

    const cliRes = spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), 'eject', root, '--home', fakeHome], {
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });
    assert.equal(cliRes.status, 0, cliRes.stderr);
    assert.match(cliRes.stdout, /rig eject/);
    assert.equal(isRiggedRepo(root), false);
    assert.equal(readRigState(fakeHome).initializedRepos.includes(root), false);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('validateRepoCleanForUpdate and isSelfContainedRepo validate safety invariants', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-clean-test-'));
  try {
    // 1. isSelfContainedRepo detection
    assert.equal(isSelfContainedRepo(dir), false);
    mkdirSync(path.join(dir, '.rig/hooks'), { recursive: true });
    writeFileSync(path.join(dir, '.rig/hooks/pre-commit'), '#!/bin/sh\n');
    // Lightweight repo has .rig/hooks/pre-commit but is NOT self-contained
    assert.equal(isSelfContainedRepo(dir), false);
    mkdirSync(path.join(dir, '.rig/bin'), { recursive: true });
    writeFileSync(path.join(dir, '.rig/bin/rig.mjs'), '#!/usr/bin/env node\n');
    assert.equal(isSelfContainedRepo(dir), true);

    // 2. validateRepoCleanForUpdate on non-git dir
    const nonGit = mkdtempSync(path.join(tmpdir(), 'rig-nongit-'));
    try {
      const res = validateRepoCleanForUpdate(nonGit);
      assert.equal(res.ok, true);
    } finally {
      rmSync(nonGit, { recursive: true, force: true });
    }

    // 3. validateRepoCleanForUpdate on clean repo on main
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    spawnSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com']);
    spawnSync('git', ['-C', dir, 'config', 'user.name', 'Test']);
    spawnSync('git', ['-C', dir, 'add', '-A']);
    spawnSync('git', ['-C', dir, 'commit', '-m', 'chore: initial']);

    const cleanMain = validateRepoCleanForUpdate(dir);
    assert.equal(cleanMain.ok, true);
    assert.equal(cleanMain.branch, 'main');

    // 4. Untracked files (such as .DS_Store or general untracked files) do not block update
    writeFileSync(path.join(dir, '.DS_Store'), 'mock ds_store');
    writeFileSync(path.join(dir, 'uncommitted.txt'), 'dirty\n');
    const untrackedRes = validateRepoCleanForUpdate(dir);
    assert.equal(untrackedRes.ok, true);
    assert.equal(untrackedRes.branch, 'main');

    // 5. Staged new file makes working tree dirty
    spawnSync('git', ['-C', dir, 'add', 'uncommitted.txt']);
    const stagedDirtyRes = validateRepoCleanForUpdate(dir);
    assert.equal(stagedDirtyRes.ok, false);
    assert.equal(stagedDirtyRes.reason, 'dirty');
    assert.match(stagedDirtyRes.message, /working tree has uncommitted changes/);

    // Commit file so index is clean again
    spawnSync('git', ['-C', dir, 'commit', '-m', 'chore: add uncommitted']);

    // 6. Unstaged tracked modification makes working tree dirty
    writeFileSync(path.join(dir, 'uncommitted.txt'), 'modified tracked content\n');
    const modifiedDirtyRes = validateRepoCleanForUpdate(dir);
    assert.equal(modifiedDirtyRes.ok, false);
    assert.equal(modifiedDirtyRes.reason, 'dirty');
    assert.match(modifiedDirtyRes.message, /working tree has uncommitted changes/);

    // Restore tracked file so it is clean again
    spawnSync('git', ['-C', dir, 'checkout', '--', 'uncommitted.txt']);
    const cleanAgain = validateRepoCleanForUpdate(dir);
    assert.equal(cleanAgain.ok, true);

    // 5. Non-main branch
    spawnSync('git', ['-C', dir, 'checkout', '-b', 'feature/test']);
    const branchRes = validateRepoCleanForUpdate(dir);
    assert.equal(branchRes.ok, false);
    assert.equal(branchRes.reason, 'non-main-branch');
    assert.equal(branchRes.branch, 'feature/test');
    assert.match(branchRes.message, /active branch is 'feature\/test'/);

    // 6. Detached HEAD
    spawnSync('git', ['-C', dir, 'checkout', '--detach', 'HEAD']);
    const detachedRes = validateRepoCleanForUpdate(dir);
    assert.equal(detachedRes.ok, false);
    assert.equal(detachedRes.reason, 'non-main-branch');
    assert.equal(detachedRes.branch, 'HEAD');
    assert.match(detachedRes.message, /active branch is 'detached HEAD'/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkRepoPendingUpdates detects pending updates across lightweight and self-contained repos', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-chk-home-'));
  const lightRepo = mkdtempSync(path.join(tmpdir(), 'rig-chk-light-'));
  const selfRepo = mkdtempSync(path.join(tmpdir(), 'rig-chk-self-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });

    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: lightRepo });
    initRepo(lightRepo, { selfContained: false, worktrees: true, homeDir: fakeHome });

    // Up-to-date lightweight repo has no pending updates
    const lightCheck = checkRepoPendingUpdates(lightRepo, { homeDir: fakeHome });
    assert.equal(lightCheck.hasPendingUpdates, false);
    assert.equal(lightCheck.pendingFiles.length, 0);

    // Modify .rig/hooks/pre-commit in lightweight repo -> detected as pending
    writeFileSync(path.join(lightRepo, '.rig/hooks/pre-commit'), '#!/bin/sh\n# outdated hook\n');
    const lightPending = checkRepoPendingUpdates(lightRepo, { homeDir: fakeHome });
    assert.equal(lightPending.hasPendingUpdates, true);
    assert.ok(lightPending.pendingFiles.some((f) => f.endsWith('.rig/hooks/pre-commit')));

    // Setup self-contained repo
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: selfRepo });
    initRepo(selfRepo, { selfContained: true, worktrees: true, homeDir: fakeHome, harness: 'antigravity' });

    // Fresh self-contained repo has no pending updates
    const selfCheck = checkRepoPendingUpdates(selfRepo, { homeDir: fakeHome });
    assert.equal(selfCheck.hasPendingUpdates, false);

    // Tamper with vendored .rig/bin/rig.mjs
    writeFileSync(path.join(selfRepo, '.rig/bin/rig.mjs'), '#!/usr/bin/env node\n// outdated\n');
    const selfPending = checkRepoPendingUpdates(selfRepo, { homeDir: fakeHome });
    assert.equal(selfPending.hasPendingUpdates, true);
    assert.ok(selfPending.pendingFiles.some((f) => f.endsWith('.rig/bin/rig.mjs')));
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(lightRepo, { recursive: true, force: true });
    rmSync(selfRepo, { recursive: true, force: true });
  }
});

test('updateRepo skips self-copy when dir equals rigRoot instead of throwing ERR_FS_CP_EINVAL', () => {
  const fakeRig = mkdtempSync(path.join(tmpdir(), 'rig-self-upd-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-self-upd-home-'));
  try {
    mkdirSync(path.join(fakeRig, '.rig/hooks'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'templates'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'rules'), { recursive: true });
    copyFileSync(path.join(RIG_ROOT, '.rig/hooks/pre-commit'), path.join(fakeRig, '.rig/hooks/pre-commit'));
    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.json'), path.join(fakeRig, 'templates/profiles.json'));
    copyFileSync(path.join(RIG_ROOT, 'rules/AGENTS.md'), path.join(fakeRig, 'rules/AGENTS.md'));
    writeFileSync(path.join(fakeRig, 'AGENTS.md'), '<!-- AGENT-RIG:START -->\noutdated\n<!-- AGENT-RIG:END -->\n\n# Context\n');

    const res = updateRepo(fakeRig, { rigRoot: fakeRig, harness: 'antigravity', homeDir: fakeHome });
    assert.ok(res.copied.includes(path.join(fakeRig, 'AGENTS.md')));
    const updatedAgents = readFileSync(path.join(fakeRig, 'AGENTS.md'), 'utf8');
    assert.doesNotMatch(updatedAgents, /\boutdated\b/);
    assert.match(updatedAgents, /Universal Agentic Engineering Rules/);
    assert.doesNotMatch(updatedAgents, /antigravity-pro/);
  } finally {
    rmSync(fakeRig, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('detectRepoHarness when both plugin.json and .claude-plugin exist vs. when only .claude-plugin exists', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-detect-harness-'));
  try {
    // 1. Only .claude-plugin exists -> claude
    mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
    assert.equal(detectRepoHarness(dir), 'claude');

    // 2. Both plugin.json (Antigravity plugin manifest) and .claude-plugin exist (like agent-rig itself)
    // -> must not classify as claude solely due to .claude-plugin (returns null)
    writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'agent-rig' }));
    assert.equal(detectRepoHarness(dir), null);

    // 3. .claude directory alone or alongside plugin.json -> claude
    mkdirSync(path.join(dir, '.claude'), { recursive: true });
    assert.equal(detectRepoHarness(dir), 'claude');
    rmSync(path.join(dir, '.claude'), { recursive: true, force: true });

    // 4. .gemini directory overrides and returns antigravity
    mkdirSync(path.join(dir, '.gemini'), { recursive: true });
    assert.equal(detectRepoHarness(dir), 'antigravity');
    rmSync(path.join(dir, '.gemini'), { recursive: true, force: true });

    // 5. Legacy .rig.local.json is ignored by detectRepoHarness
    writeFileSync(path.join(dir, '.rig.local.json'), JSON.stringify({ activeProfiles: { cursor: 'cursor-default' } }));
    assert.equal(detectRepoHarness(dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('updateRepo and checkRepoPendingUpdates when dir === rigRoot refresh AGENTS.md with antigravity profile without vendoring or overwriting templates', () => {
  const fakeRig = mkdtempSync(path.join(tmpdir(), 'rig-self-root-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-self-root-home-'));
  try {
    // Set up a mock agent-rig root repository
    mkdirSync(path.join(fakeRig, '.rig/hooks'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'templates'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'rules'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'skills/dispatch'), { recursive: true });
    mkdirSync(path.join(fakeRig, 'agents'), { recursive: true });
    mkdirSync(path.join(fakeRig, '.claude-plugin'), { recursive: true });
    writeFileSync(path.join(fakeRig, 'plugin.json'), JSON.stringify({ id: 'agent-rig' }));

    copyFileSync(path.join(RIG_ROOT, '.rig/hooks/pre-commit'), path.join(fakeRig, '.rig/hooks/pre-commit'));
    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.json'), path.join(fakeRig, 'templates/profiles.json'));
    copyFileSync(path.join(RIG_ROOT, 'rules/AGENTS.md'), path.join(fakeRig, 'rules/AGENTS.md'));

    // Source template files with unhydrated {{...}} placeholders
    const skillSource = '# Dispatch\nTarget worker: {{MODEL_WORKER}}\nSubagent: {{SUBAGENT_MODEL_WORKER}}\n';
    writeFileSync(path.join(fakeRig, 'skills/dispatch/SKILL.md'), skillSource);

    const workerSource = '# Worker\nExecution tier model: {{MODEL_WORKER}}\n';
    writeFileSync(path.join(fakeRig, 'agents/worker.md'), workerSource);

    const ruleSource = '# UI Gate\nProfile: {{RIG_PROFILE}}\n';
    writeFileSync(path.join(fakeRig, 'rules/ui-change-gate.md'), ruleSource);

    // Initial outdated AGENTS.md
    writeFileSync(
      path.join(fakeRig, 'AGENTS.md'),
      '<!-- AGENT-RIG:START -->\noutdated\n<!-- AGENT-RIG:END -->\n\n# Project Context\n',
    );

    // 1. checkRepoPendingUpdates should detect AGENTS.md pending update, but NOT vendored files or source templates
    const pendingBefore = checkRepoPendingUpdates(fakeRig, { rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(pendingBefore.hasPendingUpdates, true);
    assert.deepEqual(pendingBefore.pendingFiles, [path.join(fakeRig, 'AGENTS.md')]);

    // 2. updateRepo on fakeRig with dir === rigRoot without explicit harness (should default to antigravity)
    const res = updateRepo(fakeRig, { rigRoot: fakeRig, homeDir: fakeHome });
    assert.ok(res.copied.includes(path.join(fakeRig, 'AGENTS.md')));

    // AGENTS.md is refreshed with profile-agnostic universal rules and relative links (skills/..., agents/..., rules/...)
    const updatedAgents = readFileSync(path.join(fakeRig, 'AGENTS.md'), 'utf8');
    assert.doesNotMatch(updatedAgents, /\boutdated\b/);
    assert.match(updatedAgents, /four canonical execution tiers/);
    assert.doesNotMatch(updatedAgents, /antigravity-pro/);
    assert.doesNotMatch(updatedAgents, /gemini-4-hydrogen/);
    assert.doesNotMatch(updatedAgents, /gemini-helium/);
    assert.match(updatedAgents, /\(skills\/merge-to-main\/SKILL\.md\)/);
    assert.match(updatedAgents, /\(agents\/verifier\.md\)/);
    assert.match(updatedAgents, /\(rules\/ui-change-gate\.md\)/);

    // Source templates in skills/, agents/, rules/ must NOT be overwritten or hydrated
    assert.equal(readFileSync(path.join(fakeRig, 'skills/dispatch/SKILL.md'), 'utf8'), skillSource);
    assert.equal(readFileSync(path.join(fakeRig, 'agents/worker.md'), 'utf8'), workerSource);
    assert.equal(readFileSync(path.join(fakeRig, 'rules/ui-change-gate.md'), 'utf8'), ruleSource);

    // Static rig assets must NOT be vendored into .rig/bin/rig.mjs or .rig/templates/
    assert.equal(existsSync(path.join(fakeRig, '.rig/bin/rig.mjs')), false);
    assert.equal(existsSync(path.join(fakeRig, '.rig/templates/profiles.json')), false);

    // 3. checkRepoPendingUpdates after updateRepo should report clean (no pending updates)
    const pendingAfter = checkRepoPendingUpdates(fakeRig, { rigRoot: fakeRig, homeDir: fakeHome });
    assert.equal(pendingAfter.hasPendingUpdates, false);
    assert.equal(pendingAfter.pendingFiles.length, 0);
  } finally {
    rmSync(fakeRig, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('updateRig selective execution: allRepos and repoDir update clean repos and skip non-main/dirty repos with warnings', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-sel-home-'));
  const cleanRepo = mkdtempSync(path.join(tmpdir(), 'rig-sel-clean-'));
  const branchRepo = mkdtempSync(path.join(tmpdir(), 'rig-sel-branch-'));
  const dirtyRepo = mkdtempSync(path.join(tmpdir(), 'rig-sel-dirty-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });

    // Initialize all 3 repos
    for (const r of [cleanRepo, branchRepo, dirtyRepo]) {
      spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: r });
      spawnSync('git', ['-C', r, 'config', 'user.email', 'test@example.com']);
      spawnSync('git', ['-C', r, 'config', 'user.name', 'Test']);
      initRepo(r, { selfContained: false, worktrees: true, homeDir: fakeHome });
      writeFileSync(path.join(r, 'tracked.txt'), 'initial content\n');
      spawnSync('git', ['-C', r, 'add', '-A']);
      spawnSync('git', ['-C', r, 'commit', '-m', 'chore: initial']);
    }

    // Put branchRepo on a feature branch
    spawnSync('git', ['-C', branchRepo, 'checkout', '-b', 'feature/test']);

    // Make dirtyRepo dirty with uncommitted tracked changes
    writeFileSync(path.join(dirtyRepo, 'tracked.txt'), 'dirty uncommitted work\n');

    // Introduce an outdated hook in cleanRepo to trigger pending, plus untracked .DS_Store
    writeFileSync(path.join(cleanRepo, '.DS_Store'), 'mock ds_store');
    writeFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), '#!/bin/sh\n# outdated\n');
    spawnSync('git', ['-C', cleanRepo, 'add', '.rig/hooks/pre-commit']);
    spawnSync('git', ['-C', cleanRepo, 'commit', '-m', 'chore: outdated hook']);

    // 1. Default updateRig: inspects all 3, mutates none, returns notice and up-to-date list
    const defRes = updateRig({ homeDir: fakeHome });
    assert.equal(defRes.updatedRepos.length, 0);
    assert.equal(defRes.skippedRepos.length, 0);
    assert.equal(defRes.pendingRepos.length, 1);
    assert.equal(defRes.pendingRepos[0].dir, cleanRepo);
    assert.equal(defRes.upToDateRepos.length, 2);
    assert.match(defRes.notice, /have pending agent-rig updates/);
    assert.match(readFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated/);

    // 1b. Up-to-date dirty and non-main repos short-circuit cleanly with zero warnings
    const upToDateDirtyRes = updateRig({ homeDir: fakeHome, repoDir: dirtyRepo });
    assert.equal(upToDateDirtyRes.updatedRepos.length, 0);
    assert.equal(upToDateDirtyRes.skippedRepos.length, 0);
    assert.equal(upToDateDirtyRes.warnings.length, 0);
    assert.equal(upToDateDirtyRes.upToDateRepos.length, 1);
    assert.equal(upToDateDirtyRes.upToDateRepos[0].dir, dirtyRepo);

    const upToDateBranchRes = updateRig({ homeDir: fakeHome, repoDir: branchRepo });
    assert.equal(upToDateBranchRes.updatedRepos.length, 0);
    assert.equal(upToDateBranchRes.skippedRepos.length, 0);
    assert.equal(upToDateBranchRes.warnings.length, 0);
    assert.equal(upToDateBranchRes.upToDateRepos.length, 1);
    assert.equal(upToDateBranchRes.upToDateRepos[0].dir, branchRepo);

    // Introduce pending updates in dirtyRepo and branchRepo so cleanliness/branch guards trigger
    writeFileSync(path.join(dirtyRepo, '.rig/hooks/pre-commit'), '#!/bin/sh\n# outdated dirty\n');
    writeFileSync(path.join(branchRepo, '.rig/hooks/pre-commit'), '#!/bin/sh\n# outdated branch\n');
    spawnSync('git', ['-C', branchRepo, 'add', '.rig/hooks/pre-commit']);
    spawnSync('git', ['-C', branchRepo, 'commit', '-m', 'chore: outdated hook on branch']);

    // 2. updateRig with repoDir targeting dirtyRepo (with pending updates) -> skipped with warning
    const targetDirtyRes = updateRig({ homeDir: fakeHome, repoDir: dirtyRepo });
    assert.equal(targetDirtyRes.updatedRepos.length, 0);
    assert.equal(targetDirtyRes.upToDateRepos.length, 0);
    assert.equal(targetDirtyRes.skippedRepos.length, 1);
    assert.equal(targetDirtyRes.skippedRepos[0].reason, 'dirty');
    assert.equal(targetDirtyRes.warnings.length, 1);
    assert.match(targetDirtyRes.warnings[0], /working tree has uncommitted changes/);

    // 3. updateRig with repoDir targeting branchRepo (with pending updates) -> skipped with warning
    const targetBranchRes = updateRig({ homeDir: fakeHome, repoDir: branchRepo });
    assert.equal(targetBranchRes.updatedRepos.length, 0);
    assert.equal(targetBranchRes.upToDateRepos.length, 0);
    assert.equal(targetBranchRes.skippedRepos.length, 1);
    assert.equal(targetBranchRes.skippedRepos[0].reason, 'non-main-branch');
    assert.equal(targetBranchRes.warnings.length, 1);
    assert.match(targetBranchRes.warnings[0], /active branch is 'feature\/test'/);

    // 4. updateRig with repoDir targeting cleanRepo -> updated and auto-committed
    const targetCleanRes = updateRig({ homeDir: fakeHome, repoDir: cleanRepo });
    assert.equal(targetCleanRes.updatedRepos.length, 1);
    assert.equal(targetCleanRes.upToDateRepos.length, 0);
    assert.equal(targetCleanRes.skippedRepos.length, 0);
    assert.equal(targetCleanRes.warnings.length, 0);
    assert.doesNotMatch(readFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated/);
    assert.equal(targetCleanRes.updatedRepos[0].committed, true);
    assert.ok(targetCleanRes.updatedRepos[0].commitSha);
    const cleanStatus = spawnSync('git', ['-C', cleanRepo, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(cleanStatus, '');
    const fullStatus = spawnSync('git', ['-C', cleanRepo, 'status', '--porcelain'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(fullStatus, '?? .DS_Store');
    const lastCommitMsg = spawnSync('git', ['-C', cleanRepo, 'log', '-1', '--pretty=%B'], { encoding: 'utf8' }).stdout.trim();
    assert.match(lastCommitMsg, /chore\(rig\): update agent-rig repository assets/);
    assert.match(lastCommitMsg, /Unmandated-call: none/);

    // Calling updateRig again when repo has no pending updates short-circuits as up to date
    const noopRes = updateRig({ homeDir: fakeHome, repoDir: cleanRepo });
    assert.equal(noopRes.updatedRepos.length, 0);
    assert.equal(noopRes.upToDateRepos.length, 1);
    assert.equal(noopRes.upToDateRepos[0].dir, cleanRepo);
    const noopCommitMsg = spawnSync('git', ['-C', cleanRepo, 'log', '-1', '--pretty=%B'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(noopCommitMsg, lastCommitMsg);

    // CLI output reports no-op updates explicitly as up to date
    const cliNoop = spawnSync(
      process.execPath,
      [path.join(RIG_ROOT, 'bin/rig.mjs'), 'update', '--repo', cleanRepo, '--home', fakeHome],
      { encoding: 'utf8', env: { ...process.env, HOME: fakeHome } },
    );
    assert.equal(cliNoop.status, 0, cliNoop.stderr);
    assert.match(cliNoop.stdout, /repos refreshed: 0, up to date: 1/);

    // 5. updateRig with allRepos: true -> cleanRepo updated and auto-committed, branchRepo and dirtyRepo skipped
    // Outdate cleanRepo again to re-test allRepos
    writeFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), '#!/bin/sh\n# outdated again\n');
    spawnSync('git', ['-C', cleanRepo, 'add', '.rig/hooks/pre-commit']);
    spawnSync('git', ['-C', cleanRepo, 'commit', '-m', 'chore: outdated hook again']);

    const allRes = updateRig({ homeDir: fakeHome, allRepos: true });
    assert.equal(allRes.updatedRepos.length, 1);
    assert.equal(allRes.updatedRepos[0].dir, cleanRepo);
    assert.equal(allRes.updatedRepos[0].committed, true);
    assert.ok(allRes.updatedRepos[0].commitSha);
    const allCleanStatus = spawnSync('git', ['-C', cleanRepo, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(allCleanStatus, '');
    const allFullStatus = spawnSync('git', ['-C', cleanRepo, 'status', '--porcelain'], { encoding: 'utf8' }).stdout.trim();
    assert.equal(allFullStatus, '?? .DS_Store');
    assert.equal(allRes.skippedRepos.length, 2);
    assert.ok(allRes.skippedRepos.some((s) => s.dir === branchRepo && s.reason === 'non-main-branch'));
    assert.ok(allRes.skippedRepos.some((s) => s.dir === dirtyRepo && s.reason === 'dirty'));
    assert.equal(allRes.warnings.length, 2);
    assert.doesNotMatch(readFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated/);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(cleanRepo, { recursive: true, force: true });
    rmSync(branchRepo, { recursive: true, force: true });
    rmSync(dirtyRepo, { recursive: true, force: true });
  }
});

test('templates/ci/rig-verify.yml exists and defines GitHub Actions PR/push verification steps', () => {
  const templatePath = path.join(RIG_ROOT, 'templates/ci/rig-verify.yml');
  assert.ok(existsSync(templatePath), 'templates/ci/rig-verify.yml must exist');
  const content = readFileSync(templatePath, 'utf8');
  assert.match(content, /name:\s*rig-verify/);
  assert.match(content, /pull_request:/);
  assert.match(content, /npm test/);
  assert.match(content, /check-doc-links/);
  assert.match(content, /reflow-docs --check/);
});

test('multi-environment self-contained repository lifecycle across all 4 harnesses: layout, update, attach, and eject', () => {
  const HARNESSES = [
    { id: 'antigravity', dotDir: '.gemini' },
    { id: 'claude', dotDir: '.claude' },
    { id: 'codex', dotDir: '.codex' },
    { id: 'cursor', dotDir: '.cursor' },
  ];

  for (const h of HARNESSES) {
    const repo = mkdtempSync(path.join(tmpdir(), `rig-self-${h.id}-`));
    const fakeHome = mkdtempSync(path.join(tmpdir(), `rig-home-${h.id}-`));
    try {
      installRig({ homeDir: fakeHome, harnesses: [h.id] });
      const git = (cwd, ...args) =>
        spawnSync('git', args, {
          cwd,
          encoding: 'utf8',
          env: { ...process.env, HOME: fakeHome, PATH: `${path.join(fakeHome, '.local/bin')}:${process.env.PATH}` },
        });
      git(repo, 'init', '-q', '-b', 'main');
      git(repo, 'config', 'user.email', 'test@example.com');
      git(repo, 'config', 'user.name', 'Test');

      // 1. Initialize self-contained repo for this harness
      const res = initRepo(repo, { selfContained: true, worktrees: true, harness: h.id, homeDir: fakeHome });
      assert.equal(res.hooksConfigured, true);
      assert.equal(isSelfContainedRepo(repo), true);

      // Verify .rig/ layout
      for (const f of VENDORED_RIG_FILES) {
        assert.ok(existsSync(path.join(repo, f.dest)), `expected ${f.dest} to exist in self-contained repo for ${h.id}`);
      }
      assert.equal(existsSync(path.join(repo, '.rig/hooks/hook-io.mjs')), false);
      assert.ok(existsSync(path.join(repo, '.rig/hooks/pre-commit')));

      // Verify harness dotDir layout
      const dotPath = path.join(repo, h.dotDir);
      assert.ok(existsSync(path.join(dotPath, 'skills/dispatch/SKILL.md')));
      assert.ok(existsSync(path.join(dotPath, 'agents/worker.md')));
      assert.ok(existsSync(path.join(dotPath, 'agents/verifier.md')));
      assert.ok(existsSync(path.join(dotPath, 'rules/contract-change-gate.md')));
      if (h.id === 'claude') {
        assert.ok(existsSync(path.join(dotPath, 'settings.json')));
        assert.ok(existsSync(path.join(dotPath, 'hooks/guard-remote-mutation.mjs')));
      }

      // Verify doc linters pass
      const checkDocs = runCheckDocs(repo);
      assert.equal(checkDocs.status, 0, `${h.id} checkDocs failed: ${checkDocs.stdout}${checkDocs.stderr}`);
      const reflowDocs = runReflowDocs(repo, { check: true });
      assert.equal(reflowDocs.status, 0, `${h.id} reflowDocs failed: ${reflowDocs.stdout}${reflowDocs.stderr}`);

      // Commit initial files so working tree is clean on main
      git(repo, 'add', '-A');
      git(repo, 'commit', '-qm', 'chore: initial self-contained setup');

      // 2. Tamper with a vendored .rig file and a vendored harness skill, commit them, and verify update auto-commits on main
      writeFileSync(path.join(repo, '.rig/bin/rig.mjs'), '#!/usr/bin/env node\n// outdated vendored rig\n');
      writeFileSync(path.join(dotPath, 'skills/dispatch/SKILL.md'), '# outdated dispatch skill\n');
      git(repo, 'add', '-A');
      git(repo, 'commit', '-qm', 'chore: tamper vendored files');

      const pending = checkRepoPendingUpdates(repo, { harness: h.id, homeDir: fakeHome });
      assert.equal(pending.hasPendingUpdates, true);
      assert.ok(pending.pendingFiles.some((f) => f.endsWith('.rig/bin/rig.mjs')));
      assert.ok(pending.pendingFiles.some((f) => f.endsWith('skills/dispatch/SKILL.md')));

      const upd = updateRepo(repo, { harness: h.id, autoCommit: true, homeDir: fakeHome });
      assert.equal(upd.committed, true, upd.commitError);
      assert.ok(upd.copied.some((f) => f.endsWith('.rig/bin/rig.mjs')));
      assert.doesNotMatch(readFileSync(path.join(repo, '.rig/bin/rig.mjs'), 'utf8'), /\/\/ outdated vendored rig/);
      assert.doesNotMatch(readFileSync(path.join(dotPath, 'skills/dispatch/SKILL.md'), 'utf8'), /# outdated dispatch skill/);
      assert.equal(checkRepoPendingUpdates(repo, { harness: h.id, homeDir: fakeHome }).hasPendingUpdates, false);
      assert.equal(git(repo, 'status', '--porcelain').stdout.trim(), '');

      // 3. Test rig attach: detach HEAD and unset hooksPath, then attach restores them
      git(repo, 'checkout', '--detach', 'HEAD');
      git(repo, 'config', '--unset', 'core.hooksPath');
      const attachRes = attachRepo(repo, { homeDir: fakeHome });
      assert.equal(attachRes.hooksConfigured, true);
      assert.equal(attachRes.mainCheckoutHead.status, 'attached');
      assert.equal(git(repo, 'config', '--get', 'core.hooksPath').stdout.trim(), '.rig/hooks');
      assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD').stdout.trim(), 'main');
      assert.ok(readRigState(fakeHome).initializedRepos.includes(repo));

      // 4. Test rig eject: unsets hooksPath, deletes .rig, prunes state, preserves AGENTS.md and docs
      const ejectRes = ejectRepo(repo, { homeDir: fakeHome });
      assert.equal(ejectRes.hooksUnset, true);
      assert.equal(existsSync(path.join(repo, '.rig')), false);
      assert.equal(git(repo, 'config', '--get', 'core.hooksPath').stdout.trim(), '');
      assert.equal(readRigState(fakeHome).initializedRepos.includes(repo), false);
      assert.equal(isRiggedRepo(repo), false);
      assert.ok(existsSync(path.join(repo, 'AGENTS.md')));
      assert.ok(existsSync(path.join(repo, 'docs/backlog.md')));
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(fakeHome, { recursive: true, force: true });
    }
  }
});

test('non-rig machine simulation with sanitized PATH and isolated empty HOME protects main/master while allowing feature and merge commits', () => {
  const PRE_COMMIT = path.resolve(RIG_ROOT, '.rig/hooks/pre-commit');

  // Subcase A: Pure shell fallback (no rig, no node on PATH) across both main and master
  for (const branchName of ['main', 'master']) {
    const root = mkdtempSync(path.join(tmpdir(), `rig-nonrig-${branchName}-`));
    const emptyHome = mkdtempSync(path.join(tmpdir(), 'rig-empty-home-'));
    const safeEnv = {
      PATH: '/usr/bin:/bin',
      HOME: emptyHome,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    };
    const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env: safeEnv });
    try {
      git(root, 'init', '-q', '-b', branchName);
      git(root, 'config', 'user.email', 'test@example.com');
      git(root, 'config', 'user.name', 'Test');

      // Standard lightweight rigged repo: pre-commit and pre-merge-commit shims only, NO .rig/bin/rig.mjs
      mkdirSync(path.join(root, '.rig/hooks'), { recursive: true });
      copyFileSync(PRE_COMMIT, path.join(root, '.rig/hooks/pre-commit'));
      chmodSync(path.join(root, '.rig/hooks/pre-commit'), 0o755);
      const PRE_MERGE_COMMIT = path.resolve(RIG_ROOT, '.rig/hooks/pre-merge-commit');
      copyFileSync(PRE_MERGE_COMMIT, path.join(root, '.rig/hooks/pre-merge-commit'));
      chmodSync(path.join(root, '.rig/hooks/pre-merge-commit'), 0o755);
      git(root, 'config', 'core.hooksPath', '.rig/hooks');

      // 1. Initial commit on unborn repo succeeds on main/master
      writeFileSync(path.join(root, 'init.txt'), 'initial');
      git(root, 'add', 'init.txt');
      const initRes = git(root, 'commit', '-m', 'chore: initial commit');
      assert.equal(initRes.status, 0, initRes.stderr);

      // 2. Direct non-merge commit on main/master is refused
      writeFileSync(path.join(root, 'init.txt'), 'illegal change');
      git(root, 'add', 'init.txt');
      const directRes = git(root, 'commit', '-m', 'illegal direct commit');
      assert.notEqual(directRes.status, 0);
      assert.match(directRes.stderr, new RegExp(`pre-commit: refusing direct commit in the main checkout on ${branchName}\\.`));
      git(root, 'reset', '--hard', 'HEAD');

      // 3. Commit on feature branch is permitted
      git(root, 'checkout', '-b', `feature/test-${branchName}`);
      writeFileSync(path.join(root, 'feat.txt'), 'feature content');
      git(root, 'add', 'feat.txt');
      const featRes = git(root, 'commit', '-m', 'feat: feature branch commit');
      assert.equal(featRes.status, 0, featRes.stderr);

      // 4. Unstamped merge onto main/master is blocked, and stamped merge is permitted
      git(root, 'checkout', branchName);
      const featSha = git(root, 'rev-parse', `feature/test-${branchName}`).stdout.trim();
      const blockedAutoMerge = git(root, 'merge', '--no-ff', '-m', 'blocked', `feature/test-${branchName}`);
      assert.notEqual(blockedAutoMerge.status, 0);
      assert.match(blockedAutoMerge.stderr, new RegExp(`pre-merge-commit: refusing merge onto ${branchName}`));
      git(root, 'merge', '--abort');

      mkdirSync(path.join(root, '.git/rig/verified'), { recursive: true });
      writeFileSync(path.join(root, `.git/rig/verified/${featSha}.json`), JSON.stringify({ sha: featSha }));
      const mergeNoCommit = git(root, 'merge', '--no-commit', '--no-ff', `feature/test-${branchName}`);
      assert.equal(mergeNoCommit.status, 0, mergeNoCommit.stderr);
      const mergeRes = git(root, 'commit', '-m', `Merge branch 'feature/test-${branchName}' into ${branchName}`);
      assert.equal(mergeRes.status, 0, mergeRes.stderr);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(emptyHome, { recursive: true, force: true });
    }
  }

  // Subcase B: Non-rig machine with self-contained repo fallback (node is available, but NO rig CLI on PATH, empty HOME)
  const selfRepo = mkdtempSync(path.join(tmpdir(), 'rig-sim-self-'));
  const selfEmptyHome = mkdtempSync(path.join(tmpdir(), 'rig-sim-home-'));
  const isolatedNodeBin = mkdtempSync(path.join(tmpdir(), 'rig-sim-node-'));
  symlinkSync(process.execPath, path.join(isolatedNodeBin, 'node'));

  const nodeEnv = {
    PATH: `${isolatedNodeBin}:/usr/bin:/bin`,
    HOME: selfEmptyHome,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const gitNode = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env: nodeEnv });
  try {
    gitNode(selfRepo, 'init', '-q', '-b', 'main');
    gitNode(selfRepo, 'config', 'user.email', 'test@example.com');
    gitNode(selfRepo, 'config', 'user.name', 'Test');
    initRepo(selfRepo, { selfContained: true, worktrees: true, harness: 'antigravity', homeDir: false });

    // Initial commit
    gitNode(selfRepo, 'add', '-A');
    const initCommit = gitNode(selfRepo, 'commit', '-m', 'chore: initial self-contained setup');
    assert.equal(initCommit.status, 0, initCommit.stderr);

    // 1. Direct code commit on main in root checkout is refused by runPreCommitHook via vendored rig.mjs
    writeFileSync(path.join(selfRepo, 'app.js'), 'console.log("direct root edit");\n');
    gitNode(selfRepo, 'add', 'app.js');
    const directRes = gitNode(selfRepo, 'commit', '-m', 'feat: direct root commit');
    assert.notEqual(directRes.status, 0);
    assert.match(directRes.stderr, /refusing direct commit in the main checkout/);
    gitNode(selfRepo, 'reset', '--hard', 'HEAD');

    // 2. Doc-only commit on main in root checkout passes doc linters and succeeds
    writeFileSync(path.join(selfRepo, 'docs/backlog.md'), '# Backlog\n\n- Task 1.\n');
    gitNode(selfRepo, 'add', 'docs/backlog.md');
    const docCommit = gitNode(selfRepo, 'commit', '-m', 'docs: update backlog');
    assert.equal(docCommit.status, 0, docCommit.stderr);

    // 3. Feature branch in linked worktree: feature commit succeeds, merge commit onto main succeeds
    const wt = path.join(selfRepo, '.worktrees/sim-wt');
    gitNode(selfRepo, 'worktree', 'add', '-q', '-b', 'feature/sim-feature', wt, 'main');
    writeFileSync(path.join(wt, 'feature.js'), 'export const feat = true;\n');
    const gitWt = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env: nodeEnv });
    gitWt(wt, 'add', 'feature.js');
    const featCommit = gitWt(wt, 'commit', '-m', 'feat: feature commit');
    assert.equal(featCommit.status, 0, featCommit.stderr);

    // Unstamped merge onto main is blocked by vendored rig.mjs
    const blockedMerge = gitNode(selfRepo, 'merge', '--no-ff', '-m', 'blocked merge', 'feature/sim-feature');
    assert.notEqual(blockedMerge.status, 0);
    assert.match(blockedMerge.stderr, /has not been stamped by the Cold Verifier/);
    gitNode(selfRepo, 'merge', '--abort');

    // Stamp inside worktree using vendored .rig/bin/rig.mjs (no global rig CLI needed)
    const vendoredStamp = spawnSync(
      path.join(isolatedNodeBin, 'node'),
      [path.join(selfRepo, '.rig/bin/rig.mjs'), 'verify-stamp', wt],
      { encoding: 'utf8', env: nodeEnv },
    );
    assert.equal(vendoredStamp.status, 0, vendoredStamp.stderr);

    const mergeNoCommit = gitNode(selfRepo, 'merge', '--no-commit', '--no-ff', 'feature/sim-feature');
    assert.equal(mergeNoCommit.status, 0, mergeNoCommit.stderr);
    const mergeCommit = gitNode(selfRepo, 'commit', '-m', "Merge branch 'feature/sim-feature' into main");
    assert.equal(mergeCommit.status, 0, mergeCommit.stderr);
  } finally {
    rmSync(selfRepo, { recursive: true, force: true });
    rmSync(selfEmptyHome, { recursive: true, force: true });
    rmSync(isolatedNodeBin, { recursive: true, force: true });
  }
});

test('CLI rig update --all and rig update --repo update clean repos on main and reject dirty or feature branch repos with warnings without mutating files', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-cli-upd-home-'));
  const cleanRepo = mkdtempSync(path.join(tmpdir(), 'rig-cli-clean-'));
  const dirtyRepo = mkdtempSync(path.join(tmpdir(), 'rig-cli-dirty-'));
  const branchRepo = mkdtempSync(path.join(tmpdir(), 'rig-cli-branch-'));

  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const runRig = (...args) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });

  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });

    for (const r of [cleanRepo, dirtyRepo, branchRepo]) {
      git(r, 'init', '-q', '-b', 'main');
      git(r, 'config', 'user.email', 'test@example.com');
      git(r, 'config', 'user.name', 'Test');
      initRepo(r, { selfContained: false, worktrees: true, homeDir: fakeHome });
      writeFileSync(path.join(r, 'tracked.txt'), 'initial content\n');
      git(r, 'add', '-A');
      git(r, 'commit', '-qm', 'chore: initial');

      // Make .rig/hooks/pre-commit outdated in all 3 repos and commit so working trees start clean
      writeFileSync(path.join(r, '.rig/hooks/pre-commit'), '#!/bin/sh\n# outdated shim\n');
      git(r, 'add', '-A');
      git(r, 'commit', '-qm', 'chore: outdated shim');
    }

    // Put branchRepo on feature branch
    git(branchRepo, 'checkout', '-b', 'feature/isolated-branch');

    // Make dirtyRepo dirty with uncommitted tracked changes
    writeFileSync(path.join(dirtyRepo, 'tracked.txt'), 'dirty uncommitted work\n');

    // cleanRepo has an untracked .DS_Store file which must not block update
    writeFileSync(path.join(cleanRepo, '.DS_Store'), 'mock macos metadata');

    // 1. CLI rig update --repo targeting dirtyRepo
    const dirtyRes = runRig('update', '--repo', dirtyRepo, '--home', fakeHome);
    assert.match(dirtyRes.stderr + dirtyRes.stdout, /working tree has uncommitted changes/);
    // Crucial: file must NOT have been mutated
    assert.match(readFileSync(path.join(dirtyRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated shim/);

    // 2. CLI rig update --repo targeting branchRepo
    const branchRes = runRig('update', '--repo', branchRepo, '--home', fakeHome);
    assert.match(branchRes.stderr + branchRes.stdout, /active branch is 'feature\/isolated-branch'/);
    // Crucial: file must NOT have been mutated
    assert.match(readFileSync(path.join(branchRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated shim/);

    // 3. CLI rig update --repo targeting cleanRepo
    const cleanRes = runRig('update', '--repo', cleanRepo, '--home', fakeHome);
    assert.match(cleanRes.stdout, /rig update: synced/);
    assert.doesNotMatch(readFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated shim/);
    assert.equal(git(cleanRepo, 'status', '--porcelain', '--untracked-files=no').stdout.trim(), '');
    assert.equal(git(cleanRepo, 'status', '--porcelain').stdout.trim(), '?? .DS_Store');
    const cleanCommitMsg = git(cleanRepo, 'log', '-1', '--pretty=%B').stdout.trim();
    assert.match(cleanCommitMsg, /chore\(rig\): update agent-rig repository assets/);
    assert.match(cleanCommitMsg, /Unmandated-call: none/);

    // 4. CLI rig update --all
    // Make cleanRepo outdated again so we can test --all
    writeFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), '#!/bin/sh\n# outdated again\n');
    git(cleanRepo, 'add', '.rig/hooks/pre-commit');
    git(cleanRepo, 'commit', '-qm', 'chore: outdated again');

    const allRes = runRig('update', '--all', '--home', fakeHome);
    assert.match(allRes.stdout, /rig update: synced/);
    assert.match(allRes.stderr + allRes.stdout, /working tree has uncommitted changes/);
    assert.match(allRes.stderr + allRes.stdout, /active branch is 'feature\/isolated-branch'/);

    // cleanRepo updated and auto-committed, dirtyRepo and branchRepo still untouched
    assert.doesNotMatch(readFileSync(path.join(cleanRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated again/);
    assert.equal(git(cleanRepo, 'status', '--porcelain', '--untracked-files=no').stdout.trim(), '');
    assert.equal(git(cleanRepo, 'status', '--porcelain').stdout.trim(), '?? .DS_Store');
    const allCommitMsg = git(cleanRepo, 'log', '-1', '--pretty=%B').stdout.trim();
    assert.match(allCommitMsg, /chore\(rig\): update agent-rig repository assets/);
    assert.match(readFileSync(path.join(dirtyRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated shim/);
    assert.match(readFileSync(path.join(branchRepo, '.rig/hooks/pre-commit'), 'utf8'), /# outdated shim/);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(cleanRepo, { recursive: true, force: true });
    rmSync(dirtyRepo, { recursive: true, force: true });
    rmSync(branchRepo, { recursive: true, force: true });
  }
});

test('rig handles foreign system, editor, and metadata files without throwing ENOTDIR or EISDIR', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-home-foreign-'));
  const fakeRigRoot = mkdtempSync(path.join(tmpdir(), 'rig-root-foreign-'));

  try {
    // Scaffold minimal rig structure in fakeRigRoot
    mkdirSync(path.join(fakeRigRoot, 'templates'), { recursive: true });
    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.json'), path.join(fakeRigRoot, 'templates/profiles.json'));
    copyFileSync(path.join(RIG_ROOT, 'plugin.json'), path.join(fakeRigRoot, 'plugin.json'));

    mkdirSync(path.join(fakeRigRoot, 'skills/dispatch'), { recursive: true });
    writeFileSync(path.join(fakeRigRoot, 'skills/dispatch/SKILL.md'), '# Dispatch\n');
    mkdirSync(path.join(fakeRigRoot, 'skills/wrap-up'), { recursive: true });
    writeFileSync(path.join(fakeRigRoot, 'skills/wrap-up/SKILL.md'), '# Wrap up\n');

    // Plant foreign system files in skills/
    writeFileSync(path.join(fakeRigRoot, 'skills/.DS_Store'), 'macos metadata');
    writeFileSync(path.join(fakeRigRoot, 'skills/.directory'), 'kde metadata');
    writeFileSync(path.join(fakeRigRoot, 'skills/desktop.ini'), 'windows metadata');
    writeFileSync(path.join(fakeRigRoot, 'skills/Thumbs.db'), 'windows thumbnails');
    writeFileSync(path.join(fakeRigRoot, 'skills/notes.txt'), 'not a skill\n');

    // Plant editor artifacts inside skill directories
    writeFileSync(path.join(fakeRigRoot, 'skills/dispatch/.DS_Store'), 'nested macos metadata');
    writeFileSync(path.join(fakeRigRoot, 'skills/dispatch/SKILL.md~'), 'backup');
    writeFileSync(path.join(fakeRigRoot, 'skills/dispatch/.SKILL.md.swp'), 'vim swap');

    // Plant rules and agents with foreign artifacts
    mkdirSync(path.join(fakeRigRoot, 'rules'), { recursive: true });
    writeFileSync(path.join(fakeRigRoot, 'rules/contract-change-gate.md'), '# Contract Gate\n');
    writeFileSync(path.join(fakeRigRoot, 'rules/.DS_Store'), 'macos metadata');
    writeFileSync(path.join(fakeRigRoot, 'rules/.directory'), 'kde metadata');
    writeFileSync(path.join(fakeRigRoot, 'rules/contract-change-gate.md~'), 'backup');

    mkdirSync(path.join(fakeRigRoot, 'agents'), { recursive: true });
    writeFileSync(path.join(fakeRigRoot, 'agents/verifier.md'), '# Verifier\n');
    writeFileSync(path.join(fakeRigRoot, 'agents/.DS_Store'), 'macos metadata');
    writeFileSync(path.join(fakeRigRoot, 'agents/verifier.md~'), 'backup');

    // 1. Verify listSkills filters all non-skill and foreign entries
    const skills = listSkills(path.join(fakeRigRoot, 'skills'));
    assert.deepEqual(skills, ['dispatch', 'wrap-up']);

    // 2. Verify isIgnoredFsEntry
    assert.equal(isIgnoredFsEntry('.DS_Store'), true);
    assert.equal(isIgnoredFsEntry('.directory'), true);
    assert.equal(isIgnoredFsEntry('desktop.ini'), true);
    assert.equal(isIgnoredFsEntry('Thumbs.db'), true);
    assert.equal(isIgnoredFsEntry('SKILL.md~'), true);
    assert.equal(isIgnoredFsEntry('#SKILL.md#'), true);
    assert.equal(isIgnoredFsEntry('SKILL.md.swp'), true);
    assert.equal(isIgnoredFsEntry('SKILL.md.orig'), true);
    assert.equal(isIgnoredFsEntry('SKILL.md'), false);
    assert.equal(isIgnoredFsEntry('dispatch'), false);

    // 3. installRig must succeed without ENOTDIR / EISDIR
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    const res = installRig({
      homeDir: fakeHome,
      harnesses: ['antigravity'],
      force: false,
      rigRoot: fakeRigRoot,
    });
    assert.ok(res);

    // Verify installed plugin does not contain foreign artifacts
    const installedSkills = readdirSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/skills'));
    assert.deepEqual(installedSkills.sort(), ['dispatch', 'wrap-up']);
    assert.equal(existsSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/skills/.DS_Store')), false);
    assert.equal(existsSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/skills/dispatch/.DS_Store')), false);
    assert.equal(existsSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/skills/dispatch/SKILL.md~')), false);

    assert.equal(existsSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/rules')), false);

    const installedAgents = readdirSync(path.join(fakeHome, '.gemini/config/plugins/agent-rig/agents'));
    assert.deepEqual(installedAgents, ['verifier.md']);

    // 4. updateRig must also succeed cleanly with foreign metadata/editor files
    const updateRes = updateRig({
      homeDir: fakeHome,
      rigRoot: fakeRigRoot,
    });
    assert.ok(updateRes);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(fakeRigRoot, { recursive: true, force: true });
  }
});

test('statusRepo reports mode (attached vs self-contained vs unrigged) with local and global asset breakdown', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-status-home-'));
  const fakeRigRoot = mkdtempSync(path.join(tmpdir(), 'rig-status-rig-root-'));
  const attachedRepo = mkdtempSync(path.join(tmpdir(), 'rig-status-attached-'));
  const unriggedRepo = mkdtempSync(path.join(tmpdir(), 'rig-status-unrigged-'));

  try {
    // 1. Unrigged repository (even with its own custom AGENTS.md and third-party .husky core.hooksPath)
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: unriggedRepo });
    spawnSync('git', ['-C', unriggedRepo, 'config', 'core.hooksPath', '.husky']);
    writeFileSync(path.join(unriggedRepo, 'AGENTS.md'), '# Custom Unrigged Project Instructions\n');
    const unriggedStatus = statusRepo(unriggedRepo, { homeDir: fakeHome, rigRoot: fakeRigRoot });
    assert.equal(unriggedStatus.mode, 'unrigged');
    assert.equal(unriggedStatus.upToDate, null);
    assert.deepEqual(unriggedStatus.pendingUpdates, []);
    assert.equal(unriggedStatus.hasAgentsMd, true);
    rmSync(path.join(unriggedRepo, 'AGENTS.md'), { force: true });
    assert.equal(statusRepo(unriggedRepo, { homeDir: fakeHome, rigRoot: fakeRigRoot }).hasAgentsMd, false);
    assert.equal(unriggedStatus.skills.effective.length, 0);
    assert.equal(unriggedStatus.skills.local.length, 0);
    assert.equal(unriggedStatus.skills.global.length, 0);
    assert.equal('skillsPresent' in unriggedStatus, false);
    assert.equal(unriggedStatus.hooks.effectiveGuards.length, 0);
    assert.equal(unriggedStatus.hooks.local.length, 0);
    assert.equal(unriggedStatus.hooks.global.length, 0);
    assert.equal('hooksPresent' in unriggedStatus, false);
    assert.equal(unriggedStatus.hooks.gitPreCommit, null);

    // 2. Populate fakeRigRoot (including templates/profiles.json and plugin.json for real Antigravity install)
    mkdirSync(path.join(fakeRigRoot, 'templates'), { recursive: true });
    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.json'), path.join(fakeRigRoot, 'templates/profiles.json'));
    copyFileSync(path.join(RIG_ROOT, 'plugin.json'), path.join(fakeRigRoot, 'plugin.json'));
    mkdirSync(path.join(fakeRigRoot, 'skills', 'dispatch'), { recursive: true });
    writeFileSync(path.join(fakeRigRoot, 'skills', 'dispatch', 'SKILL.md'), '# dispatch');
    mkdirSync(path.join(fakeRigRoot, 'skills', 'wrap-up'), { recursive: true });
    writeFileSync(path.join(fakeRigRoot, 'skills', 'wrap-up', 'SKILL.md'), '# wrap-up');
    mkdirSync(path.join(fakeRigRoot, 'hooks'), { recursive: true });
    writeFileSync(path.join(fakeRigRoot, 'hooks', 'guard-main-checkout-edits.mjs'), '// hook');

    // 3. Attached repository (lightweight) with zero installed harnesses must NOT fabricate global skills or hooks
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: attachedRepo });
    writeFileSync(path.join(attachedRepo, 'AGENTS.md'), '# Attached Repo\n');
    attachRepo(attachedRepo, { homeDir: fakeHome });

    // Even after installRig runs with zero detected harnesses (without recording installedSkills)
    installRig({ homeDir: fakeHome, rigRoot: fakeRigRoot });
    const zeroHarnessStatus = statusRepo(attachedRepo, { homeDir: fakeHome, rigRoot: fakeRigRoot });
    assert.equal(zeroHarnessStatus.mode, 'attached');
    assert.deepEqual(zeroHarnessStatus.skills.global, []);
    assert.deepEqual(zeroHarnessStatus.skills.effective, []);
    assert.deepEqual(zeroHarnessStatus.hooks.global, []);
    assert.deepEqual(zeroHarnessStatus.hooks.effectiveGuards, []);

    // Custom rigRoot is forwarded to isSelfContainedRepo
    const customSkillRepo = mkdtempSync(path.join(tmpdir(), 'rig-status-custom-sc-'));
    try {
      spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: customSkillRepo });
      mkdirSync(path.join(fakeRigRoot, 'skills', 'custom-rig-skill'), { recursive: true });
      writeFileSync(path.join(fakeRigRoot, 'skills', 'custom-rig-skill', 'SKILL.md'), '# custom');
      mkdirSync(path.join(customSkillRepo, '.claude', 'skills', 'custom-rig-skill'), { recursive: true });
      writeFileSync(path.join(customSkillRepo, '.claude', 'skills', 'custom-rig-skill', 'SKILL.md'), '# custom');
      mkdirSync(path.join(customSkillRepo, '.rig', 'hooks'), { recursive: true });
      writeFileSync(path.join(customSkillRepo, '.rig', 'hooks', 'pre-commit'), '#!/bin/sh\n');
      assert.equal(statusRepo(customSkillRepo, { homeDir: fakeHome, rigRoot: fakeRigRoot }).mode, 'self-contained');
      assert.equal(statusRepo(customSkillRepo, { homeDir: fakeHome, rigRoot: RIG_ROOT }).mode, 'attached');
      rmSync(path.join(fakeRigRoot, 'skills', 'custom-rig-skill'), { recursive: true, force: true });
    } finally {
      rmSync(customSkillRepo, { recursive: true, force: true });
    }

    // 4. Codex-only install reports skills.global without fabricating hook guards
    const codexHome = mkdtempSync(path.join(tmpdir(), 'rig-status-codex-home-'));
    try {
      mkdirSync(path.join(codexHome, '.codex'), { recursive: true });
      installRig({ harnesses: ['codex'], homeDir: codexHome, rigRoot: fakeRigRoot });
      const codexStatus = statusRepo(attachedRepo, { homeDir: codexHome, rigRoot: fakeRigRoot });
      assert.deepEqual(codexStatus.skills.global, ['dispatch', 'wrap-up']);
      assert.deepEqual(codexStatus.hooks.global, []);
    } finally {
      rmSync(codexHome, { recursive: true, force: true });
    }

    // 5. Actually install Antigravity in fakeHome (fixes prior `harness:` typo masked by fabrication)
    installRig({
      harnesses: ['antigravity'],
      homeDir: fakeHome,
      rigRoot: fakeRigRoot,
    });

    const attachedStatus = statusRepo(attachedRepo, { homeDir: fakeHome, rigRoot: fakeRigRoot });
    assert.equal(attachedStatus.mode, 'attached');
    assert.equal(attachedStatus.hasAgentsMd, true);
    assert.deepEqual(attachedStatus.skills.local, []);
    assert.deepEqual(attachedStatus.skills.global, ['dispatch', 'wrap-up']);
    assert.deepEqual(attachedStatus.skills.effective, ['dispatch', 'wrap-up']);
    assert.equal('skillsPresent' in attachedStatus, false);
    assert.deepEqual(attachedStatus.hooks.local, []);
    assert.deepEqual(attachedStatus.hooks.global, [
      'guard-main-checkout-edits.mjs',
      'guard-remote-mutation.mjs',
      'guard-secret-exposure.mjs',
      'guard-symlinked-node-modules.mjs',
    ]);
    assert.deepEqual(attachedStatus.hooks.effectiveGuards, [
      'guard-main-checkout-edits.mjs',
      'guard-remote-mutation.mjs',
      'guard-secret-exposure.mjs',
      'guard-symlinked-node-modules.mjs',
    ]);
    assert.equal('hooksPresent' in attachedStatus, false);
    assert.equal(attachedStatus.hooks.gitPreCommit, '.rig/hooks/pre-commit');

    // 4. Test CLI output invocation with --home
    const cliRes = spawnSync(
      process.execPath,
      [path.join(RIG_ROOT, 'bin/rig.mjs'), 'status', attachedRepo, '--home', fakeHome],
      { encoding: 'utf8', env: { ...process.env, HOME: fakeHome } },
    );
    assert.equal(cliRes.status, 0, cliRes.stderr);
    const parsedCli = JSON.parse(cliRes.stdout.trim());
    assert.equal(parsedCli.mode, 'attached');
    assert.deepEqual(parsedCli.skills.effective, ['dispatch', 'wrap-up']);
    assert.equal('skillsPresent' in parsedCli, false);
    assert.equal('hooksPresent' in parsedCli, false);
    assert.deepEqual(parsedCli.hooks.effectiveGuards, [
      'guard-main-checkout-edits.mjs',
      'guard-remote-mutation.mjs',
      'guard-secret-exposure.mjs',
      'guard-symlinked-node-modules.mjs',
    ]);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(fakeRigRoot, { recursive: true, force: true });
    rmSync(attachedRepo, { recursive: true, force: true });
    rmSync(unriggedRepo, { recursive: true, force: true });
  }
});

test('statusRepo reports upToDate and repo-relative pendingUpdates for rigged repositories', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-status-drift-home-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-status-drift-repo-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });

    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    spawnSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
    spawnSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
    initRepo(repo, { selfContained: false, worktrees: true, homeDir: fakeHome });

    // 1. Freshly initialized repo is up to date
    const freshStatus = statusRepo(repo, { homeDir: fakeHome, rigRoot: RIG_ROOT });
    assert.equal(freshStatus.mode, 'self-contained');
    assert.equal(freshStatus.upToDate, true);
    assert.deepEqual(freshStatus.pendingUpdates, []);

    // 2. Modifying a managed hook flags drift with repo-relative POSIX paths
    writeFileSync(path.join(repo, '.rig/hooks/pre-commit'), '#!/bin/sh\n# tampered\n');
    const tamperedHookStatus = statusRepo(repo, { homeDir: fakeHome, rigRoot: RIG_ROOT });
    assert.equal(tamperedHookStatus.upToDate, false);
    assert.deepEqual(tamperedHookStatus.pendingUpdates, ['.rig/hooks/pre-commit']);

    // 3. Adding an unindexed doc flags stale AGENT-RIG:DOCS block in AGENTS.md
    writeFileSync(path.join(repo, 'docs', 'new-guide.md'), '# New Guide\n\nSummary line.\n');
    const staleDocsStatus = statusRepo(repo, { homeDir: fakeHome, rigRoot: RIG_ROOT });
    assert.equal(staleDocsStatus.upToDate, false);
    assert.ok(staleDocsStatus.pendingUpdates.includes('.rig/hooks/pre-commit'));
    assert.ok(staleDocsStatus.pendingUpdates.includes('AGENTS.md'));

    // 4. Updating restores upToDate: true
    spawnSync('git', ['-C', repo, 'add', '-A']);
    spawnSync('git', ['-C', repo, 'commit', '--no-verify', '-m', 'chore: drift snapshot']);
    const updRes = updateRig({ homeDir: fakeHome, repoDir: repo, rigRoot: RIG_ROOT });
    assert.equal(updRes.updatedRepos.length, 1);
    assert.equal(updRes.upToDateRepos.length, 0);

    const cleanStatus = statusRepo(repo, { homeDir: fakeHome, rigRoot: RIG_ROOT });
    assert.equal(cleanStatus.upToDate, true);
    assert.deepEqual(cleanStatus.pendingUpdates, []);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('hydrateText evaluates structural RIG:IF, RIG:ELIF, RIG:ELSE, and != conditionals with fail-closed validation', () => {
  // 1. Basic IF/ELSE
  const tpl1 = '<!-- RIG:IF harness=antigravity -->\nAntigravity\n<!-- RIG:ELSE -->\nOther\n<!-- RIG:ENDIF -->';
  assert.equal(hydrateText(tpl1, null, { harness: 'antigravity' }), 'Antigravity');
  assert.equal(hydrateText(tpl1, null, { harness: 'claude' }), 'Other');

  // 2. Comma-separated value list
  const tpl2 = '<!-- RIG:IF harness=antigravity,claude -->\nNative\n<!-- RIG:ELSE -->\nLinked\n<!-- RIG:ENDIF -->';
  assert.equal(hydrateText(tpl2, null, { harness: 'antigravity' }), 'Native');
  assert.equal(hydrateText(tpl2, null, { harness: 'claude' }), 'Native');
  assert.equal(hydrateText(tpl2, null, { harness: 'codex' }), 'Linked');
  assert.equal(hydrateText(tpl2, null, { harness: 'cursor' }), 'Linked');
  assert.equal(hydrateText(tpl2, null, { harness: 'agensi' }), 'Linked');

  // 3. Negation operator !=
  const tpl3 = '<!-- RIG:IF distribution!=standalone -->\nRig Mode\n<!-- RIG:ELSE -->\nStandalone Mode\n<!-- RIG:ENDIF -->';
  assert.equal(hydrateText(tpl3, null, { distribution: 'rig' }), 'Rig Mode');
  assert.equal(hydrateText(tpl3, null, { distribution: 'standalone' }), 'Standalone Mode');

  // 4. ELIF chains
  const tplElif = [
    '<!-- RIG:IF harness=antigravity -->',
    'Branch A',
    '<!-- RIG:ELIF harness=claude -->',
    'Branch B',
    '<!-- RIG:ELIF harness=codex,cursor -->',
    'Branch C',
    '<!-- RIG:ELSE -->',
    'Branch D',
    '<!-- RIG:ENDIF -->',
  ].join('\n');
  assert.equal(hydrateText(tplElif, null, { harness: 'antigravity' }), 'Branch A');
  assert.equal(hydrateText(tplElif, null, { harness: 'claude' }), 'Branch B');
  assert.equal(hydrateText(tplElif, null, { harness: 'codex' }), 'Branch C');
  assert.equal(hydrateText(tplElif, null, { harness: 'cursor' }), 'Branch C');
  assert.equal(hydrateText(tplElif, null, { harness: 'agensi' }), 'Branch D');

  // 5. Default distribution is 'rig'
  const tplDef = '<!-- RIG:IF distribution=rig -->\nDefault Rig\n<!-- RIG:ELSE -->\nNot Rig\n<!-- RIG:ENDIF -->';
  assert.equal(hydrateText(tplDef, null), 'Default Rig');

  // 6. Inline comments
  const tplInline = 'Run <!-- RIG:IF distribution=rig -->rig check-docs<!-- RIG:ELSE -->scripts/check-doc-links.mjs<!-- RIG:ENDIF --> now.';
  assert.equal(hydrateText(tplInline, null, { distribution: 'rig' }), 'Run rig check-docs now.');
  assert.equal(hydrateText(tplInline, null, { distribution: 'standalone' }), 'Run scripts/check-doc-links.mjs now.');

  // 7. Newline normalization (/\n{3,}/g -> \n\n)
  const tplNewlines = '# Header\n\n\n<!-- RIG:IF distribution=standalone -->\nStandalone Only\n<!-- RIG:ENDIF -->\n\n\n## Section\n';
  const out = hydrateText(tplNewlines, null, { distribution: 'rig' });
  assert.equal(out, '# Header\n\n## Section\n');
  assert.doesNotMatch(out, /\n{3,}/);

  // 8. Fail-closed errors
  // Unbalanced IF / missing ENDIF
  assert.throws(
    () => hydrateText('<!-- RIG:IF harness=claude -->Unclosed block', null),
    /Unbalanced <!-- RIG:IF --> block: missing matching <!-- RIG:ENDIF -->/,
  );
  // Misplaced ELIF
  assert.throws(
    () => hydrateText('<!-- RIG:ELIF harness=claude -->', null),
    /Misplaced <!-- RIG:ELIF/,
  );
  // Misplaced ELSE
  assert.throws(
    () => hydrateText('<!-- RIG:ELSE -->', null),
    /Misplaced <!-- RIG:ELSE -->/,
  );
  // Misplaced ENDIF
  assert.throws(
    () => hydrateText('<!-- RIG:ENDIF -->', null),
    /Misplaced <!-- RIG:ENDIF -->/,
  );
  // ELIF after ELSE
  assert.throws(
    () => hydrateText('<!-- RIG:IF harness=claude -->A<!-- RIG:ELSE -->B<!-- RIG:ELIF harness=codex -->C<!-- RIG:ENDIF -->', null),
    /Misplaced <!-- RIG:ELIF.*after <!-- RIG:ELSE -->/,
  );
  // Duplicate ELSE
  assert.throws(
    () => hydrateText('<!-- RIG:IF harness=claude -->A<!-- RIG:ELSE -->B<!-- RIG:ELSE -->C<!-- RIG:ENDIF -->', null),
    /Duplicate <!-- RIG:ELSE -->/,
  );
  // Unknown condition key
  assert.throws(
    () => hydrateText('<!-- RIG:IF foo=bar -->Content<!-- RIG:ENDIF -->', null),
    /Unknown condition key: "foo"/,
  );
  // Malformed condition expression
  assert.throws(
    () => hydrateText('<!-- RIG:IF harness==claude -->Content<!-- RIG:ENDIF -->', null),
    /Malformed condition expression/,
  );
  assert.throws(
    () => hydrateText('<!-- RIG:IF harness= -->Content<!-- RIG:ENDIF -->', null),
    /Malformed condition expression/,
  );
  assert.throws(
    () => hydrateText('<!-- RIG:IF -->Content<!-- RIG:ENDIF -->', null),
    /Missing condition expression/,
  );
  // Leftover RIG comments
  assert.throws(
    () => hydrateText('Text <!-- RIG:UNKNOWN -->', null),
    /Unknown conditional directive/,
  );
  assert.throws(
    () => hydrateText('Text <!-- RIG: -->', null),
    /Leftover RIG comment/,
  );
});

test('hydrating all canonical rules, agents, and skills Markdown files across harnesses and distributions succeeds and passes reflow-docs --check', () => {
  const dirs = ['rules', 'agents', 'skills'];
  const mdFiles = [];

  function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (full.endsWith('.md')) {
        mdFiles.push(full);
      }
    }
  }

  for (const d of dirs) {
    walk(path.join(RIG_ROOT, d));
  }

  assert.ok(mdFiles.length >= 10, `Expected at least 10 canonical md files, found ${mdFiles.length}`);

  const harnesses = ['antigravity', 'claude', 'codex', 'cursor', 'agensi'];
  const distributions = ['rig', 'standalone'];
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-hydrate-all-home-'));
  try {
    const baseProfile = resolveProfile('antigravity', { rigRoot: RIG_ROOT, homeDir: fakeHome });

    let combinationCount = 0;
    for (const file of mdFiles) {
      const raw = readFileSync(file, 'utf8');
      for (const harness of harnesses) {
        const profile = harness === 'agensi' ? baseProfile : resolveProfile(harness, { rigRoot: RIG_ROOT, homeDir: fakeHome });
        for (const distribution of distributions) {
          const hydrated = hydrateText(raw, profile, { harness, distribution });
          assert.doesNotMatch(hydrated, /<!--\s*RIG:/, `Leftover RIG comment in ${file} for harness=${harness}, distribution=${distribution}`);
          assert.doesNotMatch(hydrated, /\{\{[A-Z0-9_]+\}\}/, `Leftover placeholder in ${file} for harness=${harness}, distribution=${distribution}`);
          assert.doesNotMatch(hydrated, /\n{3,}/, `Consecutive 3+ newlines in ${file} for harness=${harness}, distribution=${distribution}`);

          const reflowed = reflowMarkdown(hydrated);
          assert.equal(
            reflowed,
            hydrated,
            `Hydrated Markdown does not match reflowMarkdown in ${file} for harness=${harness}, distribution=${distribution}`,
          );
          combinationCount++;
        }
      }
    }

    assert.equal(combinationCount, mdFiles.length * harnesses.length * distributions.length);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('checkRepoPendingUpdates and updateRepo prune obsolete skills from self-contained repositories', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-prune-self-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-prune-self-home-'));
  try {
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    spawnSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com']);
    spawnSync('git', ['-C', dir, 'config', 'user.name', 'Test']);

    initRepo(dir, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });
    spawnSync('git', ['-C', dir, 'add', '-A']);
    spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'initial']);

    // Simulate a legacy retired skill present in .claude/skills/backlog-audit
    const legacySkillDir = path.join(dir, '.claude/skills/backlog-audit');
    mkdirSync(legacySkillDir, { recursive: true });
    writeFileSync(path.join(legacySkillDir, 'SKILL.md'), '---\nname: backlog-audit\n---\n# Legacy\n', 'utf8');

    // Also add a project-owned custom skill inside .claude/skills/my-project-skill
    const customSkillDir = path.join(dir, '.claude/skills/my-project-skill');
    mkdirSync(customSkillDir, { recursive: true });
    writeFileSync(path.join(customSkillDir, 'SKILL.md'), '---\nname: my-project-skill\n---\n# Custom\n', 'utf8');

    const pending = checkRepoPendingUpdates(dir, { rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(pending.hasPendingUpdates, true);
    assert.ok(pending.pendingFiles.includes(legacySkillDir));
    assert.equal(pending.pendingFiles.includes(customSkillDir), false);

    const res = updateRepo(dir, { rigRoot: RIG_ROOT, autoCommit: false, homeDir: fakeHome });
    assert.ok(res.removed.includes(legacySkillDir));
    assert.equal(existsSync(legacySkillDir), false);
    assert.equal(res.removed.includes(customSkillDir), false);
    assert.equal(existsSync(path.join(customSkillDir, 'SKILL.md')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('isSelfContainedRepo and updateRepo never mistake project-owned skills/ for vendored rig assets or delete them', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rig-project-skills-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-project-skills-home-'));
  try {
    // 1. Lightweight attached repo (no .rig/bin/rig.mjs) with project-owned skills/ and .claude/skills/
    mkdirSync(path.join(dir, '.rig/hooks'), { recursive: true });
    writeFileSync(path.join(dir, '.rig/hooks/pre-commit'), '#!/bin/sh\n', 'utf8');
    const projectSkillDir = path.join(dir, 'skills/envoy');
    mkdirSync(projectSkillDir, { recursive: true });
    writeFileSync(path.join(projectSkillDir, 'SKILL.md'), '---\nname: envoy\n---\n# Project Skill\n', 'utf8');
    const customDotSkillDir = path.join(dir, '.claude/skills/team-helper');
    mkdirSync(customDotSkillDir, { recursive: true });
    writeFileSync(path.join(customDotSkillDir, 'SKILL.md'), '---\nname: team-helper\n---\n# Team Skill\n', 'utf8');

    // Neither project-owned skills/ nor project-owned .claude/skills/ makes the repo self-contained
    assert.equal(isSelfContainedRepo(dir), false);

    // 2. Standard initRepo attached repo (with .rig/bin/rig.mjs, exact Envoy layout) + project-owned skills/ and .claude/skills/
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    spawnSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com']);
    spawnSync('git', ['-C', dir, 'config', 'user.name', 'Test']);

    initRepo(dir, { selfContained: false, worktrees: false, homeDir: false, force: true });
    spawnSync('git', ['-C', dir, 'add', '-A']);
    spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'initial']);

    // checkRepoPendingUpdates must NOT flag project-owned skills or root/dot-harness rig vendoring
    const pending = checkRepoPendingUpdates(dir, { rigRoot: RIG_ROOT, homeDir: fakeHome });
    assert.equal(pending.pendingFiles.includes(projectSkillDir), false);
    assert.equal(pending.pendingFiles.includes(customDotSkillDir), false);
    assert.equal(pending.pendingFiles.some((p) => p.startsWith(path.join(dir, 'skills'))), false);
    assert.equal(pending.pendingFiles.some((p) => p.startsWith(path.join(dir, '.claude'))), false);

    // updateRepo must preserve project-owned skills and never dump rig assets into repo root or .claude/
    const res = updateRepo(dir, { rigRoot: RIG_ROOT, autoCommit: false, homeDir: fakeHome });
    assert.equal(existsSync(path.join(projectSkillDir, 'SKILL.md')), true);
    assert.equal(existsSync(path.join(customDotSkillDir, 'SKILL.md')), true);
    assert.equal(existsSync(path.join(dir, 'agents')), false);
    assert.equal(existsSync(path.join(dir, 'rules')), false);
    assert.equal(existsSync(path.join(dir, 'scripts')), false);
    assert.equal(existsSync(path.join(dir, 'skills/dispatch')), false);
    assert.equal(existsSync(path.join(dir, '.claude/skills/dispatch')), false);
    assert.equal(res.removed.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('CLI rig verify-stamp writes stamp JSON, rejects main and dirty worktrees, and enables bare merge on main', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'rig-cli-stamp-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-cli-stamp-home-'));
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const runRig = (...args) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });
  try {
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'Test');
    writeFileSync(path.join(root, 'app.js'), 'console.log(1);\n');
    git(root, 'add', 'app.js');
    git(root, 'commit', '-qm', 'initial');

    const initRes = runRig('init', root, '--home', fakeHome);
    assert.equal(initRes.status, 0, initRes.stderr);

    const wt = path.join(root, '.worktrees/rig-init');
    git(wt, 'commit', '-qm', 'chore(rig): initialize agent-rig');

    // 1. CLI refuses main
    const mainErr = runRig('verify-stamp', root, '--home', fakeHome);
    assert.equal(mainErr.status, 1);
    assert.match(mainErr.stderr, /Refusing to stamp branch 'main' directly/);

    // 2. CLI refuses dirty worktree
    writeFileSync(path.join(wt, 'app.js'), 'console.log(2);\n');
    const dirtyErr = runRig('verify-stamp', wt, '--home', fakeHome);
    assert.equal(dirtyErr.status, 1);
    assert.match(dirtyErr.stderr, /Refusing to stamp dirty working tree/);
    git(wt, 'checkout', '--', 'app.js');

    // 3. CLI succeeds on clean worktree and prints JSON with --json
    const okRes = runRig('verify-stamp', wt, '--home', fakeHome, '--json');
    assert.equal(okRes.status, 0, okRes.stderr);
    const stamp = JSON.parse(okRes.stdout);
    assert.equal(stamp.branch, INIT_WORKTREE_BRANCH);
    assert.ok(existsSync(stamp.stampPath));

    // 4. Bare git merge succeeds after CLI stamp
    const mergeRes = git(root, 'merge', '-m', 'Merge rig init', INIT_WORKTREE_BRANCH);
    assert.equal(mergeRes.status, 0, mergeRes.stderr);

    // 5. Eject cleans up branch.main.mergeOptions
    const ejectRes = runRig('eject', root, '--home', fakeHome);
    assert.equal(ejectRes.status, 0, ejectRes.stderr);
    assert.equal(git(root, 'config', '--get', 'branch.main.mergeOptions').stdout.trim(), '');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('initRepo and updateRepo seed .rig/deny when missing and never clobber existing .rig/deny', () => {
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-deny-seed-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-deny-home-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });

    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    spawnSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
    spawnSync('git', ['-C', repo, 'config', 'user.name', 'Test']);

    // 1. initRepo seeds .rig/deny, .rig/templates/deny.default, and parser/policy libs
    const initRes = initRepo(repo, { selfContained: true, worktrees: true, harness: 'claude', homeDir: fakeHome });
    const denyPath = path.join(repo, '.rig/deny');
    assert.ok(existsSync(denyPath));
    assert.ok(initRes.staged.includes('.rig/deny'));
    const seededText = readFileSync(denyPath, 'utf8');
    assert.match(seededText, /@defaults/);
    assert.match(seededText, /!pattern/);
    assert.doesNotMatch(seededText, /!@rule-id/);

    assert.ok(existsSync(path.join(repo, '.rig/templates/deny.default')));
    assert.ok(existsSync(path.join(repo, '.rig/hooks/lib/shell-parser.mjs')));
    assert.ok(existsSync(path.join(repo, '.rig/hooks/lib/deny-policy.mjs')));
    assert.ok(existsSync(path.join(repo, '.claude/hooks/lib/shell-parser.mjs')));
    assert.ok(existsSync(path.join(repo, '.claude/hooks/lib/deny-policy.mjs')));

    // 2. Customize .rig/deny (blank-slate without @defaults), commit, and run updateRepo -> must NOT clobber
    const customDeny = '# custom blank-slate policy\n*.secret\n!tests/fixtures/**\n';
    writeFileSync(denyPath, customDeny, 'utf8');
    spawnSync('git', ['-C', repo, 'add', '-A']);
    spawnSync('git', ['-C', repo, 'commit', '-qm', 'chore: init with custom deny']);

    const updCustom = updateRepo(repo, { harness: 'claude', autoCommit: true, homeDir: fakeHome });
    assert.equal(readFileSync(denyPath, 'utf8'), customDeny);
    assert.ok(!updCustom.copied.includes(denyPath));

    // 3. Simulate pre-existing repo without .rig/deny -> checkRepoPendingUpdates flags it, updateRepo seeds it
    rmSync(denyPath, { force: true });
    spawnSync('git', ['-C', repo, 'add', '-A']);
    spawnSync('git', ['-C', repo, 'commit', '-qm', 'chore: remove deny for legacy simulation']);

    const pending = checkRepoPendingUpdates(repo, { harness: 'claude', homeDir: fakeHome });
    assert.equal(pending.hasPendingUpdates, true);
    assert.ok(pending.pendingFiles.includes(denyPath));

    const updSeed = updateRepo(repo, { harness: 'claude', autoCommit: true, homeDir: fakeHome });
    assert.equal(updSeed.committed, true, updSeed.commitError);
    assert.ok(existsSync(denyPath));
    assert.match(readFileSync(denyPath, 'utf8'), /@defaults/);
    assert.equal(checkRepoPendingUpdates(repo, { harness: 'claude', homeDir: fakeHome }).hasPendingUpdates, false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('rig init --roadmap scaffolds roadmap template, indexes it in AGENTS.md, passes doc linters, and handles stealth/eject cleanly', () => {
  const defaultRepo = mkdtempSync(path.join(tmpdir(), 'rig-roadmap-default-'));
  const roadmapRepo = mkdtempSync(path.join(tmpdir(), 'rig-roadmap-optin-'));
  const stealthRepo = mkdtempSync(path.join(tmpdir(), 'rig-roadmap-stealth-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-roadmap-home-'));
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const runRig = (...args) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });

  try {
    // 1. Default init omits the optional roadmap file
    git(defaultRepo, 'init', '-q', '-b', 'main');
    initRepo(defaultRepo, { worktrees: true, homeDir: fakeHome });
    assert.equal(existsSync(path.join(defaultRepo, 'docs', 'roadmap.md')), false);

    // 2. CLI `rig init --roadmap` scaffolds roadmap.md, indexes it in AGENTS.md, and passes doc linters
    git(roadmapRepo, 'init', '-q', '-b', 'main');
    git(roadmapRepo, 'config', 'user.email', 'test@example.com');
    git(roadmapRepo, 'config', 'user.name', 'Test');
    const cliRes = runRig('init', roadmapRepo, '--roadmap', '--home', fakeHome);
    assert.equal(cliRes.status, 0, cliRes.stderr);

    const roadmapPath = path.join(roadmapRepo, 'docs', 'roadmap.md');
    assert.ok(existsSync(roadmapPath), 'roadmap.md should be scaffolded when --roadmap is passed');
    const agentsText = readFileSync(path.join(roadmapRepo, 'AGENTS.md'), 'utf8');
    assert.match(agentsText, /\[`docs\/roadmap\.md`\]\(docs\/roadmap\.md\)/);

    const checkLinks = runRig('check-docs', roadmapRepo);
    assert.equal(checkLinks.status, 0, checkLinks.stdout + checkLinks.stderr);
    const checkReflow = runRig('reflow-docs', roadmapRepo, '--check');
    assert.equal(checkReflow.status, 0, checkReflow.stdout + checkReflow.stderr);

    // 3. `--stealth --roadmap` adds roadmap entry to .git/info/exclude and `ejectRepo` removes it
    git(stealthRepo, 'init', '-q', '-b', 'main');
    initRepo(stealthRepo, { stealth: true, roadmap: true, homeDir: fakeHome });
    assert.ok(existsSync(path.join(stealthRepo, 'docs', 'roadmap.md')));
    const excludePath = path.join(stealthRepo, '.git/info/exclude');
    assert.match(readFileSync(excludePath, 'utf8'), /^docs\/roadmap\.md$/m);

    ejectRepo(stealthRepo, { homeDir: fakeHome });
    assert.doesNotMatch(readFileSync(excludePath, 'utf8'), /^docs\/roadmap\.md$/m);
  } finally {
    rmSync(defaultRepo, { recursive: true, force: true });
    rmSync(roadmapRepo, { recursive: true, force: true });
    rmSync(stealthRepo, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('checkRepoPendingUpdates and updateRepo merge .claude/settings.json templates non-destructively for worktree and minimal Claude repos', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-claude-upd-home-'));
  const worktreeRepo = mkdtempSync(path.join(tmpdir(), 'rig-claude-upd-wt-'));
  const minimalRepo = mkdtempSync(path.join(tmpdir(), 'rig-claude-upd-min-'));
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

  try {
    mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['claude'] });

    // 1. Worktree self-contained Claude repository
    git(worktreeRepo, 'init', '-q', '-b', 'main');
    git(worktreeRepo, 'config', 'user.email', 'test@example.com');
    git(worktreeRepo, 'config', 'user.name', 'Test');
    initRepo(worktreeRepo, { selfContained: true, worktrees: true, harness: 'claude', homeDir: fakeHome });

    const wtSettingsPath = path.join(worktreeRepo, '.claude/settings.json');
    const outdatedWtSettings = {
      model: 'claude-sonnet-4-5',
      permissions: { allow: ['Bash(npm test)'] },
      hooks: {
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-remote-mutation.mjs" --harness=claude' },
              { type: 'command', command: 'custom-bash-check.sh' },
            ],
          },
          {
            matcher: 'Edit|Write',
            hooks: [
              { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-main-checkout-edits.mjs" --harness=claude' },
            ],
          },
        ],
        PostToolUse: [
          {
            matcher: 'Write',
            hooks: [{ type: 'command', command: 'custom-post-write.sh' }],
          },
        ],
      },
    };
    writeFileSync(wtSettingsPath, JSON.stringify(outdatedWtSettings, null, 2) + '\n', 'utf8');
    git(worktreeRepo, 'add', '-A');
    git(worktreeRepo, 'commit', '-qm', 'chore: init outdated worktree claude settings');

    const wtPending = checkRepoPendingUpdates(worktreeRepo, { harness: 'claude', homeDir: fakeHome });
    assert.equal(wtPending.hasPendingUpdates, true);
    assert.ok(wtPending.pendingFiles.includes(wtSettingsPath));

    const wtUpdate = updateRepo(worktreeRepo, { harness: 'claude', autoCommit: true, homeDir: fakeHome });
    assert.equal(wtUpdate.committed, true, wtUpdate.commitError);
    assert.ok(wtUpdate.copied.includes(wtSettingsPath));

    const mergedWt = JSON.parse(readFileSync(wtSettingsPath, 'utf8'));
    assert.equal(mergedWt.model, 'claude-sonnet-4-5');
    assert.deepEqual(mergedWt.permissions, { allow: ['Bash(npm test)'] });
    assert.deepEqual(mergedWt.hooks.PostToolUse, outdatedWtSettings.hooks.PostToolUse);

    const wtPreTool = mergedWt.hooks.PreToolUse;
    assert.deepEqual(wtPreTool.map((g) => g.matcher), ['Bash', 'Edit|Write', 'Read|Grep']);
    assert.ok(wtPreTool[0].hooks.some((h) => h.command === 'custom-bash-check.sh'));
    assert.ok(wtPreTool[0].hooks.some((h) => h.command.includes('guard-remote-mutation.mjs')));
    assert.ok(wtPreTool[0].hooks.some((h) => h.command.includes('guard-symlinked-node-modules.mjs')));
    assert.ok(wtPreTool[0].hooks.some((h) => h.command.includes('guard-secret-exposure.mjs')));
    assert.ok(wtPreTool[1].hooks.some((h) => h.command.includes('guard-main-checkout-edits.mjs')));
    assert.ok(wtPreTool[2].hooks.some((h) => h.command.includes('guard-secret-exposure.mjs')));

    // Re-running checkRepoPendingUpdates / updateRepo / updateRig must be an idempotent no-op
    const wtContentAfterUpdate = readFileSync(wtSettingsPath, 'utf8');
    const wtAfterCheck = checkRepoPendingUpdates(worktreeRepo, { harness: 'claude', homeDir: fakeHome });
    assert.equal(wtAfterCheck.hasPendingUpdates, false);
    assert.deepEqual(wtAfterCheck.pendingFiles, []);

    const wtNoop = updateRepo(worktreeRepo, { harness: 'claude', autoCommit: true, homeDir: fakeHome });
    assert.equal(wtNoop.copied.includes(wtSettingsPath), false);
    assert.equal(wtNoop.committed, false);
    assert.equal(readFileSync(wtSettingsPath, 'utf8'), wtContentAfterUpdate);

    const wtRigNoop = updateRig({ homeDir: fakeHome, repoDir: worktreeRepo, harness: 'claude' });
    assert.equal(wtRigNoop.updatedRepos.length, 0);
    assert.equal(wtRigNoop.upToDateRepos.length, 1);

    // 2. Minimal (--no-worktrees) self-contained Claude repository
    git(minimalRepo, 'init', '-q', '-b', 'main');
    git(minimalRepo, 'config', 'user.email', 'test@example.com');
    git(minimalRepo, 'config', 'user.name', 'Test');
    initRepo(minimalRepo, { selfContained: true, worktrees: false, harness: 'claude', homeDir: fakeHome });

    const minSettingsPath = path.join(minimalRepo, '.claude/settings.json');
    const outdatedMinSettings = {
      env: { CUSTOM_FLAG: '1' },
      hooks: {
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-remote-mutation.mjs" --harness=claude' },
              { type: 'command', command: 'custom-min-hook.sh' },
            ],
          },
        ],
      },
    };
    writeFileSync(minSettingsPath, JSON.stringify(outdatedMinSettings, null, 2) + '\n', 'utf8');
    git(minimalRepo, 'add', '-A');
    git(minimalRepo, 'commit', '-qm', 'chore: init outdated minimal claude settings');

    const minPending = checkRepoPendingUpdates(minimalRepo, { harness: 'claude', homeDir: fakeHome });
    assert.equal(minPending.hasPendingUpdates, true);
    assert.ok(minPending.pendingFiles.includes(minSettingsPath));
    assert.ok(!minPending.pendingFiles.some((f) => f.endsWith('pre-commit') || f.endsWith('guard-main-checkout-edits.mjs')));

    const minUpdate = updateRepo(minimalRepo, { harness: 'claude', autoCommit: true, homeDir: fakeHome });
    assert.equal(minUpdate.committed, true, minUpdate.commitError);
    assert.ok(minUpdate.copied.includes(minSettingsPath));
    assert.equal(existsSync(path.join(minimalRepo, '.rig/hooks/pre-commit')), false);
    assert.equal(existsSync(path.join(minimalRepo, '.claude/hooks/guard-main-checkout-edits.mjs')), false);

    const mergedMin = JSON.parse(readFileSync(minSettingsPath, 'utf8'));
    assert.deepEqual(mergedMin.env, { CUSTOM_FLAG: '1' });
    const minPreTool = mergedMin.hooks.PreToolUse;
    assert.deepEqual(minPreTool.map((g) => g.matcher), ['Bash', 'Read|Grep']);
    assert.ok(minPreTool[0].hooks.some((h) => h.command === 'custom-min-hook.sh'));
    assert.ok(minPreTool[0].hooks.some((h) => h.command.includes('guard-remote-mutation.mjs')));
    assert.ok(minPreTool[0].hooks.some((h) => h.command.includes('guard-secret-exposure.mjs')));
    assert.ok(!minPreTool[0].hooks.some((h) => h.command.includes('guard-symlinked-node-modules.mjs')));
    assert.ok(minPreTool[1].hooks.some((h) => h.command.includes('guard-secret-exposure.mjs')));

    // Subsequent check and update on minimal repo are idempotent no-ops even with custom 4-space formatting
    const customFormattedMin = JSON.stringify(mergedMin, null, 4) + '\n';
    writeFileSync(minSettingsPath, customFormattedMin, 'utf8');
    git(minimalRepo, 'add', '.claude/settings.json');
    git(minimalRepo, 'commit', '-qm', 'chore: custom format settings');

    const minAfterCheck = checkRepoPendingUpdates(minimalRepo, { harness: 'claude', homeDir: fakeHome });
    assert.equal(minAfterCheck.hasPendingUpdates, false);
    assert.deepEqual(minAfterCheck.pendingFiles, []);

    const minNoop = updateRepo(minimalRepo, { harness: 'claude', autoCommit: true, homeDir: fakeHome });
    assert.equal(minNoop.copied.includes(minSettingsPath), false);
    assert.equal(minNoop.committed, false);
    assert.equal(readFileSync(minSettingsPath, 'utf8'), customFormattedMin);

    const minRigNoop = updateRig({ homeDir: fakeHome, repoDir: minimalRepo, harness: 'claude' });
    assert.equal(minRigNoop.updatedRepos.length, 0);
    assert.equal(minRigNoop.upToDateRepos.length, 1);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(worktreeRepo, { recursive: true, force: true });
    rmSync(minimalRepo, { recursive: true, force: true });
  }
});

test('parseCliArgs prevents flag values from being misbound as target-dir across CLI commands', () => {
  const parsed = parseCliArgs(['--home', '/tmp/h', '--harness=claude', '/tmp/repo'], ['--home', '--harness']);
  assert.deepEqual(parsed.positionals, ['/tmp/repo']);
  assert.equal(parsed.options.get('--home'), '/tmp/h');
  assert.equal(parsed.options.get('--harness'), 'claude');

  const dashParsed = parseCliArgs(['--home', '/tmp/h', '--', '-repo'], ['--home']);
  assert.deepEqual(dashParsed.positionals, ['-repo']);

  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-cli-pos-home-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-cli-pos-repo-'));
  const cwdDir = mkdtempSync(path.join(tmpdir(), 'rig-cli-pos-cwd-'));
  try {
    // 1. `rig init --home <fakeHome> --harness antigravity <repo>` must initialize <repo>, NOT <fakeHome>
    const initRes = spawnSync(
      process.execPath,
      [path.join(RIG_ROOT, 'bin/rig.mjs'), 'init', '--home', fakeHome, '--harness', 'antigravity', repo],
      { encoding: 'utf8', env: { ...process.env, HOME: fakeHome } },
    );
    assert.equal(initRes.status, 0, initRes.stderr);
    assert.ok(existsSync(path.join(repo, 'AGENTS.md')));
    assert.equal(existsSync(path.join(fakeHome, 'AGENTS.md')), false);

    // 2. `rig init --harness antigravity` with no target-dir uses cwd instead of creating ./antigravity
    const initCwdRes = spawnSync(
      process.execPath,
      [path.join(RIG_ROOT, 'bin/rig.mjs'), 'init', '--harness', 'antigravity', '--home', fakeHome],
      { cwd: cwdDir, encoding: 'utf8', env: { ...process.env, HOME: fakeHome } },
    );
    assert.equal(initCwdRes.status, 0, initCwdRes.stderr);
    assert.ok(existsSync(path.join(cwdDir, 'AGENTS.md')));
    assert.equal(existsSync(path.join(cwdDir, 'antigravity')), false);

    // 3. `rig status --home <fakeHome> <repo>` and `rig status --home=<fakeHome> <repo>` inspect <repo>, NOT <fakeHome>
    for (const statusArgs of [
      ['status', '--home', fakeHome, repo],
      ['status', `--home=${fakeHome}`, repo],
    ]) {
      const statusRes = spawnSync(
        process.execPath,
        [path.join(RIG_ROOT, 'bin/rig.mjs'), ...statusArgs],
        { encoding: 'utf8', env: { ...process.env, HOME: fakeHome } },
      );
      assert.equal(statusRes.status, 0, statusRes.stderr);
      const parsedStatus = JSON.parse(statusRes.stdout);
      assert.equal(parsedStatus.dir, repo);
      assert.equal(parsedStatus.mode, 'self-contained');
    }

    // 4. `rig eject --home=<fakeHome> <repo>` ejects <repo> cleanly
    const ejectRes = spawnSync(
      process.execPath,
      [path.join(RIG_ROOT, 'bin/rig.mjs'), 'eject', `--home=${fakeHome}`, repo],
      { encoding: 'utf8', env: { ...process.env, HOME: fakeHome } },
    );
    assert.equal(ejectRes.status, 0, ejectRes.stderr);
    assert.equal(existsSync(path.join(repo, '.rig')), false);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
    rmSync(cwdDir, { recursive: true, force: true });
  }
});

test('initRepo and installForClaude forward explicit rigRoot consistently', () => {
  const customRigRoot = mkdtempSync(path.join(tmpdir(), 'rig-custom-root-'));
  const targetRepo = mkdtempSync(path.join(tmpdir(), 'rig-custom-init-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-custom-claude-home-'));
  try {
    // 1. Custom templates in customRigRoot are copied by initRepo (including --ui and --roadmap)
    mkdirSync(path.join(customRigRoot, 'templates/docs/adr'), { recursive: true });
    mkdirSync(path.join(customRigRoot, 'templates/docs/design'), { recursive: true });
    mkdirSync(path.join(customRigRoot, 'templates/claude'), { recursive: true });
    mkdirSync(path.join(customRigRoot, 'rules'), { recursive: true });
    mkdirSync(path.join(customRigRoot, '.rig/hooks'), { recursive: true });
    mkdirSync(path.join(customRigRoot, 'scripts'), { recursive: true });
    mkdirSync(path.join(customRigRoot, 'hooks/lib'), { recursive: true });
    mkdirSync(path.join(customRigRoot, 'bin'), { recursive: true });
    mkdirSync(path.join(customRigRoot, 'skills/dispatch'), { recursive: true });

    writeFileSync(path.join(customRigRoot, 'templates/docs/backlog.md'), '# Custom Backlog\n');
    writeFileSync(path.join(customRigRoot, 'templates/docs/adr/0001-record-architecture-decisions.md'), '# Custom ADR 0001\n');
    writeFileSync(path.join(customRigRoot, 'templates/docs/design/mockup-scaffold.html'), '<!-- custom mockup -->\n');
    writeFileSync(path.join(customRigRoot, 'templates', 'docs', 'roadmap.md'), '# Custom Roadmap\n');
    copyFileSync(path.join(RIG_ROOT, 'templates/profiles.json'), path.join(customRigRoot, 'templates/profiles.json'));
    copyFileSync(path.join(RIG_ROOT, 'templates/AGENTS.md'), path.join(customRigRoot, 'templates/AGENTS.md'));
    copyFileSync(path.join(RIG_ROOT, 'rules/AGENTS.md'), path.join(customRigRoot, 'rules/AGENTS.md'));
    copyFileSync(path.join(RIG_ROOT, '.rig/hooks/pre-commit'), path.join(customRigRoot, '.rig/hooks/pre-commit'));
    copyFileSync(path.join(RIG_ROOT, '.rig/hooks/pre-merge-commit'), path.join(customRigRoot, '.rig/hooks/pre-merge-commit'));
    copyFileSync(path.join(RIG_ROOT, 'bin/rig.mjs'), path.join(customRigRoot, 'bin/rig.mjs'));
    copyFileSync(path.join(RIG_ROOT, 'scripts/check-doc-links.mjs'), path.join(customRigRoot, 'scripts/check-doc-links.mjs'));
    copyFileSync(path.join(RIG_ROOT, 'scripts/reflow-docs.mjs'), path.join(customRigRoot, 'scripts/reflow-docs.mjs'));
    for (const f of ['hook-io.mjs', 'remote-allowlist.mjs', 'shell-parser.mjs', 'deny-policy.mjs']) {
      copyFileSync(path.join(RIG_ROOT, 'hooks/lib', f), path.join(customRigRoot, 'hooks/lib', f));
    }
    for (const f of ['guard-remote-mutation.mjs', 'guard-main-checkout-edits.mjs', 'guard-symlinked-node-modules.mjs', 'guard-secret-exposure.mjs']) {
      copyFileSync(path.join(RIG_ROOT, 'hooks', f), path.join(customRigRoot, 'hooks', f));
    }
    writeFileSync(path.join(customRigRoot, 'skills/dispatch/SKILL.md'), '# Dispatch\n');

    initRepo(targetRepo, { ui: true, roadmap: true, homeDir: false, rigRoot: customRigRoot });
    assert.equal(readFileSync(path.join(targetRepo, 'docs/backlog.md'), 'utf8'), '# Custom Backlog\n');
    assert.equal(readFileSync(path.join(targetRepo, 'docs/adr/0001-record-architecture-decisions.md'), 'utf8'), '# Custom ADR 0001\n');
    assert.equal(readFileSync(path.join(targetRepo, 'docs/design/mockup-scaffold.html'), 'utf8'), '<!-- custom mockup -->\n');
    assert.equal(readFileSync(path.join(targetRepo, 'docs', 'roadmap.md'), 'utf8'), '# Custom Roadmap\n');

    // 2. installForClaude forwards rigRoot to pruneDanglingRigSymlinks for ~/.claude/hooks/
    const claudeHooksDir = path.join(fakeHome, '.claude', 'hooks');
    mkdirSync(claudeHooksDir, { recursive: true });
    const danglingCustomHook = path.join(claudeHooksDir, 'guard-obsolete.mjs');
    symlinkSync(path.join(customRigRoot, 'hooks', 'guard-obsolete.mjs'), danglingCustomHook);
    const danglingOtherHook = path.join(claudeHooksDir, 'guard-other.mjs');
    symlinkSync('/nonexistent-unrelated-root/hooks/guard-other.mjs', danglingOtherHook);

    const installRes = installRig({ harnesses: ['claude'], homeDir: fakeHome, rigRoot: customRigRoot });
    assert.ok(installRes.pruned.includes(danglingCustomHook));
    assert.throws(() => lstatSync(danglingCustomHook), { code: 'ENOENT' });
    assert.equal(lstatSync(danglingOtherHook).isSymbolicLink(), true);
  } finally {
    rmSync(customRigRoot, { recursive: true, force: true });
    rmSync(targetRepo, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('initRepo forwards explicit homeDir to resolveProfile and normalizes null/omitted/false homeDir', () => {
  const explicitHome = mkdtempSync(path.join(tmpdir(), 'rig-init-explicit-home-'));
  const envHome = mkdtempSync(path.join(tmpdir(), 'rig-init-env-home-'));
  const brokenHome = mkdtempSync(path.join(tmpdir(), 'rig-init-broken-home-'));
  const explicitRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-explicit-repo-'));
  const attachedRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-attached-repo-'));
  const omittedRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-omitted-repo-'));
  const nullRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-null-repo-'));
  const falseRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-false-repo-'));
  const writeProfileCfg = (home, workerModel) => {
    const cfgPath = path.join(home, '.config', 'agent-rig', 'config.json');
    mkdirSync(path.dirname(cfgPath), { recursive: true });
    writeFileSync(
      cfgPath,
      JSON.stringify({
        activeProfiles: { claude: 'claude-custom' },
        profiles: {
          'claude-custom': {
            harness: 'claude',
            roles: {
              architect: { model: 'claude-opus-5-5', subagentModel: 'opus', effort: 'high' },
              worker: { model: workerModel, subagentModel: 'sonnet', effort: 'high' },
              verifier: { model: 'claude-sonnet-5-5', subagentModel: 'sonnet', effort: 'medium' },
              utility: { model: 'claude-haiku-5-5', subagentModel: 'haiku', effort: 'low' },
            },
          },
        },
      }),
    );
  };
  try {
    writeProfileCfg(explicitHome, 'claude-explicit-home-worker');
    writeProfileCfg(envHome, 'claude-env-home-worker');
    const brokenCfgPath = path.join(brokenHome, '.config', 'agent-rig', 'config.json');
    mkdirSync(path.dirname(brokenCfgPath), { recursive: true });
    writeFileSync(
      brokenCfgPath,
      JSON.stringify({
        activeProfiles: { claude: 'claude-broken' },
        profiles: {
          'claude-broken': {
            harness: 'claude',
            roles: {},
          },
        },
      }),
    );

    // 1. Explicit homeDir resolves custom profile without overriding process.env.HOME
    initRepo(explicitRepo, { selfContained: true, worktrees: false, harness: 'claude', homeDir: explicitHome });
    const explicitWorker = readFileSync(path.join(explicitRepo, '.claude/agents/worker.md'), 'utf8');
    assert.ok(explicitWorker.includes('claude-explicit-home-worker'));
    assert.ok(!explicitWorker.includes('claude-env-home-worker'));

    // 2. Non-self-contained AGENTS.md resolveProfile call also forwards explicit homeDir
    assert.throws(
      () => initRepo(attachedRepo, { selfContained: false, worktrees: false, harness: 'claude', homeDir: brokenHome }),
      /Profile claude-broken missing role definition for: architect/,
    );

    // 3. Omitted, null, and false homeDir in isolated HOME subprocess (never mutates host ~/.config/agent-rig/state.json)
    const rigModuleUrl = pathToFileURL(path.join(RIG_ROOT, 'bin/rig.mjs')).href;
    const script = [
      `import { initRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `initRepo(${JSON.stringify(omittedRepo)}, { selfContained: true, worktrees: false, harness: 'claude' });`,
      `initRepo(${JSON.stringify(nullRepo)}, { selfContained: true, worktrees: false, harness: 'claude', homeDir: null });`,
      `initRepo(${JSON.stringify(falseRepo)}, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });`,
    ].join('\n');
    const subRes = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, HOME: envHome },
      encoding: 'utf8',
    });
    assert.equal(subRes.status, 0, `${subRes.stdout}${subRes.stderr}`);

    const omittedWorker = readFileSync(path.join(omittedRepo, '.claude/agents/worker.md'), 'utf8');
    assert.ok(omittedWorker.includes('claude-env-home-worker'));

    const nullWorker = readFileSync(path.join(nullRepo, '.claude/agents/worker.md'), 'utf8');
    assert.ok(nullWorker.includes('claude-env-home-worker'));

    const falseWorker = readFileSync(path.join(falseRepo, '.claude/agents/worker.md'), 'utf8');
    assert.ok(falseWorker.includes('claude-sonnet-5-5'));
    assert.ok(!falseWorker.includes('claude-env-home-worker'));

    const envState = readRigState(envHome);
    assert.ok(envState.initializedRepos.includes(omittedRepo));
    assert.ok(envState.initializedRepos.includes(nullRepo));
    assert.ok(!envState.initializedRepos.includes(falseRepo));
  } finally {
    rmSync(explicitHome, { recursive: true, force: true });
    rmSync(envHome, { recursive: true, force: true });
    rmSync(brokenHome, { recursive: true, force: true });
    rmSync(explicitRepo, { recursive: true, force: true });
    rmSync(attachedRepo, { recursive: true, force: true });
    rmSync(omittedRepo, { recursive: true, force: true });
    rmSync(nullRepo, { recursive: true, force: true });
    rmSync(falseRepo, { recursive: true, force: true });
  }
});

test('updateRepo skips unchanged hydrated Markdown files across dot-harness and legacy root layouts and rewrites missing, modified, or symlinked ones', () => {
  const dotRepo = mkdtempSync(path.join(tmpdir(), 'rig-hydrated-skip-dot-'));
  const legacyRepo = mkdtempSync(path.join(tmpdir(), 'rig-hydrated-skip-legacy-'));
  const targetDir = mkdtempSync(path.join(tmpdir(), 'rig-hydrated-skip-sym-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-hydrated-skip-home-'));
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const listMdFiles = (rootDir) => {
    const found = [];
    for (const entry of readdirSync(rootDir)) {
      const full = path.join(rootDir, entry);
      const st = lstatSync(full);
      if (st.isDirectory()) found.push(...listMdFiles(full));
      else if (entry.endsWith('.md')) found.push(full);
    }
    return found.sort();
  };
  const oldTime = new Date('2020-01-01T00:00:00.000Z');

  try {
    // 1. Dot-harness (.claude/) self-contained repository
    git(dotRepo, 'init', '-q', '-b', 'main');
    git(dotRepo, 'config', 'user.email', 'test@example.com');
    git(dotRepo, 'config', 'user.name', 'Test');
    initRepo(dotRepo, { selfContained: true, worktrees: false, harness: 'claude', homeDir: fakeHome });
    git(dotRepo, 'add', '-A');
    git(dotRepo, 'commit', '-qm', 'chore: init self-contained claude repo');

    const dotMdFiles = [
      ...listMdFiles(path.join(dotRepo, '.claude/skills')),
      ...listMdFiles(path.join(dotRepo, '.claude/agents')),
      ...listMdFiles(path.join(dotRepo, '.claude/rules')),
    ].sort();
    assert.ok(dotMdFiles.length >= 3);

    for (const f of dotMdFiles) utimesSync(f, oldTime, oldTime);

    const noopRes = updateRepo(dotRepo, { harness: 'claude', autoCommit: false, homeDir: fakeHome });
    for (const f of dotMdFiles) {
      assert.ok(noopRes.skipped.includes(f), `expected unchanged hydrated file in skipped: ${f}`);
      assert.equal(noopRes.copied.includes(f), false, `expected unchanged hydrated file absent from copied: ${f}`);
      assert.equal(lstatSync(f).mtimeMs, oldTime.getTime(), `expected unchanged hydrated file not rewritten: ${f}`);
    }

    // initRepo with force: true also skips already-identical hydrated Markdown files
    const forceInitRes = initRepo(dotRepo, { selfContained: true, worktrees: false, harness: 'claude', force: true, homeDir: fakeHome });
    for (const f of dotMdFiles) {
      assert.ok(forceInitRes.skipped.includes(f), `expected unchanged hydrated file in initRepo skipped: ${f}`);
      assert.equal(forceInitRes.copied.includes(f), false, `expected unchanged hydrated file absent from initRepo copied: ${f}`);
      assert.equal(lstatSync(f).mtimeMs, oldTime.getTime(), `expected unchanged hydrated file not rewritten by initRepo: ${f}`);
    }

    // Mutate one skill, delete one agent, and replace one rule with a symlink to identical content
    const modifiedSkill = path.join(dotRepo, '.claude/skills/dispatch/SKILL.md');
    const missingAgent = path.join(dotRepo, '.claude/agents/worker.md');
    const symlinkedRule = path.join(dotRepo, '.claude/rules/ui-change-gate.md');
    const identicalRuleCopy = path.join(targetDir, 'ui-change-gate.md');
    writeFileSync(identicalRuleCopy, readFileSync(symlinkedRule));
    writeFileSync(modifiedSkill, '# stale dispatch skill\n', 'utf8');
    rmSync(missingAgent, { force: true });
    rmSync(symlinkedRule, { force: true });
    symlinkSync(identicalRuleCopy, symlinkedRule);

    const dirtyDotFiles = new Set([modifiedSkill, missingAgent, symlinkedRule]);
    const repairRes = updateRepo(dotRepo, { harness: 'claude', autoCommit: false, homeDir: fakeHome });
    for (const f of dotMdFiles) {
      if (dirtyDotFiles.has(f)) {
        assert.ok(repairRes.copied.includes(f), `expected changed/missing/symlinked file in copied: ${f}`);
        assert.equal(repairRes.skipped.includes(f), false, `expected changed/missing/symlinked file absent from skipped: ${f}`);
      } else {
        assert.ok(repairRes.skipped.includes(f), `expected untouched hydrated file in skipped: ${f}`);
        assert.equal(repairRes.copied.includes(f), false, `expected untouched hydrated file absent from copied: ${f}`);
        assert.equal(lstatSync(f).mtimeMs, oldTime.getTime(), `expected untouched hydrated file not rewritten: ${f}`);
      }
    }
    assert.doesNotMatch(readFileSync(modifiedSkill, 'utf8'), /stale dispatch skill/);
    assert.ok(existsSync(missingAgent));
    assert.equal(lstatSync(symlinkedRule).isSymbolicLink(), false);
    assert.equal(checkRepoPendingUpdates(dotRepo, { harness: 'claude', homeDir: fakeHome }).hasPendingUpdates, false);

    // 2. Legacy root skills/ / agents/ / rules/ self-contained repository
    git(legacyRepo, 'init', '-q', '-b', 'main');
    git(legacyRepo, 'config', 'user.email', 'test@example.com');
    git(legacyRepo, 'config', 'user.name', 'Test');
    mkdirSync(path.join(legacyRepo, 'skills/dispatch'), { recursive: true });
    writeFileSync(path.join(legacyRepo, 'skills/dispatch/SKILL.md'), '# seed\n', 'utf8');

    updateRepo(legacyRepo, { autoCommit: false, homeDir: fakeHome });
    const legacyMdFiles = [
      ...listMdFiles(path.join(legacyRepo, 'skills')),
      ...listMdFiles(path.join(legacyRepo, 'agents')),
      ...listMdFiles(path.join(legacyRepo, 'rules')),
    ].sort();
    assert.ok(legacyMdFiles.length >= 3);
    for (const f of legacyMdFiles) utimesSync(f, oldTime, oldTime);

    const legacyNoop = updateRepo(legacyRepo, { autoCommit: false, homeDir: fakeHome });
    for (const f of legacyMdFiles) {
      assert.ok(legacyNoop.skipped.includes(f), `expected unchanged legacy hydrated file in skipped: ${f}`);
      assert.equal(legacyNoop.copied.includes(f), false, `expected unchanged legacy hydrated file absent from copied: ${f}`);
      assert.equal(lstatSync(f).mtimeMs, oldTime.getTime(), `expected unchanged legacy hydrated file not rewritten: ${f}`);
    }

    const legacyModifiedSkill = path.join(legacyRepo, 'skills/dispatch/SKILL.md');
    const legacyMissingRule = path.join(legacyRepo, 'rules/ui-change-gate.md');
    writeFileSync(legacyModifiedSkill, '# stale legacy skill\n', 'utf8');
    rmSync(legacyMissingRule, { force: true });

    const legacyDirty = new Set([legacyModifiedSkill, legacyMissingRule]);
    const legacyRepair = updateRepo(legacyRepo, { autoCommit: false, homeDir: fakeHome });
    for (const f of legacyMdFiles) {
      if (legacyDirty.has(f)) {
        assert.ok(legacyRepair.copied.includes(f), `expected changed/missing legacy file in copied: ${f}`);
        assert.equal(legacyRepair.skipped.includes(f), false, `expected changed/missing legacy file absent from skipped: ${f}`);
      } else {
        assert.ok(legacyRepair.skipped.includes(f), `expected untouched legacy file in skipped: ${f}`);
        assert.equal(legacyRepair.copied.includes(f), false, `expected untouched legacy file absent from copied: ${f}`);
        assert.equal(lstatSync(f).mtimeMs, oldTime.getTime(), `expected untouched legacy file not rewritten: ${f}`);
      }
    }
    assert.doesNotMatch(readFileSync(legacyModifiedSkill, 'utf8'), /stale legacy skill/);
    assert.ok(existsSync(legacyMissingRule));
  } finally {
    rmSync(dotRepo, { recursive: true, force: true });
    rmSync(legacyRepo, { recursive: true, force: true });
    rmSync(targetDir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('rig allow remote rejects removed flag aliases, unknown flags, and missing flag values, and removes positional subcommand aliases', () => {
  const { root, cleanup } = makeRepoWithHistory('rig-allow-cli-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-allow-cli-home-'));
  const runRig = (...args) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });

  try {
    // 1. Removed flag aliases, unknown flags, and missing option values fail without mutating the allowlist
    for (const badArgs of [
      ['allow', 'remote', '-l', root],
      ['allow', 'remote', '--repo', root, '--list'],
      ['allow', 'remote', `--repo=${root}`, '--list'],
      ['allow', 'remote', '--repo', root],
      ['allow', 'remote', '--unknown-flag', root],
      ['allow', 'remote', '--list', '--home'],
      ['allow', 'remote', '--list', '--home='],
      ['allow', 'remote', 'box-a', '--ttl'],
      ['allow', 'remote', 'box-a', '--ttl='],
      ['allow', 'remote', '--revoke'],
      ['allow', 'remote', '--revoke='],
    ]) {
      const res = runRig(...badArgs);
      assert.equal(res.status, 1, `expected failure for: rig ${badArgs.join(' ')}`);
      assert.match(res.stderr, /Unknown option|Missing value/);
    }
    assert.equal(existsSync(path.join(root, '.git/rig/allowed-remotes.json')), false);

    // 2. Canonical add, --list, --revoke, and --clear flags work with positional target-dir
    const addRes = runRig('allow', 'remote', 'box-a', '--ttl', '4h', root, '--json');
    assert.equal(addRes.status, 0, addRes.stderr);
    assert.equal(JSON.parse(addRes.stdout).host, 'box-a');

    const listRes = runRig('allow', 'remote', '--list', root, '--home', fakeHome, '--json');
    assert.equal(listRes.status, 0, listRes.stderr);
    assert.deepEqual(JSON.parse(listRes.stdout).repoHosts.map((h) => h.host), ['box-a']);

    // 3. Removed positional aliases (`list`, `clear`, `revoke <host>`) are treated as host arguments, not subcommands
    const posListRes = runRig('allow', 'remote', 'list', root, '--json');
    assert.equal(posListRes.status, 0, posListRes.stderr);
    assert.equal(JSON.parse(posListRes.stdout).host, 'list');

    const posClearRes = runRig('allow', 'remote', 'clear', root, '--json');
    assert.equal(posClearRes.status, 0, posClearRes.stderr);
    assert.equal(JSON.parse(posClearRes.stdout).host, 'clear');

    const posRevokeRes = runRig('allow', 'remote', 'revoke', 'box-a', root, '--json');
    assert.equal(posRevokeRes.status, 0, posRevokeRes.stderr);
    assert.equal(JSON.parse(posRevokeRes.stdout).host, 'revoke');

    const afterPosRes = runRig('allow', 'remote', '--list', root, '--home', fakeHome, '--json');
    assert.equal(afterPosRes.status, 0, afterPosRes.stderr);
    assert.deepEqual(JSON.parse(afterPosRes.stdout).repoHosts.map((h) => h.host), ['box-a', 'clear', 'list', 'revoke']);

    // 4. Canonical --revoke and --clear remove entries cleanly
    const revokeRes = runRig('allow', 'remote', '--revoke', 'box-a', root, '--json');
    assert.equal(revokeRes.status, 0, revokeRes.stderr);
    assert.equal(JSON.parse(revokeRes.stdout).removed, true);

    const clearRes = runRig('allow', 'remote', '--clear', root, '--json');
    assert.equal(clearRes.status, 0, clearRes.stderr);
    assert.equal(JSON.parse(clearRes.stdout).clearedCount, 3);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('rig allow remote handles --help and -h by printing usage and exiting 0 without mutating the allowlist', () => {
  const { root, cleanup } = makeRepoWithHistory('rig-allow-help-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-allow-help-home-'));
  const runRig = (...args) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });

  try {
    const allowlistPath = path.join(root, '.git/rig/allowed-remotes.json');

    // 1. Standalone --help and -h print usage to stdout, exit 0, and do not create an allowlist
    for (const helpArgs of [['allow', 'remote', '--help'], ['allow', 'remote', '-h']]) {
      const res = runRig(...helpArgs);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stderr, '');
      assert.match(res.stdout, /^Usage:\n/);
      assert.match(res.stdout, /rig allow remote <host>/);
      assert.match(res.stdout, /rig allow remote --list /);
      assert.match(res.stdout, /rig allow remote --revoke /);
      assert.match(res.stdout, /rig allow remote --clear /);
    }
    assert.equal(existsSync(allowlistPath), false);

    // 2. Seed an entry and verify --help / -h never mutate even alongside a host or mutating flag
    const addRes = runRig('allow', 'remote', 'box-a', '--ttl', '4h', root, '--json');
    assert.equal(addRes.status, 0, addRes.stderr);

    for (const helpArgs of [
      ['allow', 'remote', 'prod-box', '--help'],
      ['allow', 'remote', 'prod-box', '-h'],
      ['allow', 'remote', '--permanent', 'prod-box', '--help'],
      ['allow', 'remote', '--clear', '--help'],
      ['allow', 'remote', '--revoke', 'box-a', '-h'],
    ]) {
      const res = runRig(...helpArgs);
      assert.equal(res.status, 0, `expected exit 0 for: rig ${helpArgs.join(' ')}`);
      assert.equal(res.stderr, '');
      assert.match(res.stdout, /^Usage:\n/);
    }

    // 3. Unknown flags alongside --help still fail without mutating, and --ttl consumes --help as a value
    const unknownRes = runRig('allow', 'remote', '--help', '--unknown-flag');
    assert.equal(unknownRes.status, 1);
    assert.match(unknownRes.stderr, /Unknown option/);

    const ttlHelpRes = runRig('allow', 'remote', 'prod-box', '--ttl', '--help');
    assert.equal(ttlHelpRes.status, 1);

    const listRes = runRig('allow', 'remote', '--list', root, '--home', fakeHome, '--json');
    assert.equal(listRes.status, 0, listRes.stderr);
    assert.deepEqual(JSON.parse(listRes.stdout).repoHosts.map((h) => h.host), ['box-a']);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('CLI usage output and header comment keep [--home <dir>] parity with main() subcommands', () => {
  const runRig = (...args) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...args], {
      encoding: 'utf8',
    });

  const usageRes = runRig();
  assert.equal(usageRes.status, 0, usageRes.stderr);
  const usageLines = usageRes.stdout.trim().split('\n');
  assert.equal(usageLines[0], 'Usage:');
  const bodyLines = usageLines.slice(1).map((l) => l.trim());

  const headerLines = readFileSync(path.join(RIG_ROOT, 'bin/rig.mjs'), 'utf8')
    .split('\n')
    .slice(2, 21)
    .map((l) => l.replace(/^\/\/\s*/, '').trim());
  assert.deepEqual(bodyLines, headerLines);

  const expectHome = new Map([
    ['rig install ', true],
    ['rig update ', true],
    ['rig profile [list]', false],
    ['rig profile use ', false],
    ['rig profile set ', false],
    ['rig model resolve ', false],
    ['rig init ', true],
    ['rig attach ', true],
    ['rig eject ', true],
    ['rig hook pre-commit ', true],
    ['rig verify-stamp ', true],
    ['rig context ', true],
    ['rig allow remote <host>', false],
    ['rig allow remote --list ', true],
    ['rig allow remote --revoke ', false],
    ['rig allow remote --clear ', false],
    ['rig check-docs ', false],
    ['rig reflow-docs ', false],
    ['rig status ', true],
  ]);

  assert.equal(bodyLines.length, expectHome.size);
  for (const [prefix, shouldHaveHome] of expectHome.entries()) {
    const line = bodyLines.find((l) => l.startsWith(prefix));
    assert.ok(line, `missing usage line starting with "${prefix}"`);
    assert.equal(
      line.includes('[--home <dir>]'),
      shouldHaveHome,
      `unexpected [--home <dir>] presence on usage line: ${line}`,
    );
  }

  const allowLines = bodyLines.filter((l) => l.startsWith('rig allow remote '));
  const badScopeRes = runRig('allow', 'invalid');
  assert.equal(badScopeRes.status, 1);
  assert.deepEqual(badScopeRes.stderr.trim().split('\n').slice(1).map((l) => l.trim()), allowLines);

  const missingHostRes = runRig('allow', 'remote');
  assert.equal(missingHostRes.status, 1);
  assert.deepEqual(missingHostRes.stderr.trim().split('\n').slice(1).map((l) => l.trim()), allowLines);
});

test('installRig does not record installedSkills when selectedIds is empty while preserving prior state', () => {
  const emptyHome = mkdtempSync(path.join(tmpdir(), 'rig-install-empty-home-'));
  const priorHome = mkdtempSync(path.join(tmpdir(), 'rig-install-prior-home-'));
  try {
    // 1. Fresh home with zero detected harnesses stays installedHarnesses: [] and installedSkills: []
    const emptyRes = installRig({ homeDir: emptyHome });
    assert.deepEqual(emptyRes.installedHarnesses, []);
    const emptyState = readRigState(emptyHome);
    assert.deepEqual(emptyState.installedHarnesses, []);
    assert.deepEqual(emptyState.installedSkills, []);

    // 2. Prior installed state is preserved via writeRigState merge semantics when selectedIds is []
    writeRigState(priorHome, { installedHarnesses: ['codex'], installedSkills: ['dispatch'] });
    const priorRes = installRig({ homeDir: priorHome });
    assert.deepEqual(priorRes.installedHarnesses, []);
    const priorState = readRigState(priorHome);
    assert.deepEqual(priorState.installedHarnesses, ['codex']);
    assert.deepEqual(priorState.installedSkills, ['dispatch']);
  } finally {
    rmSync(emptyHome, { recursive: true, force: true });
    rmSync(priorHome, { recursive: true, force: true });
  }
});

test('installRig replaces stale installedSkills in state.json and unions RETIRED_RIG_SKILLS into obsoleteSkills', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-install-retired-home-'));
  try {
    mkdirSync(path.join(fakeHome, '.gemini'), { recursive: true });
    const retiredDir = path.join(fakeHome, '.claude', 'skills', 'backlog-audit');
    const customDir = path.join(fakeHome, '.claude', 'skills', 'user-custom-skill');
    mkdirSync(retiredDir, { recursive: true });
    writeFileSync(path.join(retiredDir, 'SKILL.md'), '# Retired\n', 'utf8');
    mkdirSync(customDir, { recursive: true });
    writeFileSync(path.join(customDir, 'SKILL.md'), '# Custom\n', 'utf8');

    // Seed stale retired skill in state.json
    writeRigState(fakeHome, { installedHarnesses: ['antigravity'], installedSkills: ['backlog-audit', 'dispatch'] });

    // 1. Installing Antigravity replaces installedSkills in state.json (dropping retired 'backlog-audit')
    installRig({ homeDir: fakeHome, harnesses: ['antigravity'] });
    const afterAgyState = readRigState(fakeHome);
    assert.equal(afterAgyState.installedSkills.includes('backlog-audit'), false);
    assert.deepEqual(afterAgyState.installedSkills, listSkills(path.join(RIG_ROOT, 'skills')));

    // 2. Installing Claude afterward still prunes retired 'backlog-audit' via RETIRED_RIG_SKILLS without touching user skills
    const claudeRes = installRig({ homeDir: fakeHome, harnesses: ['claude'] });
    assert.equal(existsSync(retiredDir), false);
    assert.ok(claudeRes.pruned.includes(retiredDir));
    assert.equal(existsSync(path.join(customDir, 'SKILL.md')), true);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('checkRepoPendingUpdates and updateRepo preserve homeDir: false and ignore host config and mirrors', () => {
  const envHome = mkdtempSync(path.join(tmpdir(), 'rig-home-false-env-'));
  const mirrorHome = mkdtempSync(path.join(tmpdir(), 'rig-home-false-mirror-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-home-false-repo-'));
  const customCfg = {
    activeProfiles: { claude: 'claude-custom' },
    profiles: {
      'claude-custom': {
        harness: 'claude',
        roles: {
          architect: { model: 'claude-opus-5-5', subagentModel: 'opus', effort: 'high' },
          worker: { model: 'claude-env-leak-worker', subagentModel: 'sonnet', effort: 'high' },
          verifier: { model: 'claude-sonnet-5-5', subagentModel: 'sonnet', effort: 'medium' },
          utility: { model: 'claude-haiku-5-5', subagentModel: 'haiku', effort: 'low' },
        },
      },
    },
  };
  try {
    mkdirSync(path.join(envHome, '.config', 'agent-rig'), { recursive: true });
    writeFileSync(path.join(envHome, '.config', 'agent-rig', 'config.json'), JSON.stringify(customCfg));
    mkdirSync(path.join(mirrorHome, '.claude'), { recursive: true });
    writeFileSync(path.join(mirrorHome, '.claude', '.agent-rig-config.json'), JSON.stringify(customCfg));

    initRepo(repo, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });
    const workerPath = path.join(repo, '.claude/agents/worker.md');
    assert.ok(readFileSync(workerPath, 'utf8').includes('claude-sonnet-5-5'));

    const rigModuleUrl = pathToFileURL(path.join(RIG_ROOT, 'bin/rig.mjs')).href;
    const probeScript = [
      `import assert from 'node:assert/strict';`,
      `import { readFileSync } from 'node:fs';`,
      `import { checkRepoPendingUpdates, updateRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `const repo = ${JSON.stringify(repo)};`,
      `const workerPath = ${JSON.stringify(workerPath)};`,
      `const falseCheck = checkRepoPendingUpdates(repo, { harness: 'claude', homeDir: false });`,
      `assert.equal(falseCheck.hasPendingUpdates, false, JSON.stringify(falseCheck.pendingFiles));`,
      `updateRepo(repo, { harness: 'claude', homeDir: false });`,
      `const afterFalse = readFileSync(workerPath, 'utf8');`,
      `assert.ok(afterFalse.includes('claude-sonnet-5-5'));`,
      `assert.ok(!afterFalse.includes('claude-env-leak-worker'));`,
      `const nullCheck = checkRepoPendingUpdates(repo, { harness: 'claude', homeDir: null });`,
      `assert.equal(nullCheck.hasPendingUpdates, true);`,
    ].join('\n');

    for (const h of [envHome, mirrorHome]) {
      const subRes = spawnSync(process.execPath, ['--input-type=module', '-e', probeScript], {
        env: { ...process.env, HOME: h },
        encoding: 'utf8',
      });
      assert.equal(subRes.status, 0, `${subRes.stdout}${subRes.stderr}`);
    }
  } finally {
    rmSync(envHome, { recursive: true, force: true });
    rmSync(mirrorHome, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('initRepo self-contained auto-detects harnesses from homedir when homeDir is omitted or null, but not false', () => {
  const envHome = mkdtempSync(path.join(tmpdir(), 'rig-init-autodetect-home-'));
  const omittedRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-autodetect-omit-'));
  const nullRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-autodetect-null-'));
  const falseRepo = mkdtempSync(path.join(tmpdir(), 'rig-init-autodetect-false-'));
  try {
    mkdirSync(path.join(envHome, '.codex'), { recursive: true });
    const rigModuleUrl = pathToFileURL(path.join(RIG_ROOT, 'bin/rig.mjs')).href;
    const script = [
      `import assert from 'node:assert/strict';`,
      `import { existsSync } from 'node:fs';`,
      `import path from 'node:path';`,
      `import { initRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `initRepo(${JSON.stringify(omittedRepo)}, { selfContained: true, worktrees: false });`,
      `assert.ok(existsSync(path.join(${JSON.stringify(omittedRepo)}, '.codex/skills/dispatch/SKILL.md')));`,
      `initRepo(${JSON.stringify(nullRepo)}, { selfContained: true, worktrees: false, homeDir: null });`,
      `assert.ok(existsSync(path.join(${JSON.stringify(nullRepo)}, '.codex/skills/dispatch/SKILL.md')));`,
      `assert.throws(() => initRepo(${JSON.stringify(falseRepo)}, { selfContained: true, worktrees: false, homeDir: false }), /No harness detected or specified for --self-contained mode/);`,
    ].join('\n');
    const subRes = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, HOME: envHome },
      encoding: 'utf8',
    });
    assert.equal(subRes.status, 0, `${subRes.stdout}${subRes.stderr}`);
  } finally {
    rmSync(envHome, { recursive: true, force: true });
    rmSync(omittedRepo, { recursive: true, force: true });
    rmSync(nullRepo, { recursive: true, force: true });
    rmSync(falseRepo, { recursive: true, force: true });
  }
});

test('copyFileSafe skips identical regular files under force: true and updateRepo accounts for unchanged managed docs in skipped', () => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'rig-copy-idempotent-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-upd-skipped-repo-'));
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-upd-skipped-home-'));
  const oldTime = new Date('2020-01-01T00:00:00.000Z');
  try {
    // 1. Direct copyFileSafe(..., { force: true }) edge cases
    const srcFile = path.join(workDir, 'src.txt');
    const destSame = path.join(workDir, 'same.txt');
    writeFileSync(srcFile, 'hello world\n');
    writeFileSync(destSame, 'hello world\n', { mode: 0o644 });
    utimesSync(destSame, oldTime, oldTime);

    let copied = [];
    let skipped = [];
    assert.equal(copyFileSafe(srcFile, destSame, { force: true, copied, skipped }), false);
    assert.deepEqual(copied, []);
    assert.deepEqual(skipped, [destSame]);
    assert.equal(lstatSync(destSame).mtimeMs, oldTime.getTime());

    // executable: true with non-executable dest rewrites and sets 0o755
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcFile, destSame, { force: true, copied, skipped, executable: true }), true);
    assert.deepEqual(copied, [destSame]);
    assert.deepEqual(skipped, []);
    assert.equal(lstatSync(destSame).mode & 0o111, 0o111);

    // executable: true when already executable skips rewrite
    utimesSync(destSame, oldTime, oldTime);
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcFile, destSame, { force: true, copied, skipped, executable: true }), false);
    assert.deepEqual(copied, []);
    assert.deepEqual(skipped, [destSame]);
    assert.equal(lstatSync(destSame).mtimeMs, oldTime.getTime());

    // differing content copies
    const destDiff = path.join(workDir, 'diff.txt');
    writeFileSync(destDiff, 'old content\n');
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcFile, destDiff, { force: true, copied, skipped }), true);
    assert.deepEqual(copied, [destDiff]);
    assert.equal(readFileSync(destDiff, 'utf8'), 'hello world\n');

    // missing dest copies
    const destMissing = path.join(workDir, 'missing.txt');
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcFile, destMissing, { force: true, copied, skipped }), true);
    assert.deepEqual(copied, [destMissing]);

    // symlink dest pointing to identical content is replaced
    const destSym = path.join(workDir, 'sym-dest.txt');
    symlinkSync(destSame, destSym);
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcFile, destSym, { force: true, copied, skipped }), true);
    assert.deepEqual(copied, [destSym]);
    assert.equal(lstatSync(destSym).isSymbolicLink(), false);

    // symlink src is copied rather than skipped
    const srcSym = path.join(workDir, 'sym-src.txt');
    const destFromSym = path.join(workDir, 'from-sym.txt');
    symlinkSync(srcFile, srcSym);
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcSym, destFromSym, { force: true, copied, skipped }), true);
    assert.deepEqual(copied, [destFromSym]);
    assert.equal(lstatSync(destFromSym).isSymbolicLink(), true);

    // directory src and dest are copied rather than skipped
    const srcDir = path.join(workDir, 'dir-src');
    const destDir = path.join(workDir, 'dir-dest');
    mkdirSync(srcDir, { recursive: true });
    mkdirSync(destDir, { recursive: true });
    writeFileSync(path.join(srcDir, 'a.txt'), 'a\n');
    writeFileSync(path.join(destDir, 'a.txt'), 'a\n');
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcDir, destDir, { force: true, copied, skipped }), true);
    assert.deepEqual(copied, [destDir]);

    // 2. updateRepo records unchanged AGENTS.md, collection README, and identical vendored binary in skipped
    initRepo(repo, { selfContained: true, worktrees: true, harness: 'claude', homeDir: fakeHome });
    const adrReadme = path.join(repo, 'docs/adr/README.md');
    writeFileSync(adrReadme, '---\ncollection: true\n---\n# ADRs\n');
    const firstUpd = updateRepo(repo, { harness: 'claude', homeDir: fakeHome });
    assert.ok(firstUpd.copied.includes(adrReadme));

    const agentsPath = path.join(repo, 'AGENTS.md');
    const vendoredRig = path.join(repo, '.rig/bin/rig.mjs');
    utimesSync(vendoredRig, oldTime, oldTime);

    const noopUpd = updateRepo(repo, { harness: 'claude', homeDir: fakeHome });
    assert.ok(noopUpd.skipped.includes(agentsPath));
    assert.equal(noopUpd.copied.includes(agentsPath), false);
    assert.ok(noopUpd.skipped.includes(adrReadme));
    assert.equal(noopUpd.copied.includes(adrReadme), false);
    assert.ok(noopUpd.skipped.includes(vendoredRig));
    assert.equal(noopUpd.copied.includes(vendoredRig), false);
    assert.equal(lstatSync(vendoredRig).mtimeMs, oldTime.getTime());
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('install, update, profile set, and model resolve accept --flag=value and out-of-order options via parseCliArgs', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-parsecli-home-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-parsecli-repo-'));
  const runRig = (...cliArgs) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...cliArgs], {
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });
  try {
    // 1. `rig install` with --flag=value
    const installRes = runRig('install', `--home=${fakeHome}`, '--harnesses=codex');
    assert.equal(installRes.status, 0, installRes.stderr);
    assert.match(installRes.stdout, /configured \[codex\]/);
    assert.deepEqual(readRigState(fakeHome).installedHarnesses, ['codex']);

    // 2. `rig install` with space-separated --flag value
    const installSpaceRes = runRig('install', '--home', fakeHome, '--harnesses', 'antigravity');
    assert.equal(installSpaceRes.status, 0, installSpaceRes.stderr);
    assert.match(installSpaceRes.stdout, /configured \[antigravity\]/);

    // 3. `rig update` with --home=<dir>, --repo=<dir>, and --harness=<id>
    initRepo(repo, { selfContained: true, worktrees: false, harness: 'codex', homeDir: fakeHome });
    const updateRes = runRig('update', `--home=${fakeHome}`, `--repo=${repo}`, '--harness=codex');
    assert.equal(updateRes.status, 0, updateRes.stderr);
    assert.match(updateRes.stdout, /repos refreshed: 0, up to date: 1/);

    // 4. `rig profile set` with flags before positionals and --flag=value
    const setRes = runRig(
      'profile',
      'set',
      '--harness=antigravity',
      '--effort=high',
      '--subagent-model=pro',
      'worker',
      'gemini-helium-tiered-xhigh',
    );
    assert.equal(setRes.status, 0, setRes.stderr);
    assert.match(setRes.stdout, /Updated role 'worker' in profile 'antigravity-custom' \(antigravity\)/);
    assert.match(setRes.stdout, /model=gemini-helium-tiered-xhigh, subagentModel=pro, effort=high/);

    // 5. `rig model resolve` with flags before positional and --flag=value
    const resolveRes = runRig('model', 'resolve', '--harness=claude', '--profile=claude-pro', '--json', 'verifier');
    assert.equal(resolveRes.status, 0, resolveRes.stderr);
    const resolved = JSON.parse(resolveRes.stdout);
    assert.equal(resolved.harness, 'claude');
    assert.equal(resolved.profile, 'claude-pro');
    assert.equal(resolved.role, 'verifier');
    assert.equal(resolved.model, 'claude-sonnet-5-5');
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});

test('copyFileSafe replaces an existing regular file or directory with a symlink under force: true', () => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'rig-copy-sym-over-file-'));
  try {
    const targetFile = path.join(workDir, 'target.txt');
    const srcSym = path.join(workDir, 'src-sym.txt');
    const destFile = path.join(workDir, 'dest-file.txt');
    writeFileSync(targetFile, 'linked content\n');
    writeFileSync(destFile, 'regular content\n');
    symlinkSync(targetFile, srcSym);

    // force: false skips existing regular file
    let copied = [];
    let skipped = [];
    assert.equal(copyFileSafe(srcSym, destFile, { force: false, copied, skipped }), false);
    assert.deepEqual(copied, []);
    assert.deepEqual(skipped, [destFile]);
    assert.equal(lstatSync(destFile).isSymbolicLink(), false);
    assert.equal(readFileSync(destFile, 'utf8'), 'regular content\n');

    // force: true replaces existing regular file with symlink cleanly
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcSym, destFile, { force: true, copied, skipped }), true);
    assert.deepEqual(copied, [destFile]);
    assert.deepEqual(skipped, []);
    assert.equal(lstatSync(destFile).isSymbolicLink(), true);
    assert.equal(readlinkSync(destFile), targetFile);
    assert.equal(readFileSync(destFile, 'utf8'), 'linked content\n');

    // force: true replaces existing directory with symlink cleanly
    const destDir = path.join(workDir, 'dest-dir');
    mkdirSync(destDir, { recursive: true });
    writeFileSync(path.join(destDir, 'old.txt'), 'old\n');
    copied = [];
    skipped = [];
    assert.equal(copyFileSafe(srcSym, destDir, { force: true, copied, skipped }), true);
    assert.deepEqual(copied, [destDir]);
    assert.equal(lstatSync(destDir).isSymbolicLink(), true);
    assert.equal(readlinkSync(destDir), targetFile);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('updateRepo autoCommit does not prepend host ~/.local/bin to PATH when homeDir is false', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-upd-autocommit-home-');
  const fakeHostHome = mkdtempSync(path.join(tmpdir(), 'rig-upd-autocommit-host-'));
  const customHooksDir = path.join(root, '.custom-hooks');
  const capturedPathFile = path.join(fakeHostHome, 'captured-path.txt');
  const hostLocalBin = path.join(fakeHostHome, '.local', 'bin');
  try {
    mkdirSync(hostLocalBin, { recursive: true });
    mkdirSync(customHooksDir, { recursive: true });
    const hookScript = path.join(customHooksDir, 'pre-commit');
    writeFileSync(hookScript, `#!/bin/sh\nprintf '%s' "$PATH" > ${JSON.stringify(capturedPathFile)}\nexit 0\n`);
    chmodSync(hookScript, 0o755);

    initRepo(root, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });
    const staleModels = path.join(root, '.rig/templates/models.json');
    const staleDefault = path.join(root, '.rig/templates/rig-config.default.json');
    writeFileSync(staleModels, '{}\n');
    writeFileSync(staleDefault, '{}\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'seed rig assets and stale templates');
    git(root, 'config', 'core.hooksPath', customHooksDir);

    const rigModuleUrl = pathToFileURL(path.join(RIG_ROOT, 'bin/rig.mjs')).href;
    const probeFalse = [
      `import assert from 'node:assert/strict';`,
      `import { updateRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `const res = updateRepo(${JSON.stringify(root)}, { harness: 'claude', autoCommit: true, homeDir: false });`,
      `assert.equal(res.committed, true, res.commitError || 'expected autoCommit to succeed');`,
    ].join('\n');
    const subFalse = spawnSync(process.execPath, ['--input-type=module', '-e', probeFalse], {
      env: { ...process.env, HOME: fakeHostHome },
      encoding: 'utf8',
    });
    assert.equal(subFalse.status, 0, `${subFalse.stdout}${subFalse.stderr}`);
    const falsePathEntries = readFileSync(capturedPathFile, 'utf8').split(':');
    assert.equal(falsePathEntries.includes(hostLocalBin), false);

    // Re-seed a stale file and confirm homeDir: null still prepends host ~/.local/bin
    writeFileSync(staleModels, '{}\n');
    git(root, 'add', staleModels);
    git(root, 'commit', '-qm', 're-seed stale models.json');
    const probeNull = [
      `import assert from 'node:assert/strict';`,
      `import { updateRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `const res = updateRepo(${JSON.stringify(root)}, { harness: 'claude', autoCommit: true, homeDir: null });`,
      `assert.equal(res.committed, true, res.commitError || 'expected autoCommit to succeed');`,
    ].join('\n');
    const subNull = spawnSync(process.execPath, ['--input-type=module', '-e', probeNull], {
      env: { ...process.env, HOME: fakeHostHome },
      encoding: 'utf8',
    });
    assert.equal(subNull.status, 0, `${subNull.stdout}${subNull.stderr}`);
    const nullPathEntries = readFileSync(capturedPathFile, 'utf8').split(':');
    assert.equal(nullPathEntries.includes(hostLocalBin), true);
  } finally {
    cleanup();
    rmSync(fakeHostHome, { recursive: true, force: true });
  }
});

test('initRepo records unchanged collection README.md files in skipped', () => {
  const repo = mkdtempSync(path.join(tmpdir(), 'rig-init-col-readme-'));
  try {
    const adrReadme = path.join(repo, 'docs/adr/README.md');
    mkdirSync(path.dirname(adrReadme), { recursive: true });
    writeFileSync(adrReadme, '---\ncollection: true\n---\n# ADRs\n');

    const firstInit = initRepo(repo, { force: true, worktrees: false, homeDir: false });
    assert.ok(firstInit.copied.includes(adrReadme));
    assert.equal(firstInit.skipped.includes(adrReadme), false);

    const secondInit = initRepo(repo, { force: true, worktrees: false, homeDir: false });
    assert.ok(secondInit.skipped.includes(adrReadme));
    assert.equal(secondInit.copied.includes(adrReadme), false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('rig allow remote supports -- end-of-options separator', () => {
  const { root, cleanup } = makeRepoWithHistory('rig-allow-ddash-');
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-allow-ddash-home-'));
  const dashParent = mkdtempSync(path.join(tmpdir(), 'rig-allow-ddash-parent-'));
  const dashRepo = path.join(dashParent, '-dash-repo');
  const runRig = (cwd, ...cliArgs) =>
    spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), ...cliArgs], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, HOME: fakeHome },
    });

  try {
    mkdirSync(dashRepo, { recursive: true });
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dashRepo, encoding: 'utf8' });

    const addRes = runRig(root, 'allow', 'remote', '--ttl', '2h', '--json', '--', 'box-a', root);
    assert.equal(addRes.status, 0, addRes.stderr);
    assert.equal(JSON.parse(addRes.stdout).host, 'box-a');

    const listRes = runRig(root, 'allow', 'remote', '--list', '--home', fakeHome, '--json', '--', root);
    assert.equal(listRes.status, 0, listRes.stderr);
    assert.deepEqual(JSON.parse(listRes.stdout).repoHosts.map((h) => h.host), ['box-a']);

    const addDashRes = runRig(dashParent, 'allow', 'remote', '--json', '--', 'box-dash', '-dash-repo');
    assert.equal(addDashRes.status, 0, addDashRes.stderr);
    assert.equal(JSON.parse(addDashRes.stdout).host, 'box-dash');

    const listDashRes = runRig(dashParent, 'allow', 'remote', '--list', '--home', fakeHome, '--json', '--', '-dash-repo');
    assert.equal(listDashRes.status, 0, listDashRes.stderr);
    assert.deepEqual(JSON.parse(listDashRes.stdout).repoHosts.map((h) => h.host), ['box-dash']);

    const revokeRes = runRig(root, 'allow', 'remote', '--revoke', 'box-a', '--json', '--', root);
    assert.equal(revokeRes.status, 0, revokeRes.stderr);
    assert.equal(JSON.parse(revokeRes.stdout).removed, true);

    const helpPosRes = runRig(root, 'allow', 'remote', '--list', '--home', fakeHome, '--json', '--', '--help');
    assert.equal(helpPosRes.status, 0, helpPosRes.stderr);
    assert.equal(helpPosRes.stdout.startsWith('Usage:'), false);
    assert.deepEqual(JSON.parse(helpPosRes.stdout).repoHosts, []);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(dashParent, { recursive: true, force: true });
  }
});

test('checkRepoPendingUpdates flags and updateRepo prunes legacy .rig/hooks/hook-io.mjs', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-prune-hook-io-');
  try {
    assert.equal(VENDORED_RIG_FILES.some((f) => f.dest === '.rig/hooks/hook-io.mjs'), false);
    initRepo(root, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });

    const legacyHookIo = path.join(root, '.rig/hooks/hook-io.mjs');
    const canonicalHookIo = path.join(root, '.rig/hooks/lib/hook-io.mjs');
    assert.equal(existsSync(canonicalHookIo), true);

    writeFileSync(legacyHookIo, '// stale duplicate hook-io\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'seed self-contained repo with legacy hook-io.mjs');

    const pendingBefore = checkRepoPendingUpdates(root, { harness: 'claude', homeDir: false });
    assert.equal(pendingBefore.hasPendingUpdates, true);
    assert.ok(pendingBefore.pendingFiles.includes(legacyHookIo));

    const upd = updateRepo(root, { harness: 'claude', homeDir: false, autoCommit: true });
    assert.equal(existsSync(legacyHookIo), false);
    assert.equal(existsSync(canonicalHookIo), true);
    assert.ok(upd.removed.includes(legacyHookIo));
    assert.equal(upd.committed, true, upd.commitError || 'expected legacy removal to auto-commit');

    const pendingAfter = checkRepoPendingUpdates(root, { harness: 'claude', homeDir: false });
    assert.equal(pendingAfter.hasPendingUpdates, false, JSON.stringify(pendingAfter.pendingFiles));
  } finally {
    cleanup();
  }
});

test('updateRepo autoCommit isolates HOME and XDG env vars and ignores host ~/.gitconfig when homeDir is false', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-upd-autocommit-iso-');
  const noIdentityRepo = mkdtempSync(path.join(tmpdir(), 'rig-upd-autocommit-noid-'));
  const fakeHostHome = mkdtempSync(path.join(tmpdir(), 'rig-upd-autocommit-iso-host-'));
  const fakeXdgConfig = path.join(fakeHostHome, 'xdg-config');
  const fakeXdgCache = path.join(fakeHostHome, 'xdg-cache');
  const customHooksDir = path.join(root, '.custom-hooks');
  const capturedEnvFile = path.join(fakeHostHome, 'captured-env.json');
  const hostLocalBin = path.join(fakeHostHome, '.local', 'bin');
  const hostStatePath = path.join(fakeHostHome, '.config', 'agent-rig', 'state.json');
  const rigModuleUrl = pathToFileURL(path.join(RIG_ROOT, 'bin/rig.mjs')).href;
  try {
    mkdirSync(hostLocalBin, { recursive: true });
    mkdirSync(fakeXdgConfig, { recursive: true });
    mkdirSync(fakeXdgCache, { recursive: true });
    mkdirSync(customHooksDir, { recursive: true });
    writeFileSync(
      path.join(fakeHostHome, '.gitconfig'),
      '[user]\n  name = Host User\n  email = host@example.com\n',
    );

    // Part A: repo with local git identity; capture subprocess HOME, os.homedir(), XDG vars, and PATH
    const captureScriptPath = path.join(customHooksDir, 'capture-env.mjs');
    writeFileSync(
      captureScriptPath,
      [
        "import { writeFileSync } from 'node:fs';",
        "import { homedir } from 'node:os';",
        `writeFileSync(${JSON.stringify(capturedEnvFile)}, JSON.stringify({`,
        '  home: process.env.HOME ?? null,',
        '  nodeHome: homedir(),',
        '  xdgConfigHome: process.env.XDG_CONFIG_HOME ?? null,',
        '  xdgCacheHome: process.env.XDG_CACHE_HOME ?? null,',
        '  path: process.env.PATH ?? "",',
        '}));',
        '',
      ].join('\n'),
    );
    const hookScript = path.join(customHooksDir, 'pre-commit');
    writeFileSync(
      hookScript,
      `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(captureScriptPath)}\n`,
    );
    chmodSync(hookScript, 0o755);

    initRepo(root, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });
    const staleModels = path.join(root, '.rig/templates/models.json');
    writeFileSync(staleModels, '{}\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'seed rig assets and stale models.json');
    git(root, 'config', 'core.hooksPath', customHooksDir);

    const probeEnvCapture = [
      `import assert from 'node:assert/strict';`,
      `import { updateRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `const res = updateRepo(${JSON.stringify(root)}, { harness: 'claude', autoCommit: true, homeDir: false });`,
      `assert.equal(res.committed, true, res.commitError || 'expected autoCommit to succeed');`,
    ].join('\n');
    const subCapture = spawnSync(process.execPath, ['--input-type=module', '-e', probeEnvCapture], {
      env: {
        ...process.env,
        HOME: fakeHostHome,
        XDG_CONFIG_HOME: fakeXdgConfig,
        XDG_CACHE_HOME: fakeXdgCache,
      },
      encoding: 'utf8',
    });
    assert.equal(subCapture.status, 0, `${subCapture.stdout}${subCapture.stderr}`);
    const captured = JSON.parse(readFileSync(capturedEnvFile, 'utf8'));
    assert.ok(captured.home && captured.home !== fakeHostHome, `expected isolated HOME, got ${captured.home}`);
    assert.equal(captured.nodeHome, captured.home);
    assert.equal(existsSync(captured.home), false, 'ephemeral autoCommit HOME should be cleaned up');
    assert.equal(captured.xdgConfigHome, null);
    assert.equal(captured.xdgCacheHome, null);
    assert.equal(captured.path.split(':').includes(hostLocalBin), false);
    assert.equal(existsSync(hostStatePath), false);

    // Part B: repo without local user.name/user.email must not inherit identity from host ~/.gitconfig
    const idEnv = {
      ...process.env,
      HOME: fakeHostHome,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Seed User',
      GIT_AUTHOR_EMAIL: 'seed@example.com',
      GIT_COMMITTER_NAME: 'Seed User',
      GIT_COMMITTER_EMAIL: 'seed@example.com',
    };
    const gitNoId = (...args) => spawnSync('git', args, { cwd: noIdentityRepo, encoding: 'utf8', env: idEnv });
    gitNoId('init', '-q', '-b', 'main');
    writeFileSync(path.join(noIdentityRepo, 'app.js'), 'console.log(1);\n');
    initRepo(noIdentityRepo, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });
    const noIdStale = path.join(noIdentityRepo, '.rig/templates/models.json');
    writeFileSync(noIdStale, '{}\n');
    gitNoId('add', '-A');
    assert.equal(gitNoId('commit', '-qm', 'seed repo without local identity').status, 0);

    const isolatedSubEnv = {
      ...process.env,
      HOME: fakeHostHome,
      GIT_CONFIG_NOSYSTEM: '1',
    };
    for (const key of [
      'GIT_AUTHOR_NAME',
      'GIT_AUTHOR_EMAIL',
      'GIT_COMMITTER_NAME',
      'GIT_COMMITTER_EMAIL',
      'EMAIL',
      'GIT_CONFIG_GLOBAL',
      'XDG_CONFIG_HOME',
      'XDG_CACHE_HOME',
    ]) {
      delete isolatedSubEnv[key];
    }

    const probeNoGitconfig = [
      `import assert from 'node:assert/strict';`,
      `import { updateRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `const res = updateRepo(${JSON.stringify(noIdentityRepo)}, { harness: 'claude', autoCommit: true, homeDir: false });`,
      `assert.equal(res.committed, false, 'expected autoCommit without local git identity to fail under homeDir: false');`,
      `assert.match(res.commitError || '', /Author identity unknown|unable to auto-detect email address/i);`,
    ].join('\n');
    const subNoGitconfig = spawnSync(process.execPath, ['--input-type=module', '-e', probeNoGitconfig], {
      env: isolatedSubEnv,
      encoding: 'utf8',
    });
    assert.equal(subNoGitconfig.status, 0, `${subNoGitconfig.stdout}${subNoGitconfig.stderr}`);
    assert.equal(existsSync(hostStatePath), false);

    // Confirm homeDir: null still inherits host ~/.gitconfig
    assert.equal(gitNoId('reset', '--hard', '-q', 'HEAD').status, 0);
    const probeWithHostGitconfig = [
      `import assert from 'node:assert/strict';`,
      `import { updateRepo } from ${JSON.stringify(rigModuleUrl)};`,
      `const res = updateRepo(${JSON.stringify(noIdentityRepo)}, { harness: 'claude', autoCommit: true, homeDir: null });`,
      `assert.equal(res.committed, true, res.commitError || 'expected homeDir: null to read host ~/.gitconfig');`,
    ].join('\n');
    const subWithHostGitconfig = spawnSync(process.execPath, ['--input-type=module', '-e', probeWithHostGitconfig], {
      env: isolatedSubEnv,
      encoding: 'utf8',
    });
    assert.equal(subWithHostGitconfig.status, 0, `${subWithHostGitconfig.stdout}${subWithHostGitconfig.stderr}`);
  } finally {
    cleanup();
    rmSync(noIdentityRepo, { recursive: true, force: true });
    rmSync(fakeHostHome, { recursive: true, force: true });
  }
});

test('checkRepoPendingUpdates flags and updateRepo removes dangling symlinks at LEGACY_VENDORED_RIG_FILES paths', () => {
  const { root, git, cleanup } = makeRepoWithHistory('rig-legacy-dangling-symlink-');
  const legacyRelPaths = [
    '.rig/templates/models.json',
    '.rig/templates/rig-config.default.json',
    '.rig/hooks/hook-io.mjs',
  ];
  try {
    initRepo(root, { selfContained: true, worktrees: false, harness: 'claude', homeDir: false });
    const legacyPaths = legacyRelPaths.map((rel) => path.join(root, rel));
    const canonicalHookIo = path.join(root, '.rig/hooks/lib/hook-io.mjs');
    assert.equal(existsSync(canonicalHookIo), true);

    for (const legacyPath of legacyPaths) {
      symlinkSync(path.join(root, 'does-not-exist', path.basename(legacyPath)), legacyPath);
      assert.equal(existsSync(legacyPath), false);
      assert.equal(lstatSync(legacyPath).isSymbolicLink(), true);
    }
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'seed dangling legacy vendored symlinks');

    const pendingBefore = checkRepoPendingUpdates(root, { harness: 'claude', homeDir: false });
    assert.equal(pendingBefore.hasPendingUpdates, true);
    for (const legacyPath of legacyPaths) {
      assert.ok(pendingBefore.pendingFiles.includes(legacyPath), `expected pendingFiles to include ${legacyPath}`);
    }

    const upd = updateRepo(root, { harness: 'claude', homeDir: false, autoCommit: true });
    assert.equal(upd.committed, true, upd.commitError || 'expected dangling symlink cleanup to auto-commit');
    assert.equal(existsSync(canonicalHookIo), true);
    for (const legacyPath of legacyPaths) {
      assert.ok(upd.removed.includes(legacyPath), `expected removed to include ${legacyPath}`);
      assert.throws(() => lstatSync(legacyPath), { code: 'ENOENT' });
    }

    const pendingAfter = checkRepoPendingUpdates(root, { harness: 'claude', homeDir: false });
    assert.equal(pendingAfter.hasPendingUpdates, false, JSON.stringify(pendingAfter.pendingFiles));

    // Also verify untracked dangling symlink detection and cleanup
    const untrackedLegacy = path.join(root, '.rig/hooks/hook-io.mjs');
    symlinkSync(path.join(root, 'missing-untracked-target'), untrackedLegacy);
    assert.equal(existsSync(untrackedLegacy), false);
    assert.equal(lstatSync(untrackedLegacy).isSymbolicLink(), true);

    const pendingUntracked = checkRepoPendingUpdates(root, { harness: 'claude', homeDir: false });
    assert.equal(pendingUntracked.hasPendingUpdates, true);
    assert.ok(pendingUntracked.pendingFiles.includes(untrackedLegacy));

    const updUntracked = updateRepo(root, { harness: 'claude', homeDir: false, autoCommit: false });
    assert.ok(updUntracked.removed.includes(untrackedLegacy));
    assert.throws(() => lstatSync(untrackedLegacy), { code: 'ENOENT' });
    assert.equal(checkRepoPendingUpdates(root, { harness: 'claude', homeDir: false }).hasPendingUpdates, false);
  } finally {
    cleanup();
  }
});

test('CLI rig context reads latest completed PLANNER_RESPONSE tokens and handles edge cases', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-context-home-'));
  const convId = 'conv-1234-abcd';
  const logsDir = path.join(fakeHome, '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs');
  const transcriptPath = path.join(logsDir, 'transcript.jsonl');

  const runContextCli = (cliArgs, extraEnv = {}) => {
    const env = { ...process.env, HOME: fakeHome, ...extraEnv };
    if (!Object.prototype.hasOwnProperty.call(extraEnv, 'ANTIGRAVITY_CONVERSATION_ID')) {
      delete env.ANTIGRAVITY_CONVERSATION_ID;
    }
    return spawnSync(process.execPath, [path.join(RIG_ROOT, 'bin/rig.mjs'), 'context', ...cliArgs], {
      encoding: 'utf8',
      env,
    });
  };

  try {
    // 1. Missing env var and no --conversation-id -> unavailable (exit 1)
    const missingEnvRes = runContextCli(['--home', fakeHome, '--json']);
    assert.equal(missingEnvRes.status, 1);
    const missingEnvJson = JSON.parse(missingEnvRes.stdout);
    assert.equal(missingEnvJson.available, false);
    assert.match(missingEnvJson.reason, /ANTIGRAVITY_CONVERSATION_ID/);

    // 2. Path traversal conversation ID rejected
    const badIdCli = runContextCli(['--conversation-id', '../escape', '--home', fakeHome, '--json']);
    assert.equal(badIdCli.status, 1);
    const badIdJson = JSON.parse(badIdCli.stdout);
    assert.equal(badIdJson.available, false);
    assert.match(badIdJson.reason, /Invalid conversation ID/);

    // 3. Missing transcript file -> unavailable
    const missingFileRes = runContextCli(['--conversation-id', convId, '--home', fakeHome]);
    assert.equal(missingFileRes.status, 1);
    assert.match(missingFileRes.stderr, /rig context: unavailable/);

    // 4. Transcript with multiple PLANNER_RESPONSE rows, a GENERIC tool-output row
    //    mentioning "PLANNER_RESPONSE" in its content, an in-progress PLANNER_RESPONSE
    //    lacking token fields, and a trailing partial JSONL line -> returns ONLY latest
    //    completed PLANNER_RESPONSE (never sums across turns, never matches tool output).
    mkdirSync(logsDir, { recursive: true });
    const rows = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'start' }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'gemini-4-neon-high',
        input_tokens: 90000,
        cache_read_tokens: 0,
        output_tokens: 400,
      }),
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        model: 'gemini-4-neon-high',
        input_tokens: 4200,
        cache_read_tokens: 120800,
        output_tokens: 250,
      }),
      JSON.stringify({
        step_index: 3,
        type: 'GENERIC',
        content: '{"type":"PLANNER_RESPONSE","input_tokens":999999,"cache_read_tokens":999999}',
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        status: 'RUNNING',
      }),
      '{"step_index":5,"type":"PLANNER_RESPONSE","input_tokens":',
    ];
    writeFileSync(transcriptPath, `${rows.join('\n')}\n`, 'utf8');

    // Via ANTIGRAVITY_CONVERSATION_ID env var (text output)
    const okTextRes = runContextCli(['--home', fakeHome], { ANTIGRAVITY_CONVERSATION_ID: convId });
    assert.equal(okTextRes.status, 0, okTextRes.stderr);
    assert.match(okTextRes.stdout, /rig context: 125000 tokens \(~125k; input=4200, cache_read=120800, step=2\)/);

    // Via --conversation-id flag (JSON output)
    const okJsonRes = runContextCli(['--conversation-id', convId, '--home', fakeHome, '--json']);
    assert.equal(okJsonRes.status, 0, okJsonRes.stderr);
    const parsed = JSON.parse(okJsonRes.stdout);
    assert.equal(parsed.available, true);
    assert.equal(parsed.tokens, 125000);
    assert.equal(parsed.inputTokens, 4200);
    assert.equal(parsed.cacheReadTokens, 120800);
    assert.equal(parsed.outputTokens, 250);
    assert.equal(parsed.stepIndex, 2);
    assert.equal(parsed.model, 'gemini-4-neon-high');
    assert.equal(parsed.transcriptPath, transcriptPath);

    // 5. Transcript with no PLANNER_RESPONSE token entries -> unavailable
    writeFileSync(transcriptPath, `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: 'hi' })}\n`, 'utf8');
    const noPlannerCli = runContextCli(['--conversation-id', convId, '--home', fakeHome, '--json']);
    assert.equal(noPlannerCli.status, 1);
    const noPlannerJson = JSON.parse(noPlannerCli.stdout);
    assert.equal(noPlannerJson.available, false);
    assert.match(noPlannerJson.reason, /No PLANNER_RESPONSE entry/);
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('dangling symlinks are deleted on disk across prune, link, copy, install, update, and eject paths on Node 24+', () => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-dangling-home-'));
  const workDir = mkdtempSync(path.join(tmpdir(), 'rig-dangling-work-'));
  const repoDir = mkdtempSync(path.join(tmpdir(), 'rig-dangling-repo-'));
  try {
    // 1. pruneDanglingRigSymlinks (~/.local/bin), pruneRigSymlinks (claude/codex/cursor),
    //    writeHydratedFile, copyOrHydrateDir, pruneMissingRigEntries, and wrapper/pluginDir replacement
    const localBinDir = path.join(fakeHome, '.local/bin');
    const agyBinDir = path.join(fakeHome, '.gemini/antigravity/bin');
    const agyPluginsDir = path.join(fakeHome, '.gemini/config/plugins');
    const agyPluginDir = path.join(agyPluginsDir, 'agent-rig');
    const claudeDir = path.join(fakeHome, '.claude');
    const codexDir = path.join(fakeHome, '.codex');
    const cursorDir = path.join(fakeHome, '.cursor');
    for (const d of [
      localBinDir,
      agyBinDir,
      agyPluginsDir,
      path.join(claudeDir, 'skills'),
      path.join(claudeDir, 'agents'),
      path.join(claudeDir, 'rules'),
      path.join(codexDir, 'skills'),
      path.join(cursorDir, 'rules'),
    ]) {
      mkdirSync(d, { recursive: true });
    }

    const danglingLocalBin = path.join(localBinDir, 'dangling-rig');
    symlinkSync(path.join(RIG_ROOT, 'bin/does-not-exist'), danglingLocalBin);
    const danglingClaudeSkill = path.join(claudeDir, 'skills/removed-skill');
    symlinkSync(path.join(RIG_ROOT, 'skills/does-not-exist'), danglingClaudeSkill);
    const danglingClaudeAgent = path.join(claudeDir, 'agents/removed.md');
    symlinkSync(path.join(RIG_ROOT, 'agents/does-not-exist.md'), danglingClaudeAgent);
    const danglingClaudeRule = path.join(claudeDir, 'rules/removed.md');
    symlinkSync(path.join(RIG_ROOT, 'rules/does-not-exist.md'), danglingClaudeRule);
    const danglingCodexSkill = path.join(codexDir, 'skills/removed-skill');
    symlinkSync(path.join(RIG_ROOT, 'skills/does-not-exist'), danglingCodexSkill);
    const danglingCursorRule = path.join(cursorDir, 'rules/removed.md');
    symlinkSync(path.join(RIG_ROOT, 'rules/does-not-exist.md'), danglingCursorRule);
    const unrelatedDangling = path.join(claudeDir, 'skills/unrelated-dangling');
    symlinkSync(path.join(workDir, 'outside-missing'), unrelatedDangling);

    // Dangling symlinks at install destinations pointing outside RIG_ROOT must be unlinked, not followed
    const missingLocalRigTarget = path.join(workDir, 'missing-local-rig');
    const localBinRig = path.join(localBinDir, 'rig');
    symlinkSync(missingLocalRigTarget, localBinRig);
    const missingAgyRigTarget = path.join(workDir, 'missing-agy-rig');
    const agyRig = path.join(agyBinDir, 'rig');
    symlinkSync(missingAgyRigTarget, agyRig);
    const missingPluginTarget = path.join(workDir, 'missing-plugin-dir');
    symlinkSync(missingPluginTarget, agyPluginDir);
    const missingAgentTarget = path.join(workDir, 'missing-verifier-target.md');
    const claudeVerifier = path.join(claudeDir, 'agents/verifier.md');
    symlinkSync(missingAgentTarget, claudeVerifier);
    const missingSkillTarget = path.join(workDir, 'missing-dispatch-target');
    const claudeDispatch = path.join(claudeDir, 'skills/dispatch');
    symlinkSync(missingSkillTarget, claudeDispatch);

    const installRes = installRig({ homeDir: fakeHome, harnesses: ['antigravity', 'claude', 'codex', 'cursor'] });
    for (const prunedPath of [
      danglingLocalBin,
      danglingClaudeSkill,
      danglingClaudeAgent,
      danglingClaudeRule,
      danglingCodexSkill,
      danglingCursorRule,
    ]) {
      assert.ok(installRes.pruned.includes(prunedPath), `expected pruned to include ${prunedPath}`);
      assert.throws(() => lstatSync(prunedPath), { code: 'ENOENT' });
    }
    assert.equal(lstatSync(unrelatedDangling).isSymbolicLink(), true);

    assert.equal(lstatSync(localBinRig).isSymbolicLink(), false);
    assert.equal(lstatSync(localBinRig).isFile(), true);
    assert.throws(() => lstatSync(missingLocalRigTarget), { code: 'ENOENT' });
    assert.equal(lstatSync(agyRig).isSymbolicLink(), false);
    assert.equal(lstatSync(agyRig).isFile(), true);
    assert.throws(() => lstatSync(missingAgyRigTarget), { code: 'ENOENT' });
    assert.equal(lstatSync(agyPluginDir).isSymbolicLink(), false);
    assert.equal(lstatSync(agyPluginDir).isDirectory(), true);
    assert.throws(() => lstatSync(missingPluginTarget), { code: 'ENOENT' });
    assert.equal(lstatSync(claudeVerifier).isSymbolicLink(), false);
    assert.equal(lstatSync(claudeVerifier).isFile(), true);
    assert.throws(() => lstatSync(missingAgentTarget), { code: 'ENOENT' });
    assert.equal(lstatSync(claudeDispatch).isSymbolicLink(), false);
    assert.equal(lstatSync(claudeDispatch).isDirectory(), true);
    assert.ok(existsSync(path.join(claudeDispatch, 'SKILL.md')));
    assert.throws(() => lstatSync(missingSkillTarget), { code: 'ENOENT' });

    // 2. pruneMissingRigEntries removes dangling symlink in Antigravity plugin skills dir
    const danglingAgySkill = path.join(agyPluginDir, 'skills/removed-skill');
    symlinkSync(path.join(workDir, 'missing-agy-skill'), danglingAgySkill);
    assert.equal(lstatSync(danglingAgySkill).isSymbolicLink(), true);
    const agyUpdate = updateRig({ homeDir: fakeHome });
    assert.ok(agyUpdate.pruned.includes(danglingAgySkill));
    assert.throws(() => lstatSync(danglingAgySkill), { code: 'ENOENT' });

    // 3. linkSafe replaces an existing dangling symlink under force: true (and skips under force: false)
    const realTarget = path.join(workDir, 'real-target.txt');
    writeFileSync(realTarget, 'ok\n');
    const danglingLink = path.join(workDir, 'dangling-link.txt');
    const oldMissingTarget = path.join(workDir, 'old-missing-target.txt');
    symlinkSync(oldMissingTarget, danglingLink);
    const skipLinked = [];
    const skipList = [];
    assert.equal(linkSafe(realTarget, danglingLink, { force: false, linked: skipLinked, skipped: skipList }), false);
    assert.deepEqual(skipList, [danglingLink]);
    assert.equal(readlinkSync(danglingLink), oldMissingTarget);

    const forceLinked = [];
    const forceSkipped = [];
    assert.equal(linkSafe(realTarget, danglingLink, { force: true, linked: forceLinked, skipped: forceSkipped }), true);
    assert.deepEqual(forceLinked, [danglingLink]);
    assert.equal(lstatSync(danglingLink).isSymbolicLink(), true);
    assert.equal(readlinkSync(danglingLink), realTarget);
    assert.throws(() => lstatSync(oldMissingTarget), { code: 'ENOENT' });

    // 4. copyFileSafe replaces a dangling symlink destination without touching its missing target
    const copyDest = path.join(workDir, 'copy-dest.txt');
    const missingCopyTarget = path.join(workDir, 'missing-copy-target.txt');
    symlinkSync(missingCopyTarget, copyDest);
    const copied = [];
    const copySkipped = [];
    assert.equal(copyFileSafe(realTarget, copyDest, { force: true, copied, skipped: copySkipped }), true);
    assert.deepEqual(copied, [copyDest]);
    assert.equal(lstatSync(copyDest).isSymbolicLink(), false);
    assert.equal(lstatSync(copyDest).isFile(), true);
    assert.throws(() => lstatSync(missingCopyTarget), { code: 'ENOENT' });

    // 5. pruneOwnedRigSkills removes a dangling symlink for a retired skill in a self-contained repo
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir });
    initRepo(repoDir, { selfContained: true, worktrees: false, harness: 'claude', homeDir: fakeHome });
    const retiredDangling = path.join(repoDir, '.claude/skills/backlog-audit');
    symlinkSync(path.join(workDir, 'missing-retired-skill'), retiredDangling);
    assert.equal(lstatSync(retiredDangling).isSymbolicLink(), true);
    const updRepoRes = updateRepo(repoDir, { rigRoot: RIG_ROOT, autoCommit: false, homeDir: fakeHome });
    assert.ok(updRepoRes.removed.includes(retiredDangling));
    assert.throws(() => lstatSync(retiredDangling), { code: 'ENOENT' });

    // 6. ejectRepo removes dangling symlinks at .rig and scripts/git-hooks
    const ejectRepoDir = path.join(workDir, 'eject-dangling-repo');
    mkdirSync(path.join(ejectRepoDir, 'scripts'), { recursive: true });
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: ejectRepoDir });
    const danglingRigDir = path.join(ejectRepoDir, '.rig');
    const danglingLegacyHooks = path.join(ejectRepoDir, 'scripts/git-hooks');
    symlinkSync(path.join(workDir, 'missing-dot-rig'), danglingRigDir);
    symlinkSync(path.join(workDir, 'missing-git-hooks'), danglingLegacyHooks);
    const ejectRes = ejectRepo(ejectRepoDir, { homeDir: fakeHome });
    assert.ok(ejectRes.removedPaths.includes(danglingRigDir));
    assert.ok(ejectRes.removedPaths.includes(danglingLegacyHooks));
    assert.throws(() => lstatSync(danglingRigDir), { code: 'ENOENT' });
    assert.throws(() => lstatSync(danglingLegacyHooks), { code: 'ENOENT' });
  } finally {
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  }
});





