import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHookInput, formatDecision, resolveHarness } from '../hooks/lib/hook-io.mjs';

test('parses Antigravity PreToolUse payload and formats { decision, reason } output', () => {
  const input = JSON.stringify({
    conversationId: 'conv-1',
    workspacePaths: ['/tmp/project'],
    toolCall: {
      name: 'run_command',
      args: { CommandLine: 'ssh prod-box uptime' },
    },
  });
  const parsed = parseHookInput(input, { argv: ['--harness=antigravity'] });
  assert.equal(parsed.harness, 'antigravity');
  assert.equal(parsed.schema, 'antigravity');
  assert.equal(parsed.toolName, 'run_command');
  assert.equal(parsed.command, 'ssh prod-box uptime');
  assert.equal(parsed.cwd, '/tmp/project');

  assert.deepEqual(JSON.parse(formatDecision(parsed.schema, 'allow')), { decision: 'allow' });
  assert.deepEqual(JSON.parse(formatDecision(parsed.schema, 'ask', 'confirm ssh')), {
    decision: 'ask',
    reason: 'confirm ssh',
  });
});

test('parses Claude Code PreToolUse payload and formats hookSpecificOutput envelope', () => {
  const input = JSON.stringify({
    hook_event_name: 'PreToolUse',
    tool_name: 'Edit',
    tool_input: { file_path: '/tmp/project/src/index.js' },
    cwd: '/tmp/project',
  });
  const parsed = parseHookInput(input, { argv: ['--harness=claude'] });
  assert.equal(parsed.harness, 'claude');
  assert.equal(parsed.schema, 'claude');
  assert.equal(parsed.filePath, '/tmp/project/src/index.js');
  assert.equal(parsed.cwd, '/tmp/project');

  assert.equal(formatDecision(parsed.schema, 'allow'), null);
  assert.deepEqual(
    JSON.parse(formatDecision(parsed.schema, 'allow', 'allowlisted remote host', { explicitAllow: true })),
    {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'allowlisted remote host',
      },
    },
  );
  assert.deepEqual(JSON.parse(formatDecision(parsed.schema, 'deny', 'worktree required')), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'worktree required',
    },
  });
});

test('schema and environment variables never promote harness identity without --harness', () => {
  const prevProjectDir = process.env.CLAUDE_PROJECT_DIR;
  const prevPluginRoot = process.env.CLAUDE_PLUGIN_ROOT;
  process.env.CLAUDE_PROJECT_DIR = '/tmp/project';
  process.env.CLAUDE_PLUGIN_ROOT = '/tmp/plugin';
  try {
    const claudeInput = JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: '/tmp/project/src/index.js' },
    });
    const claudeParsed = parseHookInput(claudeInput, { argv: [] });
    assert.equal(claudeParsed.schema, 'claude');
    assert.equal(claudeParsed.harness, 'generic');

    const agyInput = JSON.stringify({
      workspacePaths: ['/tmp/project'],
      toolCall: { name: 'edit_file', args: { Path: '/tmp/project/src/index.js' } },
    });
    const agyParsed = parseHookInput(agyInput, { argv: [] });
    assert.equal(agyParsed.schema, 'antigravity');
    assert.equal(agyParsed.harness, 'generic');
    assert.equal(resolveHarness([]), 'generic');
  } finally {
    if (prevProjectDir === undefined) delete process.env.CLAUDE_PROJECT_DIR;
    else process.env.CLAUDE_PROJECT_DIR = prevProjectDir;
    if (prevPluginRoot === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = prevPluginRoot;
  }
});

test('normalizes Antigravity and Claude Code read and search tool arguments', () => {
  const agyView = parseHookInput(
    JSON.stringify({
      workspacePaths: ['/tmp/project'],
      toolCall: { name: 'view_file', args: { AbsolutePath: '/tmp/project/.env' } },
    }),
    { argv: ['--harness=antigravity'] },
  );
  assert.equal(agyView.toolName, 'view_file');
  assert.equal(agyView.filePath, '/tmp/project/.env');
  assert.deepEqual(agyView.searchGlobs, []);

  const agyGrep = parseHookInput(
    JSON.stringify({
      workspacePaths: ['/tmp/project'],
      toolCall: {
        name: 'grep_search',
        args: { SearchPath: '/tmp/project', Includes: ['*.env', '*.key'], Query: 'SECRET' },
      },
    }),
    { argv: ['--harness=antigravity'] },
  );
  assert.equal(agyGrep.searchPath, '/tmp/project');
  assert.equal(agyGrep.filePath, '/tmp/project');
  assert.deepEqual(agyGrep.searchGlobs, ['*.env', '*.key']);

  const claudeGrep = parseHookInput(
    JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Grep',
      tool_input: { path: '/tmp/project', glob: '*.tfstate', pattern: 'password' },
      cwd: '/tmp/project',
    }),
    { argv: ['--harness=claude'] },
  );
  assert.equal(claudeGrep.searchPath, '/tmp/project');
  assert.deepEqual(claudeGrep.searchGlobs, ['*.tfstate']);

  const unregisteredGlob = parseHookInput(
    JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Glob',
      tool_input: { path: '/tmp/project', pattern: '**/.env*' },
      cwd: '/tmp/project',
    }),
    { argv: ['--harness=claude'] },
  );
  assert.equal(unregisteredGlob.searchPath, '/tmp/project');
  assert.deepEqual(unregisteredGlob.searchGlobs, []);

  const unregisteredFind = parseHookInput(
    JSON.stringify({
      workspacePaths: ['/tmp/project'],
      toolCall: { name: 'find_by_name', args: { SearchDirectory: '/tmp/project', Pattern: '*.key' } },
    }),
    { argv: ['--harness=antigravity'] },
  );
  assert.equal(unregisteredFind.searchPath, '/tmp/project');
  assert.deepEqual(unregisteredFind.searchGlobs, []);
});
