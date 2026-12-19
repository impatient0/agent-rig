import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCommand } from '../hooks/guard-symlinked-node-modules.mjs';

const HOOK = path.resolve(import.meta.dirname, '../hooks/guard-symlinked-node-modules.mjs');

function makeWorktreeWithSymlink({ rigged = true } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'rig-nm-'));
  const realNm = path.join(base, 'node_modules');
  const wt = path.join(base, '.worktrees', 'slice-1');
  mkdirSync(realNm, { recursive: true });
  mkdirSync(wt, { recursive: true });
  if (rigged) {
    mkdirSync(path.join(base, '.rig/hooks'), { recursive: true });
    writeFileSync(path.join(base, '.rig/hooks/pre-commit'), '#!/bin/sh\nexit 0\n');
  }
  symlinkSync(realNm, path.join(wt, 'node_modules'));
  return { base, wt, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test('refuses npm, pnpm, yarn, and bun installs when cwd has a symlinked node_modules', () => {
  const { wt, cleanup } = makeWorktreeWithSymlink();
  try {
    assert.ok(checkCommand('npm ci', wt));
    assert.ok(checkCommand('npm install', wt));
    assert.ok(checkCommand('pnpm i', wt));
    assert.ok(checkCommand('yarn add zod', wt));
    assert.ok(checkCommand('bun install', wt));
    assert.equal(checkCommand('npm test', wt), null);
    assert.equal(checkCommand('npm install -g typescript', wt), null);
  } finally {
    cleanup();
  }
});

test('follows a leading cd <worktree> && segment when run_command starts at the repo root', () => {
  const { base, cleanup } = makeWorktreeWithSymlink();
  try {
    assert.ok(checkCommand('cd .worktrees/slice-1 && npm install', base));
    assert.ok(checkCommand('cd .worktrees/slice-1; pnpm add playwright', base));
    assert.equal(checkCommand('cd .worktrees/slice-1 && npm test', base), null);
    assert.equal(checkCommand('npm install', base), null);
  } finally {
    cleanup();
  }
});

test('refuses package manager mutating operations when node_modules is a symlink', () => {
  const { wt, cleanup } = makeWorktreeWithSymlink();
  try {
    assert.ok(checkCommand('npm rm lodash', wt));
    assert.ok(checkCommand('npm update', wt));
    assert.ok(checkCommand('pnpm remove lodash', wt));
    assert.ok(checkCommand('yarn remove lodash', wt));
    assert.ok(checkCommand('bun remove lodash', wt));
    assert.ok(checkCommand('npm uninstall lodash', wt));
    assert.ok(checkCommand('pnpm unlink foo', wt));
    assert.ok(checkCommand('yarn upgrade', wt));
    assert.ok(checkCommand('bun update', wt));
    assert.equal(checkCommand('npm rm -g lodash', wt), null);
  } finally {
    cleanup();
  }
});

test('handles grouping commands with parentheses around cd and package manager commands', () => {
  const { base, cleanup } = makeWorktreeWithSymlink();
  try {
    assert.ok(checkCommand('(cd .worktrees/slice-1 && npm i)', base));
    assert.ok(checkCommand('(cd .worktrees/slice-1 && npm install)', base));
    assert.ok(checkCommand('(cd .worktrees/slice-1 && npm rm lodash)', base));
    assert.ok(checkCommand('( cd .worktrees/slice-1 && pnpm remove lodash )', base));
    assert.equal(checkCommand('(cd .worktrees/slice-1 && npm test)', base), null);
  } finally {
    cleanup();
  }
});

test('allows package manager commands in unrigged repositories even with symlinked node_modules', () => {
  const { base, wt, cleanup } = makeWorktreeWithSymlink({ rigged: false });
  try {
    assert.equal(checkCommand('npm ci', wt), null);
    assert.equal(checkCommand('npm install', wt), null);
    assert.equal(checkCommand('cd .worktrees/slice-1 && npm install', base), null);
    assert.equal(checkCommand('pnpm add zod', wt), null);
  } finally {
    cleanup();
  }
});

test('catches package manager installs through flagged and chained wrappers', () => {
  const { base, wt, cleanup } = makeWorktreeWithSymlink({ rigged: true });
  try {
    assert.ok(checkCommand('sudo -u root npm install', wt));
    assert.ok(checkCommand('env -i NODE_ENV=prod pnpm add zod', wt));
    assert.ok(checkCommand('command -p yarn install', wt));
    assert.ok(checkCommand('sudo -u root bash -c "npm ci"', wt));
    assert.ok(checkCommand('sudo -u root cd .worktrees/slice-1 && env -u FOO npm install', base));
    assert.equal(checkCommand('sudo -u root npm test', wt), null);
  } finally {
    cleanup();
  }
});

test('scopes (...) subshell cd and expands ~/ in cd and package manager directory flags', () => {
  const { base, wt, cleanup } = makeWorktreeWithSymlink({ rigged: true });
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'rig-nm-home-'));
  try {
    const homeBase = path.join(fakeHome, 'repo');
    const homeNm = path.join(homeBase, 'node_modules');
    const homeWt = path.join(homeBase, '.worktrees', 'slice-1');
    mkdirSync(homeNm, { recursive: true });
    mkdirSync(homeWt, { recursive: true });
    mkdirSync(path.join(homeBase, '.rig/hooks'), { recursive: true });
    writeFileSync(path.join(homeBase, '.rig/hooks/pre-commit'), '#!/bin/sh\nexit 0\n');
    symlinkSync(homeNm, path.join(homeWt, 'node_modules'));

    const opts = { homeDir: fakeHome };
    // Subshell cd does not leak outside (...)
    assert.equal(checkCommand('(cd .worktrees/slice-1 && echo ok) && npm install', base, opts), null);
    assert.ok(checkCommand(`cd .worktrees/slice-1 && (cd "${base}" && echo ok) && npm install`, base, opts));
    assert.ok(checkCommand(`(cd .worktrees/slice-1 && (cd "${base}" && npm test) && npm install)`, base, opts));

    // Home expansion across cd and --prefix / --dir / --cwd / -C
    assert.ok(checkCommand('cd ~/repo/.worktrees/slice-1 && npm install', fakeHome, opts));
    assert.ok(checkCommand('npm --prefix ~/repo/.worktrees/slice-1 install', fakeHome, opts));
    assert.ok(checkCommand('pnpm --dir=~/repo/.worktrees/slice-1 add zod', fakeHome, opts));
    assert.ok(checkCommand('yarn --cwd ~/repo/.worktrees/slice-1 install', fakeHome, opts));
    assert.ok(checkCommand('npm -C ~/repo/.worktrees/slice-1 ci', fakeHome, opts));
    assert.equal(checkCommand('npm --prefix ~/repo install', wt, opts), null);
  } finally {
    cleanup();
    rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('end-to-end hook binary handles Antigravity and Claude Code stdin/stdout payloads', () => {
  const rigged = makeWorktreeWithSymlink({ rigged: true });
  const unrigged = makeWorktreeWithSymlink({ rigged: false });
  try {
    const agyDeny = spawnSync(process.execPath, [HOOK, '--harness=antigravity'], {
      input: JSON.stringify({
        workspacePaths: [rigged.base],
        toolCall: { name: 'run_command', args: { CommandLine: 'cd .worktrees/slice-1 && npm install' } },
      }),
      encoding: 'utf8',
    });
    assert.equal(agyDeny.status, 0);
    assert.equal(JSON.parse(agyDeny.stdout).decision, 'deny');

    const agyAllow = spawnSync(process.execPath, [HOOK, '--harness=antigravity'], {
      input: JSON.stringify({
        workspacePaths: [unrigged.wt],
        toolCall: { name: 'run_command', args: { CommandLine: 'npm install' } },
      }),
      encoding: 'utf8',
    });
    assert.equal(agyAllow.status, 0);
    assert.equal(JSON.parse(agyAllow.stdout).decision, 'allow');

    const claudeDeny = spawnSync(process.execPath, [HOOK, '--harness=claude'], {
      input: JSON.stringify({
        cwd: rigged.wt,
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'pnpm add zod' },
      }),
      encoding: 'utf8',
    });
    assert.equal(claudeDeny.status, 0);
    assert.equal(JSON.parse(claudeDeny.stdout).hookSpecificOutput.permissionDecision, 'deny');

    const claudeAllow = spawnSync(process.execPath, [HOOK, '--harness=claude'], {
      input: JSON.stringify({
        cwd: unrigged.wt,
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'npm install' },
      }),
      encoding: 'utf8',
    });
    assert.equal(claudeAllow.status, 0);
    assert.equal(claudeAllow.stdout.trim(), '');
  } finally {
    rigged.cleanup();
    unrigged.cleanup();
  }
});
