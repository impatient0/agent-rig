import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  stripHeredocs,
  maskQuotes,
  tokenize,
  stripWrappers,
  parseCdSegment,
  parseNestedCommand,
  extractSubshells,
  splitCommandLists,
  splitSegments,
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
  assert.equal(maskQuotes(`echo "ssh host" 'cat .env'`), 'echo "" ""');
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
  assert.equal(parseCdSegment('cd -P .worktrees/feat-1'), '.worktrees/feat-1');
  assert.equal(parseCdSegment('sudo -u root cd .worktrees/feat-1'), '.worktrees/feat-1');
  assert.equal(parseCdSegment('cd -- -weird'), '-weird');
  assert.equal(parseCdSegment('echo hi'), null);

  assert.equal(parseNestedCommand('sudo bash -lc "sops -d a.yaml"'), 'sops -d a.yaml');
  assert.equal(parseNestedCommand('sudo -u root env -i bash -c "cat .env"'), 'cat .env');
  assert.equal(parseNestedCommand('command -p sh -c "git push"'), 'git push');
  assert.equal(parseNestedCommand('sh -c "git push"'), 'git push');
  assert.equal(parseNestedCommand('eval "cat .env"'), 'cat .env');
  assert.equal(parseNestedCommand('bash script.sh'), null);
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

test('splitCommandLists and splitSegments separate command lists from pipeline stages and respect grouping', () => {
  const cmd = [
    'cd .worktrees/a && sops -d secrets.sops.yaml | jq . > /dev/null; (cat .env |& grep -q KEY)',
    'echo "a && b | c" # comment with | and ;',
  ].join('\n');

  const lists = splitCommandLists(cmd);
  assert.equal(lists.length, 4);
  assert.deepEqual(lists[0].stages, ['cd .worktrees/a']);
  assert.deepEqual(lists[1].stages, ['sops -d secrets.sops.yaml', 'jq . > /dev/null']);
  assert.deepEqual(lists[2].stages, ['cat .env', 'grep -q KEY']);
  assert.deepEqual(tokenize(lists[3].stages[0]), ['echo', 'a && b | c']);
  assert.equal(splitSegments('a && b | c; d').length, 4);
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
