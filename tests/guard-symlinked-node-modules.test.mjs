import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCommand } from '../hooks/guard-symlinked-node-modules.mjs';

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
