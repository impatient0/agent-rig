import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { RIG_ROOT, VENDORED_RIG_FILES } from '../bin/rig.mjs';
import { TARGET_SKILLS, RIG_ONLY_SKILLS } from '../scripts/build-agensi.mjs';
import { parseHookInput } from '../hooks/lib/hook-io.mjs';

const PROD_DIRS = ['bin', 'hooks', 'scripts'];

function walkFiles(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

function toPosixRel(absPath) {
  return path.relative(RIG_ROOT, absPath).split(path.sep).join('/');
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function parseExports(source) {
  const declarations = [];
  const reexports = [];
  for (const m of source.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_$]+)/gm)) {
    declarations.push(m[1]);
  }
  for (const m of source.matchAll(/^export\s*\{([^}]+)\}(?:\s*from\s*['"][^'"]+['"])?/gm)) {
    for (const part of m[1].split(',')) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const name = cleaned.split(/\s+as\s+/).pop().trim();
      if (name) reexports.push(name);
    }
  }
  for (const m of source.matchAll(/^export\s+\*\s+(?:as\s+([A-Za-z0-9_$]+)\s+)?from\s*['"][^'"]+['"]/gm)) {
    reexports.push(m[1] || '*');
  }
  return { declarations, reexports };
}

function parseImportedSymbolsByTarget(absFile, source) {
  const imported = new Map();
  const addTarget = (spec, block) => {
    if (!spec.startsWith('.')) return;
    const targetRel = toPosixRel(path.resolve(path.dirname(absFile), spec));
    if (!imported.has(targetRel)) imported.set(targetRel, new Set());
    const set = imported.get(targetRel);
    for (const rawItem of block.split(',')) {
      const cleaned = rawItem.replace(/\/\/.*$/gm, '').trim();
      if (!cleaned) continue;
      // Handle `orig as local` (static import) and `orig: local` (dynamic destructuring)
      const orig = cleaned.split(/\s+as\s+|:/)[0].trim();
      if (orig) set.add(orig);
    }
  };

  // Static named imports: `import { a, b as c } from './rel.mjs'`
  for (const m of source.matchAll(/import\s*\{([^{}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    addTarget(m[2], m[1]);
  }
  // Dynamic destructured imports: `const { a, b } = await import('./rel.mjs')`
  for (const m of source.matchAll(/(?:const|let|var)\s*\{([^{}]+)\}\s*=\s*await\s+import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    addTarget(m[2], m[1]);
  }
  return imported;
}

function parseRelativeImportSpecifiers(source) {
  const specs = [];
  for (const m of source.matchAll(/import\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g)) {
    specs.push(m[1]);
  }
  for (const m of source.matchAll(/import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    specs.push(m[1]);
  }
  return specs;
}

function hasStatSyncIsSymbolicLink(source) {
  const stripped = stripComments(source);
  if (/(?<![A-Za-z0-9_$.])statSync\s*\([^)]*\)\s*(?:\?\.)?\.isSymbolicLink\s*\(/.test(stripped)) {
    return true;
  }
  for (const m of stripped.matchAll(/\b(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:[A-Za-z0-9_$]+\.)?(?<![A-Za-z0-9_$])statSync\s*\(/g)) {
    const varName = m[1];
    const tail = stripped.slice(m.index + m[0].length);
    const useRe = new RegExp(`\\b${varName}\\s*(?:\\?\\.)?\\.isSymbolicLink\\s*\\(`);
    if (useRe.test(tail)) return true;
  }
  return false;
}

/**
 * Explicit allowlist of exported symbols across `bin/`, `hooks/`, and `scripts/` that are
 * not imported by another non-test production module (CLI/library entrypoints and unit-tested
 * internals). Every entry MUST still be referenced inside non-test production code (unless
 * listed in DECLARATIVE_MANIFEST_EXPORTS) and MUST correspond to a real export.
 */
export const ENTRYPOINT_ALLOWLIST = {
  'bin/rig.mjs': [
    'DEFAULT_SYSTEM_PATH',
    'DENY_POLICY_STUB',
    'INIT_WORKTREE_BRANCH',
    'INIT_WORKTREE_SLUG',
    'KNOWN_HARNESSES',
    'RETIRED_RIG_SKILLS',
    'ROLES',
    'VENDORED_RIG_FILES',
    'attachMainCheckout',
    'attachRepo',
    'buildHookCommand',
    'buildManagedAgentsBlock',
    'buildNodeFallbackShell',
    'buildRigWrapperScript',
    'checkRepoPendingUpdates',
    'copyFileSafe',
    'copyOrHydrateDir',
    'detectExistingHookManager',
    'detectHarnesses',
    'detectRepoHarness',
    'ejectRepo',
    'evaluateCondition',
    'evaluateConditionals',
    'fallbackVerifyStampPath',
    'getHookChainingGuidance',
    'getHydratedFileContent',
    'harnessConfigMirrorPath',
    'hydrateAntigravityHooksJson',
    'initRepo',
    'installRig',
    'isIgnoredFsEntry',
    'isSamePath',
    'isSelfContainedRepo',
    'linkSafe',
    'listProfiles',
    'listSkills',
    'loadCatalog',
    'loadRigConfig',
    'loadUserConfig',
    'mergeAntigravityPluginsJson',
    'mergeClaudeSettings',
    'migrateLegacyLocalConfig',
    'normalizeGitignore',
    'parseCliArgs',
    'parseCondition',
    'readRigState',
    'resolveNodeBinary',
    'resolveRoleModel',
    'resolveSubagentModel',
    'rewriteDocLinks',
    'runCheckDocs',
    'runPreCommitHook',
    'runReflowDocs',
    'setProfileRole',
    'statusRepo',
    'updateRepo',
    'updateRig',
    'useProfile',
    'validateRepoCleanForUpdate',
    'verifyStamp',
    'verifyStampPaths',
    'worktreeInfo',
    'writeHarnessConfigMirror',
    'writeHydratedFile',
    'writeRigConfig',
    'writeRigState',
  ],
  'hooks/guard-main-checkout-edits.mjs': [
    'checkEditTarget',
    'ensureRepoAttached',
    'isDocFile',
  ],
  'hooks/guard-remote-mutation.mjs': [
    'evaluateCommand',
  ],
  'hooks/guard-secret-exposure.mjs': [
    'evaluateCommand',
    'evaluateToolCall',
  ],
  'hooks/guard-symlinked-node-modules.mjs': [
    'checkCommand',
  ],
  'hooks/lib/hook-io.mjs': [
    'formatDecision',
    'parseHookInput',
    'resolveHarness',
  ],
  'hooks/lib/remote-allowlist.mjs': [
    'ALLOWED_REMOTES_FILENAME',
    'getAllowedRemotesPath',
    'readRepoAllowlist',
    'readSshConfigAllowlist',
  ],
  'hooks/lib/shell-parser.mjs': [
    'ASSIGN_RE',
    'WRAPPERS',
    'extractSubshells',
    'parseCdSegment',
    'parseNestedCommand',
    'stripHeredocs',
  ],
  'scripts/build-agensi.mjs': [
    'RIG_ONLY_SKILLS',
    'TARGET_SKILLS',
    'buildAgensiSkills',
    'buildSkillPackage',
    'createZipArchive',
    'createZipBuffer',
    'generateBuyerReadme',
    'rewriteDocContent',
    'stripAgentFrontmatter',
    'verifySkillPackage',
  ],
  'scripts/check-doc-links.mjs': [
    'MANAGED_DOCS_END',
    'MANAGED_DOCS_HEADER',
    'MANAGED_DOCS_START',
    'isCollectionDir',
    'isEphemeralDoc',
    'parseAdrStatus',
    'runCli',
  ],
  'scripts/reflow-docs.mjs': [
    'reflowBlock',
    'splitSentences',
  ],
};

// Manifest-only declarative exports that intentionally exist for partitioning/guardrail contracts
// rather than runtime call sites inside their declaring module.
const DECLARATIVE_MANIFEST_EXPORTS = new Set([
  'scripts/build-agensi.mjs::RIG_ONLY_SKILLS',
]);

test('every exported symbol across bin/, hooks/, and scripts/ has non-test production reachability or is explicitly allowlisted', () => {
  const prodFiles = PROD_DIRS.flatMap((d) => walkFiles(path.join(RIG_ROOT, d), (_p, name) => name.endsWith('.mjs')));
  const contents = new Map(prodFiles.map((f) => [toPosixRel(f), { abs: f, src: readFileSync(f, 'utf8') }]));

  // Build map: targetRel -> Set<symbol> imported by another production .mjs file
  const crossFileImports = new Map();
  for (const [, { abs, src }] of contents) {
    for (const [targetRel, symbols] of parseImportedSymbolsByTarget(abs, src)) {
      if (!crossFileImports.has(targetRel)) crossFileImports.set(targetRel, new Set());
      const dest = crossFileImports.get(targetRel);
      for (const s of symbols) dest.add(s);
    }
  }

  const reexportViolations = [];
  const deadExportViolations = [];
  const unallowlistedViolations = [];
  const staleAllowlistViolations = [];

  for (const [rel, { src }] of contents) {
    const { declarations, reexports } = parseExports(src);
    for (const sym of reexports) {
      reexportViolations.push(`${rel}::${sym}`);
    }

    const importedByOtherProd = crossFileImports.get(rel) ?? new Set();
    const allowSet = new Set(ENTRYPOINT_ALLOWLIST[rel] ?? []);
    const declSet = new Set(declarations);
    const stripped = stripComments(src);

    for (const sym of declarations) {
      const key = `${rel}::${sym}`;
      const wordRe = new RegExp(`\\b${sym}\\b`, 'g');
      const selfRefs = (stripped.match(wordRe) || []).length - 1;
      const isCrossImported = importedByOtherProd.has(sym);

      if (!isCrossImported && selfRefs <= 0 && !DECLARATIVE_MANIFEST_EXPORTS.has(key)) {
        deadExportViolations.push(key);
      }
      if (!isCrossImported && !allowSet.has(sym)) {
        unallowlistedViolations.push(key);
      }
    }

    for (const allowedSym of allowSet) {
      if (!declSet.has(allowedSym)) {
        staleAllowlistViolations.push(`${rel}::${allowedSym} (not exported)`);
      } else if (importedByOtherProd.has(allowedSym)) {
        staleAllowlistViolations.push(`${rel}::${allowedSym} (already imported by another production file)`);
      }
    }
  }

  for (const allowFile of Object.keys(ENTRYPOINT_ALLOWLIST)) {
    if (!contents.has(allowFile)) {
      staleAllowlistViolations.push(`${allowFile} (file does not exist)`);
    }
  }

  assert.deepEqual(reexportViolations, [], `Re-export shims are forbidden: ${reexportViolations.join(', ')}`);
  assert.deepEqual(deadExportViolations, [], `Dead exports with zero non-test production references: ${deadExportViolations.join(', ')}`);
  assert.deepEqual(
    unallowlistedViolations,
    [],
    `Exports with no cross-module production import must be un-exported or explicitly allowlisted: ${unallowlistedViolations.join(', ')}`,
  );
  assert.deepEqual(
    staleAllowlistViolations,
    [],
    `Stale ENTRYPOINT_ALLOWLIST entries must be pruned: ${staleAllowlistViolations.join(', ')}`,
  );
});

test('zero production files call .isSymbolicLink() on a statSync(...) result', () => {
  // Sanity check detector catches both direct chaining and variable assignment
  assert.equal(hasStatSyncIsSymbolicLink('if (statSync(p).isSymbolicLink()) {}'), true);
  assert.equal(hasStatSyncIsSymbolicLink('const st = statSync(p); if (st.isSymbolicLink()) {}'), true);
  assert.equal(hasStatSyncIsSymbolicLink('const st = lstatSync(p); if (st.isSymbolicLink()) {}'), false);

  const prodFiles = PROD_DIRS.flatMap((d) => walkFiles(path.join(RIG_ROOT, d), (_p, name) => name.endsWith('.mjs')));
  const violations = [];
  for (const f of prodFiles) {
    const src = readFileSync(f, 'utf8');
    if (hasStatSyncIsSymbolicLink(src)) {
      violations.push(toPosixRel(f));
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Use lstatSync (never statSync) before checking .isSymbolicLink() in: ${violations.join(', ')}`,
  );
});

test('every VENDORED_RIG_FILES destination exists, is referenced in production, and forms a closed ESM import graph', () => {
  const destSet = new Set();
  const duplicateDests = [];
  const missingSources = [];
  const brokenClosure = [];

  for (const entry of VENDORED_RIG_FILES) {
    assert.ok(entry.dest.startsWith('.rig/'), `VENDORED_RIG_FILES dest must start with .rig/: ${entry.dest}`);
    if (destSet.has(entry.dest)) duplicateDests.push(entry.dest);
    destSet.add(entry.dest);
    if (!existsSync(path.join(RIG_ROOT, entry.src))) {
      missingSources.push(entry.src);
    }
  }

  assert.deepEqual(duplicateDests, [], `Duplicate VENDORED_RIG_FILES dests: ${duplicateDests.join(', ')}`);
  assert.deepEqual(missingSources, [], `Missing VENDORED_RIG_FILES sources: ${missingSources.join(', ')}`);
  assert.equal(destSet.has('.rig/hooks/hook-io.mjs'), false, 'Duplicate .rig/hooks/hook-io.mjs must remain removed');

  // Verify ESM relative import closure across vendored .mjs files
  const vendoredImportTargets = new Set();
  for (const entry of VENDORED_RIG_FILES) {
    if (!entry.dest.endsWith('.mjs')) continue;
    const srcText = readFileSync(path.join(RIG_ROOT, entry.src), 'utf8');
    for (const spec of parseRelativeImportSpecifiers(srcText)) {
      const resolvedDest = path.posix.normalize(path.posix.join(path.posix.dirname(entry.dest), spec));
      vendoredImportTargets.add(resolvedDest);
      if (!destSet.has(resolvedDest)) {
        brokenClosure.push(`${entry.dest} imports ${spec} -> ${resolvedDest} (missing from VENDORED_RIG_FILES)`);
      }
    }
  }
  assert.deepEqual(brokenClosure, [], `Broken vendored ESM import closure: ${brokenClosure.join('; ')}`);

  // Collect production file contents outside VENDORED_RIG_FILES declaration
  const prodReferenceRoots = [
    ...PROD_DIRS.flatMap((d) => walkFiles(path.join(RIG_ROOT, d), () => true)),
    ...walkFiles(path.join(RIG_ROOT, '.rig/hooks'), () => true),
    ...walkFiles(path.join(RIG_ROOT, 'templates'), () => true),
    ...walkFiles(path.join(RIG_ROOT, 'rules'), () => true),
    ...walkFiles(path.join(RIG_ROOT, 'skills'), () => true),
    ...walkFiles(path.join(RIG_ROOT, 'agents'), () => true),
    path.join(RIG_ROOT, 'hooks.json'),
    path.join(RIG_ROOT, 'AGENTS.md'),
  ].filter((p) => existsSync(p));

  const corpus = prodReferenceRoots.map((f) => {
    const rel = toPosixRel(f);
    let txt = readFileSync(f, 'utf8');
    if (rel === 'bin/rig.mjs') {
      txt = txt.replace(/export const VENDORED_RIG_FILES = \[[\s\S]*?\];/, '');
    }
    return { rel, txt };
  });

  const unreferencedDests = [];
  for (const entry of VENDORED_RIG_FILES) {
    if (vendoredImportTargets.has(entry.dest)) continue;
    // Match either literal `.rig/a/b` or `path.join(..., '.rig', 'a', 'b')`
    const segs = entry.dest.split('/').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pathJoinRe = new RegExp(segs.join(`(?:\\/|['"]\\s*,\\s*['"])`));
    const isDirectRef = corpus.some(({ txt }) => txt.includes(entry.dest) || pathJoinRe.test(txt));
    // Globally hydrated skills/agents rewrite `../rules/<file>` and `../../rules/<file>` to `.rig/rules/<file>` (ADR 0004 Decision 4)
    const isRewrittenRuleRef =
      entry.dest.startsWith('.rig/rules/') &&
      corpus.some(({ rel, txt }) => (rel.startsWith('skills/') || rel.startsWith('agents/')) && txt.includes(`rules/${path.posix.basename(entry.dest)}`));
    if (!isDirectRef && !isRewrittenRuleRef) {
      unreferencedDests.push(entry.dest);
    }
  }
  assert.deepEqual(
    unreferencedDests,
    [],
    `Unreferenced VENDORED_RIG_FILES destinations: ${unreferencedDests.join(', ')}`,
  );
});

test('hook manifests and hook-io.mjs / guard tool-name special cases stay synchronized with hooks.json and hooks/claude-hooks.json', () => {
  const agyManifest = JSON.parse(readFileSync(path.join(RIG_ROOT, 'hooks.json'), 'utf8'));
  const claudeManifest = JSON.parse(readFileSync(path.join(RIG_ROOT, 'hooks/claude-hooks.json'), 'utf8'));

  const agyTools = new Set();
  const agyGuards = new Set();
  for (const section of Object.values(agyManifest)) {
    for (const ruleList of Object.values(section)) {
      for (const rule of ruleList) {
        if (typeof rule.matcher === 'string') {
          for (const t of rule.matcher.split('|')) if (t.trim()) agyTools.add(t.trim());
        }
        for (const h of rule.hooks ?? []) {
          const m = /guard-[A-Za-z0-9-]+\.mjs/.exec(h.command || '');
          if (m) agyGuards.add(m[0]);
        }
      }
    }
  }

  const claudeTools = new Set();
  const claudeGuards = new Set();
  for (const ruleList of Object.values(claudeManifest.hooks ?? {})) {
    for (const rule of ruleList) {
      if (typeof rule.matcher === 'string') {
        for (const t of rule.matcher.split('|')) if (t.trim()) claudeTools.add(t.trim());
      }
      for (const h of rule.hooks ?? []) {
        const m = /guard-[A-Za-z0-9-]+\.mjs/.exec(h.command || '');
        if (m) claudeGuards.add(m[0]);
      }
    }
  }

  const diskGuards = readdirSync(path.join(RIG_ROOT, 'hooks'))
    .filter((f) => f.startsWith('guard-') && f.endsWith('.mjs'))
    .sort();
  assert.deepEqual([...agyGuards].sort(), diskGuards, 'hooks.json must register every hooks/guard-*.mjs script');
  assert.deepEqual([...claudeGuards].sort(), diskGuards, 'hooks/claude-hooks.json must register every hooks/guard-*.mjs script');

  const registeredTools = new Set([...agyTools, ...claudeTools]);
  const hookFilesToInspect = [
    path.join(RIG_ROOT, 'hooks/lib/hook-io.mjs'),
    ...diskGuards.map((g) => path.join(RIG_ROOT, 'hooks', g)),
  ];

  const unregisteredSpecialCases = [];
  for (const filePath of hookFilesToInspect) {
    const stripped = stripComments(readFileSync(filePath, 'utf8'));
    const rel = toPosixRel(filePath);
    // Detect `*_TOOLS = new Set(['...'])`
    for (const m of stripped.matchAll(/[A-Z0-9_]*TOOLS\s*=\s*new\s+Set\s*\(\s*\[([^\]]*)\]\s*\)/g)) {
      for (const sm of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
        if (!registeredTools.has(sm[1])) {
          unregisteredSpecialCases.push(`${rel}: ${sm[1]}`);
        }
      }
    }
    // Detect explicit `toolName === '...'` / `toolName !== '...'` (excluding `typeof ...toolName === 'string'`)
    for (const m of stripped.matchAll(/(typeof\s+(?:[A-Za-z0-9_$]+\??\.)*)?\btoolName\s*[!=]==?\s*['"]([^'"]+)['"]/g)) {
      if (m[1]) continue;
      if (!registeredTools.has(m[2])) {
        unregisteredSpecialCases.push(`${rel}: ${m[2]}`);
      }
    }
  }
  assert.deepEqual(
    unregisteredSpecialCases,
    [],
    `Unregistered tool names special-cased in hook code: ${unregisteredSpecialCases.join(', ')}`,
  );

  // Verify hook-io.mjs preserves toolName for every registered Antigravity and Claude tool matcher
  for (const tool of agyTools) {
    const parsed = parseHookInput(
      JSON.stringify({ workspacePaths: ['/tmp'], toolCall: { name: tool, args: {} } }),
      { argv: ['--harness=antigravity'] },
    );
    assert.equal(parsed.schema, 'antigravity');
    assert.equal(parsed.toolName, tool);
  }
  for (const tool of claudeTools) {
    const parsed = parseHookInput(
      JSON.stringify({ cwd: '/tmp', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: {} }),
      { argv: ['--harness=claude'] },
    );
    assert.equal(parsed.schema, 'claude');
    assert.equal(parsed.toolName, tool);
  }
});

test('every hooks/guard-*.mjs script has stdin-to-stdout subprocess test coverage for both Antigravity and Claude Code schemas', () => {
  const diskGuards = readdirSync(path.join(RIG_ROOT, 'hooks'))
    .filter((f) => f.startsWith('guard-') && f.endsWith('.mjs'))
    .sort();
  assert.ok(diskGuards.length > 0, 'Expected at least one hooks/guard-*.mjs script');

  for (const guardFile of diskGuards) {
    const testName = guardFile.replace(/\.mjs$/, '.test.mjs');
    const testPath = path.join(RIG_ROOT, 'tests', testName);
    assert.ok(existsSync(testPath), `Missing test file tests/${testName} for hooks/${guardFile}`);

    const src = readFileSync(testPath, 'utf8');
    assert.ok(src.includes(`hooks/${guardFile}`), `tests/${testName} must reference hooks/${guardFile}`);
    assert.match(src, /spawnSync\s*\(/, `tests/${testName} must execute hooks/${guardFile} in a subprocess`);
    assert.match(src, /--harness=antigravity/, `tests/${testName} must test Antigravity subprocess schema`);
    assert.match(src, /toolCall/, `tests/${testName} must send an Antigravity toolCall payload`);
    assert.match(src, /--harness=claude/, `tests/${testName} must test Claude Code subprocess schema`);
    assert.match(src, /tool_input/, `tests/${testName} must send a Claude Code tool_input payload`);
  }
});

test('TARGET_SKILLS and RIG_ONLY_SKILLS in scripts/build-agensi.mjs form a 100% disjoint partition of skills/', () => {
  const skillsOnDisk = readdirSync(path.join(RIG_ROOT, 'skills'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();

  const targetSet = new Set(TARGET_SKILLS);
  const rigOnlySet = new Set(RIG_ONLY_SKILLS);

  assert.equal(targetSet.size, TARGET_SKILLS.length, 'TARGET_SKILLS must not contain duplicates');
  assert.equal(rigOnlySet.size, RIG_ONLY_SKILLS.length, 'RIG_ONLY_SKILLS must not contain duplicates');

  const overlap = TARGET_SKILLS.filter((s) => rigOnlySet.has(s));
  assert.deepEqual(overlap, [], `TARGET_SKILLS and RIG_ONLY_SKILLS must be disjoint; overlap: ${overlap.join(', ')}`);

  const union = [...new Set([...TARGET_SKILLS, ...RIG_ONLY_SKILLS])].sort();
  assert.deepEqual(
    union,
    skillsOnDisk,
    `TARGET_SKILLS U RIG_ONLY_SKILLS must partition 100% of skills/ directories`,
  );
});
