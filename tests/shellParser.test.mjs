import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  stripHeredocs,
  tokenize,
  stripWrappers,
  parseCdSegment,
  parseNestedCommand,
  extractSubshells,
  hasStdoutRedirect,
  resolveShellPath,
  traverseShellCommand,
} from '../hooks/lib/shell-parser.mjs';

test('stripHeredocs strips heredoc bodies while ignoring here-strings and quoted markers', () => {
  const withHeredoc = [
    "cat <<'EOF' > out.txt",
    'ssh prod-box',
    'cat .env',
    'EOF',
    'echo done',
  ].join('\n');
  assert.equal(stripHeredocs(withHeredoc), "cat <<'EOF' > out.txt\necho done");

  const withHereString = 'cat <<< "ssh prod-box"\necho ok';
  assert.equal(stripHeredocs(withHereString), withHereString);

  const quotedMarker = 'echo "literal <<EOF"\necho still-here';
  assert.equal(stripHeredocs(quotedMarker), quotedMarker);
});

test('tokenize handles quotes, escapes, adjacent quoted substrings, and command substitutions', () => {
  assert.deepEqual(
    tokenize(`FOO="bar baz" --rsh='ssh -p 2222' echo $(a | b) "escaped \\"quote\\""`),
    ['FOO=bar baz', '--rsh=ssh -p 2222', 'echo', '$(a | b)', 'escaped "quote"'],
  );
});

test('stripWrappers strips env assignments and wrapper binaries', () => {
  const res = stripWrappers(['FOO=1', 'sudo', 'env', 'BAR=2', 'nohup', '/usr/bin/cat', '.env']);
  assert.equal(res.bin, 'cat');
  assert.deepEqual(res.rest, ['.env']);
  assert.deepEqual(res.envAssignments, ['FOO=1', 'BAR=2']);
  assert.deepEqual(res.wrappers, ['sudo', 'env', 'nohup']);
});

test('stripWrappers skips wrapper flags, option arguments, end-of-options --, and preserves bare wrappers', () => {
  assert.deepEqual(
    stripWrappers(tokenize('sudo -u root -E -n cat .env')),
    { bin: 'cat', rest: ['.env'], envAssignments: [], wrappers: ['sudo'] },
  );
  assert.deepEqual(
    stripWrappers(tokenize('sudo -Eu root --user=admin -- /usr/bin/cat .env')),
    { bin: 'cat', rest: ['.env'], envAssignments: [], wrappers: ['sudo'] },
  );
  assert.deepEqual(
    stripWrappers(tokenize('env -i -u FOO -C /tmp --unset=BAR BAZ=1 cat .env')),
    { bin: 'cat', rest: ['.env'], envAssignments: ['BAZ=1'], wrappers: ['env'] },
  );
  assert.deepEqual(
    stripWrappers(tokenize('command -p cat .env')),
    { bin: 'cat', rest: ['.env'], envAssignments: [], wrappers: ['command'] },
  );
  assert.deepEqual(
    stripWrappers(tokenize('exec -c -l -a custom-cat cat .env')),
    { bin: 'cat', rest: ['.env'], envAssignments: [], wrappers: ['exec'] },
  );
  assert.deepEqual(
    stripWrappers(tokenize('time -p -o /tmp/t.log cat .env')),
    { bin: 'cat', rest: ['.env'], envAssignments: [], wrappers: ['time'] },
  );
  assert.deepEqual(
    stripWrappers(tokenize('FOO=1 sudo -u root env -i -u SECRET BAR=2 command -p nohup -- /usr/bin/cat .env')),
    { bin: 'cat', rest: ['.env'], envAssignments: ['FOO=1', 'BAR=2'], wrappers: ['sudo', 'env', 'command', 'nohup'] },
  );

  // Bare wrapper edge cases (especially `env` dumps) and `command -v` lookups
  assert.deepEqual(stripWrappers(['env']), { bin: null, rest: [], envAssignments: [], wrappers: ['env'] });
  assert.deepEqual(stripWrappers(['env', '-i']), { bin: null, rest: [], envAssignments: [], wrappers: ['env'] });
  assert.deepEqual(stripWrappers(['env', '-0']), { bin: null, rest: [], envAssignments: [], wrappers: ['env'] });
  assert.deepEqual(stripWrappers(['env', '-u', 'FOO']), { bin: null, rest: [], envAssignments: [], wrappers: ['env'] });
  assert.deepEqual(stripWrappers(['sudo', '-u', 'root', 'env', '-i']), { bin: null, rest: [], envAssignments: [], wrappers: ['sudo', 'env'] });
  assert.deepEqual(stripWrappers(['command', '-v', 'ssh']), { bin: 'command', rest: ['-v', 'ssh'], envAssignments: [], wrappers: [] });
  assert.deepEqual(stripWrappers(['command', '-pV', 'env']), { bin: 'command', rest: ['-pV', 'env'], envAssignments: [], wrappers: [] });
});

test('parseCdSegment and parseNestedCommand handle wrappers and shell -c variants', () => {
  assert.equal(parseCdSegment(tokenize('cd -P .worktrees/feat-1')), '.worktrees/feat-1');
  assert.equal(parseCdSegment(tokenize('sudo -u root cd .worktrees/feat-1')), '.worktrees/feat-1');
  assert.equal(parseCdSegment(tokenize('cd -- -weird')), '-weird');
  assert.equal(parseCdSegment(tokenize('echo hi')), null);

  assert.equal(parseNestedCommand(tokenize('sudo bash -lc "sops -d a.yaml"')), 'sops -d a.yaml');
  assert.equal(parseNestedCommand(tokenize('sudo -u root env -i bash -c "cat .env"')), 'cat .env');
  assert.equal(parseNestedCommand(tokenize('command -p sh -c "git push"')), 'git push');
  assert.equal(parseNestedCommand(tokenize('sh -c "git push"')), 'git push');
  assert.equal(parseNestedCommand(tokenize('eval "cat .env"')), 'cat .env');
  assert.equal(parseNestedCommand(tokenize('bash script.sh')), null);
});

test('extractSubshells extracts $(...) and backticks outside single quotes', () => {
  const cmd = `echo "$(cat .env)" '$(ignored)' \`ssh box\` $(nested $(inner))`;
  assert.deepEqual(extractSubshells(cmd), ['cat .env', 'ssh box', 'nested $(inner)']);
});

test('hasStdoutRedirect detects stdout redirections while ignoring stderr and quoted >', () => {
  assert.equal(hasStdoutRedirect('sops -d secrets.sops.yaml'), false);
  assert.equal(hasStdoutRedirect('sops -d secrets.sops.yaml 2>/dev/null'), false);
  assert.equal(hasStdoutRedirect('sops -d secrets.sops.yaml 2>&1'), false);
  assert.equal(hasStdoutRedirect('grep "a > b" src/app.js'), false);
  assert.equal(hasStdoutRedirect('sops -d secrets.sops.yaml >/dev/null 2>&1'), true);
  assert.equal(hasStdoutRedirect('sops -d secrets.sops.yaml &>/dev/null'), true);
  assert.equal(hasStdoutRedirect('sops -d secrets.sops.yaml >> out.yaml'), true);
  assert.equal(hasStdoutRedirect('sops -d secrets.sops.yaml 1>out.yaml'), true);
});

test('traverseShellCommand separates command lists from pipeline stages, respects grouping, quotes, and comments', () => {
  const cmd = [
    'cd .worktrees/a && sops -d secrets.sops.yaml | jq . > /dev/null; (cat .env |& grep -q KEY)',
    'echo "a && b | c" # comment with | and ;',
  ].join('\n');

  const stages = [];
  traverseShellCommand(cmd, '/repo', (stage) => {
    stages.push({ raw: stage.raw, tokens: stage.tokens, cwd: stage.cwd, isPiped: stage.isPiped });
    return true;
  });

  assert.deepEqual(stages, [
    { raw: 'sops -d secrets.sops.yaml', tokens: ['sops', '-d', 'secrets.sops.yaml'], cwd: path.resolve('/repo/.worktrees/a'), isPiped: true },
    { raw: 'jq . > /dev/null', tokens: ['jq', '.', '>', '/dev/null'], cwd: path.resolve('/repo/.worktrees/a'), isPiped: false },
    { raw: 'cat .env', tokens: ['cat', '.env'], cwd: path.resolve('/repo/.worktrees/a'), isPiped: true },
    { raw: 'grep -q KEY', tokens: ['grep', '-q', 'KEY'], cwd: path.resolve('/repo/.worktrees/a'), isPiped: false },
    { raw: 'echo "a && b | c"', tokens: ['echo', 'a && b | c'], cwd: path.resolve('/repo/.worktrees/a'), isPiped: false },
  ]);
});

test('resolveShellPath expands ~ and ~/ against homeDir and resolves relative paths against cwd', () => {
  const home = '/fake/home';
  const cwd = '/repo/base';
  assert.equal(resolveShellPath('~', cwd, home), path.resolve(home));
  assert.equal(resolveShellPath('~/projects/app', cwd, home), path.resolve(home, 'projects/app'));
  assert.equal(resolveShellPath('~/projects/../other', cwd, home), path.resolve(home, 'other'));
  assert.equal(resolveShellPath('sub/dir', cwd, home), path.resolve(cwd, 'sub/dir'));
  assert.equal(resolveShellPath('/abs/path', cwd, home), path.resolve('/abs/path'));
  assert.equal(resolveShellPath('  ', cwd, home), null);
  assert.equal(resolveShellPath(null, cwd, home), null);
});

test('traverseShellCommand scopes (...) subshell cd, expands ~/, tracks pipelines, and supports early stop', () => {
  const home = '/fake/home';
  const base = '/repo/base';
  const visited = [];
  const cmd = [
    '(cd ~/sub-a && (cd ../sub-b && step1) && step2) && step3',
    'step4 |& step5',
    'bash -c "cd /nested && step6" && step7',
    'echo $(cd /subst && step8) && step9',
    ') ; step10',
  ].join('; ');

  traverseShellCommand(
    cmd,
    base,
    (stage) => {
      visited.push({ bin: stage.bin, cwd: stage.cwd, isPiped: stage.isPiped });
      return true;
    },
    { homeDir: home },
  );

  assert.deepEqual(visited, [
    { bin: 'step1', cwd: path.resolve(home, 'sub-b'), isPiped: false },
    { bin: 'step2', cwd: path.resolve(home, 'sub-a'), isPiped: false },
    { bin: 'step3', cwd: base, isPiped: false },
    { bin: 'step4', cwd: base, isPiped: true },
    { bin: 'step5', cwd: base, isPiped: false },
    { bin: 'step6', cwd: path.resolve('/nested'), isPiped: false },
    { bin: 'step7', cwd: base, isPiped: false },
    { bin: 'step8', cwd: path.resolve('/subst'), isPiped: false },
    { bin: 'echo', cwd: base, isPiped: false },
    { bin: 'step9', cwd: base, isPiped: false },
    { bin: 'step10', cwd: base, isPiped: false },
  ]);

  const early = [];
  const completed = traverseShellCommand(
    'first && second && third',
    base,
    (stage) => {
      early.push(stage.bin);
      return stage.bin !== 'second';
    },
    { homeDir: home },
  );
  assert.equal(completed, false);
  assert.deepEqual(early, ['first', 'second']);

  // Balanced process substitutions `<(...)` / `>(...)` (including nested) must not pop subshell cwdStack
  const procSubVisited = [];
  traverseShellCommand(
    '(cd /rigged && diff <(cat a) <(diff <(cat b) <(cat c)) && tee >(cat d) && ssh user@host ls) && after',
    '/unrigged',
    (stage) => {
      procSubVisited.push({ bin: stage.bin, cwd: stage.cwd });
      return true;
    },
    { homeDir: home },
  );
  assert.deepEqual(procSubVisited, [
    { bin: 'diff', cwd: path.resolve('/rigged') },
    { bin: 'tee', cwd: path.resolve('/rigged') },
    { bin: 'ssh', cwd: path.resolve('/rigged') },
    { bin: 'after', cwd: path.resolve('/unrigged') },
  ]);
});

test('traverseShellCommand propagates isPiped for piped (...) subshells without marking unpiped or || subshells', () => {
  const collect = (cmd) => {
    const out = [];
    traverseShellCommand(cmd, '/repo', (stage) => {
      out.push({ bin: stage.bin, cwd: stage.cwd, isPiped: stage.isPiped });
      return true;
    });
    return out;
  };

  assert.deepEqual(collect('(cd a && sops -d secrets.sops.yaml) | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('(cd a && sops -d secrets.sops.yaml) |& jq . | wc -l'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'wc', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('((cd a && sops -d one.yaml) && sops -d two.yaml) | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: true },
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('((cd a && sops -d one.yaml) | jq .) && sops -d two.yaml'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('(cd a && cmd1) | (cd b && cmd2) | cmd3'), [
    { bin: 'cmd1', cwd: path.resolve('/repo/a'), isPiped: true },
    { bin: 'cmd2', cwd: path.resolve('/repo/b'), isPiped: true },
    { bin: 'cmd3', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect(') ; (cd a && sops -d secrets.sops.yaml) | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('(cd a && cmd1) | (cat)'), [
    { bin: 'cmd1', cwd: path.resolve('/repo/a'), isPiped: true },
    { bin: 'cat', cwd: path.resolve('/repo'), isPiped: false },
  ]);

  // Unpiped, ||, &&, and dangling pipe subshells stay isPiped: false
  assert.deepEqual(collect('(cd a && sops -d secrets.sops.yaml)'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: false },
  ]);
  assert.deepEqual(collect('(cd a && sops -d secrets.sops.yaml) || echo fail'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: false },
    { bin: 'echo', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('(cd a && sops -d secrets.sops.yaml) && echo ok'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: false },
    { bin: 'echo', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('(cd a && sops -d secrets.sops.yaml) |'), [
    { bin: 'sops', cwd: path.resolve('/repo/a'), isPiped: false },
  ]);
});

test('traverseShellCommand marks upstream stages piped into receiving (...) subshells without marking non-piped controls', () => {
  const collect = (cmd) => {
    const out = [];
    traverseShellCommand(cmd, '/repo', (stage) => {
      out.push({ bin: stage.bin, cwd: stage.cwd, isPiped: stage.isPiped });
      return true;
    });
    return out;
  };

  assert.deepEqual(collect('sops -d a.yaml | (jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml |& (cd /tmp && jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/tmp'), isPiped: false },
  ]);
  assert.deepEqual(collect('echo a | sops -d a.yaml | (cd /tmp && sops -d b.yaml) | jq .'), [
    { bin: 'echo', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'sops', cwd: path.resolve('/tmp'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('echo a && sops -d a.yaml | (jq .)'), [
    { bin: 'echo', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml | ((jq .))'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml | (cd /tmp && sops -d b.yaml)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'sops', cwd: path.resolve('/tmp'), isPiped: false },
  ]);

  // Negative controls: `;`, `&&`, `||`, clobber `>|`, empty `()`, dangling `| (`, and comment lines stay isPiped: false
  assert.deepEqual(collect('sops -d a.yaml; (jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml && (jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml || (jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml >| (jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml | ()'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml | ('), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sops -d a.yaml | # comment\n(jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('(sops -d a.yaml)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
});

test('traverseShellCommand propagates enclosing isPiped into nested shells without leaking into command substitutions', () => {
  const collect = (cmd) => {
    const out = [];
    traverseShellCommand(cmd, '/repo', (stage) => {
      out.push({ bin: stage.bin, cwd: stage.cwd, isPiped: stage.isPiped });
      return true;
    });
    return out;
  };

  assert.deepEqual(collect('bash -c "sops -d secrets.sops.yaml" | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('eval "sops -d secrets.sops.yaml" | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('sudo -u root sh -c "sops -d secrets.sops.yaml" |& jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c "sops -d a.yaml" | (jq .)'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c \'sh -c "sops -d a.yaml"\' | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c "cd sub && sops -d a.yaml && sops -d b.yaml; (sops -d c.yaml)" | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo/sub'), isPiped: true },
    { bin: 'sops', cwd: path.resolve('/repo/sub'), isPiped: true },
    { bin: 'sops', cwd: path.resolve('/repo/sub'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('(cd sub && bash -c "sops -d a.yaml") | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo/sub'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c \'sh -c "sops -d a.yaml" | jq .\''), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c "sops -d a.yaml | (jq .)"'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);

  // Negative controls: unpiped nested shells, lists, and command substitutions inside piped commands stay isPiped: false
  assert.deepEqual(collect('bash -c "sops -d secrets.sops.yaml"'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('eval "sops -d secrets.sops.yaml"'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c "sops -d a.yaml && sops -d b.yaml"'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c "sops -d a.yaml | jq .; sops -d b.yaml"'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c "sops -d a.yaml" || echo fail'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'echo', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('bash -c "sops -d a.yaml" |'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
  ]);
  assert.deepEqual(collect('echo "$(sops -d secrets.sops.yaml)" | jq .'), [
    { bin: 'sops', cwd: path.resolve('/repo'), isPiped: false },
    { bin: 'echo', cwd: path.resolve('/repo'), isPiped: true },
    { bin: 'jq', cwd: path.resolve('/repo'), isPiped: false },
  ]);
});

test('traverseShellCommand invokes onSkip for empty or over-deep nested shells and command substitutions', () => {
  const skippedFor = (cmd, maxDepth = 10) => {
    const reasons = [];
    traverseShellCommand(cmd, '/repo', () => true, { maxDepth, onSkip: (reason) => reasons.push(reason) });
    return reasons;
  };

  // Top-level empty command is not a skipped nested shell
  assert.deepEqual(skippedFor('   '), []);
  assert.deepEqual(skippedFor('bash -c "echo hi"', 1), []);

  assert.deepEqual(skippedFor('bash -c ""'), ['empty']);
  assert.deepEqual(skippedFor('sh -c "   "'), ['empty']);
  assert.deepEqual(skippedFor('eval ""'), ['empty']);
  assert.deepEqual(skippedFor('echo "$()"'), ['empty']);
  assert.deepEqual(skippedFor('bash -c "bash -c \\"echo hi\\""', 1), ['max-depth']);
  assert.deepEqual(skippedFor('echo "$(echo "$(echo hi)")"', 1), ['max-depth']);
});
