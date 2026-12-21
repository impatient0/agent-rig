import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { evaluateCommand, evaluateToolCall } from '../hooks/guard-secret-exposure.mjs';
import {
  installRig,
  initRepo,
  updateRepo,
  checkRepoPendingUpdates,
} from '../bin/rig.mjs';

const RIG_ROOT = path.resolve(import.meta.dirname, '..');
const HOOK = path.resolve(RIG_ROOT, 'hooks/guard-secret-exposure.mjs');

function makeRepo({ rigged = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'rig-secret-guard-'));
  const homeDir = mkdtempSync(path.join(tmpdir(), 'rig-secret-home-'));
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  writeFileSync(path.join(root, 'README.md'), '# test\n');
  if (rigged) {
    mkdirSync(path.join(root, '.rig/hooks'), { recursive: true });
    writeFileSync(path.join(root, '.rig/hooks/pre-commit'), '#!/bin/sh\nexit 0\n');
    writeFileSync(path.join(root, '.rig/hooks/guard-secret-exposure.mjs'), '// rigged\n');
  }
  git('add', '-A');
  git('commit', '-qm', 'init');
  const wt = path.join(root, '.worktrees', 'feat-1');
  git('worktree', 'add', '-q', '-b', 'feature/feat-1', wt, 'main');
  return {
    root,
    wt,
    homeDir,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      rmSync(homeDir, { recursive: true, force: true });
    },
  };
}

test('unrigged repository isolation allows host/repo reads while rigged sessions protect $HOME and target paths', () => {
  const unrigged = makeRepo({ rigged: false });
  const rigged = makeRepo({ rigged: true });
  try {
    writeFileSync(path.join(unrigged.root, '.env'), 'SECRET=1\n');
    writeFileSync(path.join(rigged.root, '.env'), 'SECRET=1\n');
    mkdirSync(path.join(unrigged.homeDir, '.ssh'), { recursive: true });
    writeFileSync(path.join(unrigged.homeDir, '.ssh/id_ed25519'), 'dummy\n');
    mkdirSync(path.join(rigged.homeDir, '.ssh'), { recursive: true });
    writeFileSync(path.join(rigged.homeDir, '.ssh/id_ed25519'), 'dummy\n');

    // Unrigged repo: file reads, grep, and shell commands stay unblocked
    assert.equal(
      evaluateToolCall({ toolName: 'Read', filePath: path.join(unrigged.root, '.env'), cwd: unrigged.root }, { homeDir: unrigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'allow',
    );
    assert.equal(
      evaluateToolCall({ toolName: 'Read', filePath: '~/.ssh/id_ed25519', cwd: unrigged.root }, { homeDir: unrigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'allow',
    );
    assert.equal(evaluateCommand('cat .env', unrigged.root, { homeDir: unrigged.homeDir, rigRoot: RIG_ROOT }).decision, 'allow');
    assert.equal(evaluateCommand('env', unrigged.root, { homeDir: unrigged.homeDir, rigRoot: RIG_ROOT }).decision, 'allow');

    // Cross-boundary read/shell targeting a rigged repo from an unrigged cwd IS blocked
    assert.equal(
      evaluateToolCall({ toolName: 'Read', filePath: path.join(rigged.root, '.env'), cwd: unrigged.root }, { homeDir: rigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'deny',
    );
    assert.equal(
      evaluateCommand(`cat "${path.join(rigged.root, '.env')}"`, unrigged.root, { homeDir: rigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'deny',
    );

    // Rigged session protects $HOME credentials even after `cd` to an unrigged directory
    assert.equal(
      evaluateToolCall({ toolName: 'read_file', filePath: '~/.ssh/id_ed25519', cwd: rigged.wt }, { homeDir: rigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'deny',
    );
    assert.equal(
      evaluateCommand(`cd "${unrigged.root}" && cat ~/.ssh/id_ed25519`, rigged.wt, { homeDir: rigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'deny',
    );

    // Subshell `cd` into a rigged repo does not leak into outer unrigged commands
    assert.equal(
      evaluateCommand(`(cd "${rigged.root}" && echo ok) && cat .env`, unrigged.root, { homeDir: unrigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'allow',
    );
    assert.equal(
      evaluateCommand(`cd "${rigged.root}" && (cd "${unrigged.root}" && echo ok) && cat .env`, unrigged.root, { homeDir: unrigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'deny',
    );

    // Home expansion on `cd ~/` tracks into rigged repo from unrigged cwd
    const homeRigged = path.join(rigged.homeDir, 'rigged-proj');
    mkdirSync(path.join(homeRigged, '.rig/hooks'), { recursive: true });
    writeFileSync(path.join(homeRigged, '.rig/hooks/pre-commit'), '#!/bin/sh\nexit 0\n');
    writeFileSync(path.join(homeRigged, '.env'), 'SECRET=1\n');
    assert.equal(
      evaluateCommand('cd ~/rigged-proj && cat .env', unrigged.root, { homeDir: rigged.homeDir, rigRoot: RIG_ROOT }).decision,
      'deny',
    );
  } finally {
    unrigged.cleanup();
    rigged.cleanup();
  }
});

test('file-read and search tools enforce .rig/deny globs, exemptions, and blank-slate mode', () => {
  const { root, wt, homeDir, cleanup } = makeRepo({ rigged: true });
  try {
    const opts = { homeDir, rigRoot: RIG_ROOT };

    // Built-in @defaults deny *.pem, *.key, .env, host paths
    for (const toolName of ['read_file', 'view_file', 'view_file_outline', 'view_code_item', 'Read']) {
      assert.equal(evaluateToolCall({ toolName, filePath: path.join(wt, '.env'), cwd: wt }, opts).decision, 'deny');
      assert.equal(evaluateToolCall({ toolName, filePath: path.join(wt, 'certs/tls.pem'), cwd: wt }, opts).decision, 'deny');
      assert.equal(evaluateToolCall({ toolName, filePath: path.join(wt, 'certs/tls.key'), cwd: wt }, opts).decision, 'deny');
      assert.equal(evaluateToolCall({ toolName, filePath: '~/.aws/credentials', cwd: wt }, opts).decision, 'deny');
    }

    // Built-in exemptions (!*.pub, !*.example, !*.sops.*, !*.enc.*)
    assert.equal(evaluateToolCall({ toolName: 'Read', filePath: '~/.ssh/id_ed25519.pub', cwd: wt }, opts).decision, 'allow');
    assert.equal(evaluateToolCall({ toolName: 'read_file', filePath: path.join(wt, '.env.example'), cwd: wt }, opts).decision, 'allow');
    assert.equal(evaluateToolCall({ toolName: 'view_file', filePath: path.join(wt, 'secrets.sops.yaml'), cwd: wt }, opts).decision, 'allow');
    assert.equal(evaluateToolCall({ toolName: 'Read', filePath: path.join(wt, 'db.enc.json'), cwd: wt }, opts).decision, 'allow');

    // Search tools: directory-level Grep/grep_search on non-denied directories allowed; denied paths/globs denied
    mkdirSync(path.join(homeDir, '.gnupg'), { recursive: true });
    mkdirSync(path.join(wt, 'secrets'), { recursive: true });
    assert.equal(evaluateToolCall({ toolName: 'Grep', searchPath: wt, searchGlobs: ['*.mjs'], cwd: wt }, opts).decision, 'allow');
    assert.equal(evaluateToolCall({ toolName: 'grep_search', searchPath: path.join(wt, 'src'), cwd: wt }, opts).decision, 'allow');
    assert.equal(evaluateToolCall({ toolName: 'Grep', searchPath: path.join(wt, '.env'), cwd: wt }, opts).decision, 'deny');
    assert.equal(evaluateToolCall({ toolName: 'grep_search', searchPath: '~/.gnupg', cwd: wt }, opts).decision, 'deny');
    assert.equal(evaluateToolCall({ toolName: 'Grep', searchPath: wt, searchGlobs: ['**/.env*'], cwd: wt }, opts).decision, 'deny');
    assert.equal(evaluateToolCall({ toolName: 'grep_search', searchPath: wt, searchGlobs: ['*.pem'], cwd: wt }, opts).decision, 'deny');

    // Custom .rig/deny directory rule + negation
    writeFileSync(path.join(root, '.rig/deny'), '@defaults\nsecrets/\n!secrets/public.txt\n');
    assert.equal(evaluateToolCall({ toolName: 'Grep', searchPath: path.join(wt, 'secrets'), cwd: wt }, opts).decision, 'deny');
    assert.equal(evaluateToolCall({ toolName: 'Read', filePath: path.join(wt, 'secrets/api.token'), cwd: wt }, opts).decision, 'deny');
    assert.equal(evaluateToolCall({ toolName: 'Read', filePath: path.join(wt, 'secrets/public.txt'), cwd: wt }, opts).decision, 'allow');

    // Blank-slate .rig/deny (without @defaults)
    writeFileSync(path.join(root, '.rig/deny'), 'custom-only.secret\n');
    assert.equal(evaluateToolCall({ toolName: 'Read', filePath: path.join(wt, '.env'), cwd: wt }, opts).decision, 'allow');
    assert.equal(evaluateToolCall({ toolName: 'Read', filePath: path.join(wt, 'custom-only.secret'), cwd: wt }, opts).decision, 'deny');
  } finally {
    cleanup();
  }
});

test('shell bump-stops catch the 3 classic slips while allowing safe redirects, pipes, and targeted lookups', () => {
  const { wt, homeDir, cleanup } = makeRepo({ rigged: true });
  try {
    const opts = { homeDir, rigRoot: RIG_ROOT };

    // 1. Direct file-printing commands (`cat`, `head`, `tail`, `less`, `more`, `bat`)
    for (const cmd of [
      'cat .env',
      'cat -n .env',
      'sudo -u root cat .env',
      'env -i cat .env',
      'env -u HOME cat ~/.ssh/id_ed25519',
      'command -p head -n 20 ~/.ssh/id_ed25519',
      'exec -a mycat tail -n 5 certs/app.pem',
      'time -p sudo -E env -i FOO=1 cat .env',
      'head -n 20 ~/.ssh/id_ed25519',
      'tail -n 5 certs/app.pem',
      'less ~/.aws/credentials',
      'more ~/.netrc',
      'bat --style=plain .env.local',
      'cat <.env',
      'bash -c "cat ~/.npmrc"',
      'sudo -u root bash -c "cat .env"',
      'echo "$(cat .env)"',
    ]) {
      assert.equal(evaluateCommand(cmd, wt, opts).decision, 'deny', `expected deny for: ${cmd}`);
    }
    assert.equal(evaluateCommand('cat .env.example', wt, opts).decision, 'allow');
    assert.equal(evaluateCommand('grep -q "^API_KEY=" .env', wt, opts).decision, 'allow');

    // 2. Bare `sops` decrypt to terminal stdout
    for (const cmd of [
      'sops -d secrets.sops.yaml',
      'sudo -u root sops -d secrets.sops.yaml',
      'env -i sops -d secrets.sops.yaml',
      'sops --decrypt secrets.sops.yaml',
      'sops -sd secrets.sops.yaml',
      'sops decrypt secrets.sops.yaml',
      'sops -d secrets.sops.yaml 2>/dev/null',
      'sops -d --output=- secrets.sops.yaml',
      '(cd . && sops -d secrets.sops.yaml)',
      '(cd . && sops -d secrets.sops.yaml) || echo fail',
      '(cd . && sops -d secrets.sops.yaml) && echo ok',
      '((cd . && sops -d secrets.sops.yaml) | jq .) && sops -d other.sops.yaml',
      'sops -d secrets.sops.yaml; (jq .)',
      'sops -d secrets.sops.yaml && (jq .)',
      'sops -d secrets.sops.yaml || (jq .)',
      'sops -d secrets.sops.yaml | (cd /tmp && sops -d other.sops.yaml)',
      'bash -c "sops -d secrets.sops.yaml"',
      'eval "sops -d secrets.sops.yaml"',
      'bash -c "sops -d secrets.sops.yaml && echo ok"',
      'bash -c "sops -d secrets.sops.yaml | jq .; sops -d other.sops.yaml"',
      'echo "$(sops -d secrets.sops.yaml)" | jq .',
    ]) {
      assert.equal(evaluateCommand(cmd, wt, opts).decision, 'deny', `expected deny for sops: ${cmd}`);
    }
    for (const cmd of [
      'sops -d secrets.sops.yaml >/dev/null',
      'sops -d secrets.sops.yaml > /tmp/out.yaml',
      'sops -d secrets.sops.yaml &>/dev/null',
      'sops -d secrets.sops.yaml | jq -e .KEY >/dev/null',
      '(cd . && sops -d secrets.sops.yaml) | jq .',
      '(cd . && sops -d secrets.sops.yaml) |& jq .',
      '((cd . && sops -d secrets.sops.yaml) && echo ok) | jq .',
      '(sops -d secrets.sops.yaml) | jq . | wc -l',
      'sops -d secrets.sops.yaml | (jq .)',
      'sops -d secrets.sops.yaml |& (cd /tmp && jq .)',
      'bash -c "sops -d secrets.sops.yaml" | jq .',
      'eval "sops -d secrets.sops.yaml" | jq .',
      'bash -c "sops -d secrets.sops.yaml" | (jq .)',
      'bash -c "sops -d a.yaml && sops -d b.yaml; sops -d c.yaml" | jq .',
      'bash -c "sops -d a.yaml | (jq .)"',
      '(cd . && bash -c "sops -d secrets.sops.yaml") | jq .',
      'sops -d --output out.yaml secrets.sops.yaml',
      'sops -e secrets.yaml',
      'sops exec-env secrets.sops.yaml "node app.mjs"',
      'sops exec-file secrets.sops.yaml "my-tool {}"',
    ]) {
      assert.equal(evaluateCommand(cmd, wt, opts).decision, 'allow', `expected allow for sops: ${cmd}`);
    }

    // 3. Bare environment dumps (`env`, `printenv` with 0 vars, `export -p`)
    for (const cmd of ['env', 'env -0', 'env -i', 'env -', 'env -u FOO', 'sudo -u root env -i', 'FOO=1 env', 'printenv', 'export -p', 'export']) {
      assert.equal(evaluateCommand(cmd, wt, opts).decision, 'deny', `expected deny for env dump: ${cmd}`);
    }
    for (const cmd of ['env NODE_ENV=test npm test', 'env -i NODE_ENV=test npm test', 'env --help', 'sudo -u root env --help', 'command -v env', 'printenv PATH', 'printenv --version', 'export FOO=bar']) {
      assert.equal(evaluateCommand(cmd, wt, opts).decision, 'allow', `expected allow for env cmd: ${cmd}`);
    }
  } finally {
    cleanup();
  }
});

test('end-to-end hook binary handles Antigravity and Claude Code payloads and CLI installation wires guard-secret-exposure', () => {
  const { wt, homeDir, cleanup } = makeRepo({ rigged: true });
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-secret-cli-home-'));
  const claudeRepo = mkdtempSync(path.join(tmpdir(), 'rig-secret-claude-repo-'));
  try {
    // Antigravity Read deny
    const agyReadRes = spawnSync(process.execPath, [HOOK, '--harness=antigravity'], {
      env: { ...process.env, HOME: homeDir },
      input: JSON.stringify({
        workspacePaths: [wt],
        toolCall: { name: 'read_file', args: { AbsolutePath: path.join(wt, '.env') } },
      }),
      encoding: 'utf8',
    });
    assert.equal(agyReadRes.status, 0);
    assert.equal(JSON.parse(agyReadRes.stdout).decision, 'deny');

    // Claude Code Bash deny on bare `sops -d`
    const claudeBashRes = spawnSync(process.execPath, [HOOK, '--harness=claude'], {
      env: { ...process.env, HOME: homeDir },
      input: JSON.stringify({
        cwd: wt,
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'sops -d secrets.sops.yaml' },
      }),
      encoding: 'utf8',
    });
    assert.equal(claudeBashRes.status, 0);
    assert.equal(JSON.parse(claudeBashRes.stdout).hookSpecificOutput.permissionDecision, 'deny');

    // Claude Code & Antigravity subprocess allow on piped nested shell / receiving subshell, deny on unpiped controls
    for (const [command, expected] of [
      ['sops -d secrets.sops.yaml | (jq .)', 'allow'],
      ['sops -d secrets.sops.yaml; (jq .)', 'deny'],
      ['bash -c "sops -d secrets.sops.yaml" | jq .', 'allow'],
      ['eval "sops -d secrets.sops.yaml" | jq .', 'allow'],
      ['bash -c "sops -d secrets.sops.yaml"', 'deny'],
    ]) {
      const claudeRes = spawnSync(process.execPath, [HOOK, '--harness=claude'], {
        env: { ...process.env, HOME: homeDir },
        input: JSON.stringify({ cwd: wt, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }),
        encoding: 'utf8',
      });
      assert.equal(claudeRes.status, 0);
      if (expected === 'allow') assert.equal(claudeRes.stdout.trim(), '', `claude expected allow for: ${command}`);
      else assert.equal(JSON.parse(claudeRes.stdout).hookSpecificOutput.permissionDecision, 'deny', `claude expected deny for: ${command}`);

      const agyRes = spawnSync(process.execPath, [HOOK, '--harness=antigravity'], {
        env: { ...process.env, HOME: homeDir },
        input: JSON.stringify({ workspacePaths: [wt], toolCall: { name: 'run_command', args: { CommandLine: command, Cwd: wt } } }),
        encoding: 'utf8',
      });
      assert.equal(agyRes.status, 0);
      assert.equal(JSON.parse(agyRes.stdout).decision, expected, `antigravity expected ${expected} for: ${command}`);
    }

    // Claude Code Grep allow on repo directory (silent stdout)
    const claudeGrepAllow = spawnSync(process.execPath, [HOOK, '--harness=claude'], {
      env: { ...process.env, HOME: homeDir },
      input: JSON.stringify({
        cwd: wt,
        hook_event_name: 'PreToolUse',
        tool_name: 'Grep',
        tool_input: { path: wt, glob: '*.mjs' },
      }),
      encoding: 'utf8',
    });
    assert.equal(claudeGrepAllow.status, 0);
    assert.equal(claudeGrepAllow.stdout.trim(), '');

    // CLI installRig wires guard-secret-exposure.mjs under Bash and Read|Grep (NOT Edit|Write)
    mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });
    installRig({ homeDir: fakeHome, harnesses: ['claude'] });
    assert.ok(existsSync(path.join(fakeHome, '.claude/hooks/guard-secret-exposure.mjs')));
    const settings = JSON.parse(readFileSync(path.join(fakeHome, '.claude/settings.json'), 'utf8'));
    const preTool = settings.hooks.PreToolUse;
    assert.deepEqual(preTool.map((g) => g.matcher), ['Bash', 'Edit|Write', 'Read|Grep']);
    assert.ok(preTool[0].hooks.some((h) => h.command.includes('guard-secret-exposure.mjs')));
    assert.ok(!preTool[1].hooks.some((h) => h.command.includes('guard-secret-exposure.mjs')));
    assert.ok(preTool[2].hooks.some((h) => h.command.includes('guard-secret-exposure.mjs')));

    // initRepo + checkRepoPendingUpdates + updateRepo vendor guard-secret-exposure.mjs
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: claudeRepo });
    spawnSync('git', ['-C', claudeRepo, 'config', 'user.email', 'test@example.com']);
    spawnSync('git', ['-C', claudeRepo, 'config', 'user.name', 'Test']);
    initRepo(claudeRepo, { selfContained: true, worktrees: true, harness: 'claude', homeDir: fakeHome });
    assert.ok(existsSync(path.join(claudeRepo, '.rig/hooks/guard-secret-exposure.mjs')));
    assert.ok(existsSync(path.join(claudeRepo, '.claude/hooks/guard-secret-exposure.mjs')));
    spawnSync('git', ['-C', claudeRepo, 'add', '-A']);
    spawnSync('git', ['-C', claudeRepo, 'commit', '-qm', 'chore: init']);

    rmSync(path.join(claudeRepo, '.rig/hooks/guard-secret-exposure.mjs'));
    spawnSync('git', ['-C', claudeRepo, 'add', '-A']);
    spawnSync('git', ['-C', claudeRepo, 'commit', '-qm', 'chore: remove hook']);
    const pending = checkRepoPendingUpdates(claudeRepo, { harness: 'claude', homeDir: fakeHome });
    assert.ok(pending.pendingFiles.some((f) => f.endsWith('.rig/hooks/guard-secret-exposure.mjs')));
    updateRepo(claudeRepo, { harness: 'claude', autoCommit: true, homeDir: fakeHome });
    assert.ok(existsSync(path.join(claudeRepo, '.rig/hooks/guard-secret-exposure.mjs')));
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(claudeRepo, { recursive: true, force: true });
  }
});
