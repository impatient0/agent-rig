import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

const CORE_SKILLS = [
  'ground',
  'handoff',
  'dispatch',
  'doc-audit',
  'code-audit',
  'wrap-up',
  'rig-onboard',
  'rig-update',
  'merge-to-main',
  'secure-credential-handoff',
];

test('all core SKILL.md files have valid frontmatter with name and trigger-rich descriptions', () => {
  for (const skill of CORE_SKILLS) {
    const skillPath = path.join(REPO_ROOT, 'skills', skill, 'SKILL.md');
    assert.ok(existsSync(skillPath), `SKILL.md missing for ${skill}`);
    const content = readFileSync(skillPath, 'utf8');

    // Frontmatter presence
    assert.ok(content.startsWith('---\n'), `${skill} missing opening frontmatter delimiter`);
    const endFm = content.indexOf('\n---\n', 4);
    assert.ok(endFm !== -1, `${skill} missing closing frontmatter delimiter`);
    const frontmatter = content.slice(4, endFm);

    // Name match
    assert.match(frontmatter, new RegExp(`^name:\\s*${skill}\\s*$`, 'm'), `${skill} frontmatter name mismatch`);

    // Trigger-rich description
    assert.match(frontmatter, /description:\s*(?:>-|>|\|)?\s*\n\s+/, `${skill} missing frontmatter description`);
    // Each skill must mention its slash command trigger
    assert.match(frontmatter, new RegExp(`/${skill}`), `${skill} description missing /${skill} trigger`);
  }
});

test('all core SKILL.md files define an explicit ## Output Format section with fenced templates', () => {
  for (const skill of CORE_SKILLS) {
    const skillPath = path.join(REPO_ROOT, 'skills', skill, 'SKILL.md');
    const content = readFileSync(skillPath, 'utf8');

    // Section header
    assert.match(content, /^## Output Format$/m, `${skill} missing ## Output Format section`);

    // Fenced markdown output template
    const outputFormatSection = content.slice(content.indexOf('## Output Format'));
    assert.match(
      outputFormatSection,
      /```markdown\n[\s\S]+?\n```/,
      `${skill} missing fenced markdown output template in ## Output Format`,
    );
  }
});

test('agents/verifier.md defines ## Required Output Format as canonical reference', () => {
  const verifierPath = path.join(REPO_ROOT, 'agents/verifier.md');
  assert.ok(existsSync(verifierPath));
  const content = readFileSync(verifierPath, 'utf8');
  assert.match(content, /^## Required Output Format$/m);
  assert.match(content, /```markdown\n## Verification Report[\s\S]+?\n```/);
});

test('verification hygiene rules enforce zero-delta fast-path, delta scoping, and scratch-log isolation', () => {
  const mergeSkill = readFileSync(path.join(REPO_ROOT, 'skills/merge-to-main/SKILL.md'), 'utf8');
  assert.match(mergeSkill, /merge-base --is-ancestor/);
  assert.match(mergeSkill, /diff --quiet/);
  assert.match(mergeSkill, /scratch log/i);

  const verifier = readFileSync(path.join(REPO_ROOT, 'agents/verifier.md'), 'utf8');
  assert.match(verifier, /<verify-base>/);
  assert.match(verifier, /path-scoped verification gates/i);

  const agentsRules = readFileSync(path.join(REPO_ROOT, 'rules/AGENTS.md'), 'utf8');
  assert.match(agentsRules, /### Verification Hygiene & Delta Scoping/);
  assert.match(agentsRules, /byte-for-byte identical/);
  assert.match(agentsRules, /scratch log/i);
  assert.match(agentsRules, /does \*\*not\*\* apply to isolated `worker` or `verifier` subagents/);
  assert.match(agentsRules, /proactively define and maintain path-scoped verification gates/i);

  const wrapUp = readFileSync(path.join(REPO_ROOT, 'skills/wrap-up/SKILL.md'), 'utf8');
  assert.match(wrapUp, /Skip re-running the project's code test suite/i);
  assert.match(wrapUp, /path-scoped verification gates/i);
});

test('handoff skill enforces clean-main persistence flush, scoped/parallel safety, and pointer-first templates', () => {
  const handoff = readFileSync(path.join(REPO_ROOT, 'skills/handoff/SKILL.md'), 'utf8');
  assert.match(handoff, /In-flight code worktree handoffs are out of scope/i);
  assert.match(handoff, /Concurrent-Session Boundary/);
  assert.match(handoff, /Ensure durable decisions are flushed on `main`/i);
  assert.match(handoff, /Pre-Authorized Gates/);
  assert.match(handoff, /Explicitly Ruled Out \/ Do Not/);
  assert.match(handoff, /Cross-Repo Target Rule/);
  assert.match(handoff, /### Handoff Audit/);
});

test('code-audit skill enforces rule-backed findings, bidirectional verification, guardrails, and stamp invariant', () => {
  const codeAudit = readFileSync(path.join(REPO_ROOT, 'skills/code-audit/SKILL.md'), 'utf8');
  assert.match(codeAudit, /No rule, no finding/i);
  assert.match(codeAudit, /Candidate Rules/);
  assert.match(codeAudit, /Leave a guardrail behind/i);
  assert.match(codeAudit, /Spot-check at least \*\*2–3 subagent dismissals/i);
  assert.match(codeAudit, /\{\{SUBAGENT_MODEL_VERIFIER\}\}/);
  assert.match(codeAudit, /live:/i);
  assert.match(codeAudit, /latent:/i);
  assert.match(codeAudit, /dead in production:/i);
  assert.match(codeAudit, /last-code-audit/);
  assert.match(codeAudit, /Stamp Invariant/);

  const wrapUp = readFileSync(path.join(REPO_ROOT, 'skills/wrap-up/SKILL.md'), 'utf8');
  assert.match(wrapUp, /last-code-audit/);
  assert.match(wrapUp, /Code Audit Status:/);
  assert.match(wrapUp, /NOT YET DUE/);
  assert.match(wrapUp, /run `\/doc-audit` first/i);

  const backlogTemplate = readFileSync(path.join(REPO_ROOT, 'templates/docs/backlog.md'), 'utf8');
  assert.match(backlogTemplate, /<!-- last-code-audit: YYYY-MM-DD commit=0000000 -->/);
});

test('audit, handoff, dispatch, wrap-up, merge, doc-audit, worker, and verifier enforce green-light cadence, cooldowns, and backlog hygiene', () => {
  const codeAudit = readFileSync(path.join(REPO_ROOT, 'skills/code-audit/SKILL.md'), 'utf8');
  assert.match(codeAudit, /Deferred Valid Debt/);
  assert.match(codeAudit, /Low-Value \/ Strictly Permitted Noise/);
  assert.match(codeAudit, /Extra cleanup slices if promoted:/);
  assert.match(codeAudit, /### Open Decisions & Gate Clearances/);
  assert.match(codeAudit, /### Proposed Execution Plan/);
  assert.match(codeAudit, /\.rig\/deny/);

  const handoff = readFileSync(path.join(REPO_ROOT, 'skills/handoff/SKILL.md'), 'utf8');
  assert.match(handoff, /Green-Light Auto-Advance/);
  assert.match(handoff, /Wave-by-Wave Manual/);
  assert.match(handoff, /Live-Ops \/ Smoke Gate/);
  assert.match(handoff, /Pre-Authorization Provenance & ADR-Check Rule/);
  assert.match(handoff, /release condition/i);

  const dispatch = readFileSync(path.join(REPO_ROOT, 'skills/dispatch/SKILL.md'), 'utf8');
  assert.match(dispatch, /Green-Light Auto-Advance/);
  assert.match(dispatch, /Hard Pause Trigger/);
  assert.match(dispatch, /Mid-Run Context Circuit Breaker/);
  assert.match(dispatch, /rig context/);
  assert.match(dispatch, /250k/);
  assert.match(dispatch, /transcript\.jsonl/);
  assert.match(dispatch, /do \*\*not\*\* trip the circuit breaker on slice count or routine Verifier `FAIL` remediation relays/);
  assert.match(dispatch, /main-session detours/);
  assert.match(dispatch, /Zero-Silent-Drop Reconciliation/);

  const ground = readFileSync(path.join(REPO_ROOT, 'skills/ground/SKILL.md'), 'utf8');
  assert.match(ground, /rig context/);

  const wrapUp = readFileSync(path.join(REPO_ROOT, 'skills/wrap-up/SKILL.md'), 'utf8');
  assert.match(wrapUp, /COOLING DOWN/);
  assert.match(wrapUp, /Coalesce per subsystem/i);
  assert.match(wrapUp, /Follow-Ups Dismissed:/);
  assert.match(wrapUp, />= 12` merged branches AND `>= 7` days/);

  const mergeSkill = readFileSync(path.join(REPO_ROOT, 'skills/merge-to-main/SKILL.md'), 'utf8');
  assert.match(mergeSkill, /bounded backoff waits/i);
  assert.match(mergeSkill, /RIG:IF harness=antigravity/);
  assert.match(mergeSkill, /BypassSandbox: true/);

  const docAudit = readFileSync(path.join(REPO_ROOT, 'skills/doc-audit/SKILL.md'), 'utf8');
  assert.match(docAudit, /Hard escalation on ADR-vs-code contradictions/i);
  assert.match(docAudit, /Consolidate & garbage-collect micro-items/i);
  assert.match(docAudit, /\{\{SUBAGENT_MODEL_UTILITY\}\}/);

  const worker = readFileSync(path.join(REPO_ROOT, 'agents/worker.md'), 'utf8');
  assert.match(worker, /Do \*\*not\*\* report cosmetic nits/i);
  assert.match(worker, /BypassSandbox: true/);

  const verifier = readFileSync(path.join(REPO_ROOT, 'agents/verifier.md'), 'utf8');
  assert.match(verifier, /silently skipped or punted into `Discovered Follow-Ups/i);
  assert.match(verifier, /public tool, API, or CLI parameter defaults/i);
  assert.match(verifier, /does \*\*not\*\* define path-scoped verification gates/i);
});
