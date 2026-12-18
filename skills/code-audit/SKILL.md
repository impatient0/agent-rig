---
name: code-audit
description: >-
  Use in an agent-rig repository when the user invokes /code-audit, asks to
  "audit the code", "audit for shims", "check code hygiene", or when wrap-up
  reports that a code audit is due. Runs a cold, read-only audit of cross-slice
  and legacy code against written rules (rig rules, AGENTS.md, ADRs), proposes
  mechanical guardrails and dispatchable cleanup slices, and after user approval
  records them in docs/backlog.md and updates the last-code-audit stamp.
---

# Cross-Slice Code Audit (`code-audit`)

Run this procedure only in a fresh, cold `architect`-tier session—never in the session that implemented the code under audit.
<!-- RIG:IF distribution=rig -->
Apply this skill only inside a rigged repository (`rig status` reports `"mode": "attached"` or `"mode": "self-contained"`);
if the active workspace is unrigged, do not run `code-audit` unless the user explicitly asks to onboard the repository first.
<!-- RIG:ENDIF -->
Code is strictly read-only throughout the audit:
never modify source files, tests, build files, or runtime configuration, and never start executing cleanup slices inside the audit session.
The only permitted writes are [`docs/backlog.md`](../../docs/backlog.md) (approved slices, optional remainder pointer, and stamp) and approved crisp guardrails added to `# Project Context` in `AGENTS.md`, committed doc-only on `main` after explicit user approval.

---

## Step 1 — Load the Standard & Choose a Scope Mode

1. **Verify clean trunk state:**
   Run `git status --short` on `main` (or `master`) and confirm no uncommitted code edits pollute the audit baseline.
2. **Load the governing rule set:**
   Read the universal rules block in `AGENTS.md` ([`rules/AGENTS.md`](../../rules/AGENTS.md)), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md), `# Project Context` in `AGENTS.md` (project invariants, governed boundaries, and declared code-audit detectors), and the ADRs under `docs/adr/` governing the target area.
3. **Read `<!-- last-code-audit: YYYY-MM-DD commit=<short-sha> -->` in [`docs/backlog.md`](../../docs/backlog.md) and choose a mode:**
   - **Baseline (full-ruleset):**
     First audit in a repository (stamp missing or placeholder `0000000`) covering the full codebase against the full active rule set.
   - **Baseline (single-rule):**
     Whole-repository sweep restricted to one newly adopted or tightened rule (for example, a newly added invariant in `AGENTS.md` or an unguarded sibling shape such as method-level test-only overloads).
   - **Incremental (default):**
     Files changed in `<stamp-sha>..HEAD`, plus files hosting callers of symbols whose signatures changed in that range (including sibling workspace packages in monorepo repositories).
   - **Targeted:**
     A concrete subsystem or path explicitly named by the user.
4. State the selected mode, exact commit range or target scope, and active rule set to the user before proceeding.

---

## Step 2 — Mechanical Inventory (`utility` Tier Allowed)

1. Run every stack-specific detector declared under `# Project Context` in `AGENTS.md`, and inspect the allowlists of existing ratchet or guardrail tests as the seed inventory.
2. When no project-specific detectors are declared (or to supplement them), run lightweight language-agnostic scans (optionally delegating raw detector execution and inventory gathering to a read-only `utility` subagent in `{{SUBAGENT_MODEL_UTILITY}}`):
   - test-justification comments in production code (`"for tests"`, `"unit test"`, `"standalone"`, `"test-only"`);
   - production symbols whose only references live under test directories;
   - `null` or absence guards on injected collaborators without inline conditional-wiring citations;
   - multiple constructors or overloads on the same type or method;
   - near-duplicate type names across sibling packages or modules.
3. Prioritize inventory targets by git churn and file size within scope;
   never shotgun-read the entire repository.

---

## Step 3 — Targeted Reading & Class Sweep (`verifier` Tier)

1. Fan out prioritized targets to read-only classification subagents using the **`verifier` tier** (`{{SUBAGENT_MODEL_VERIFIER}}`, never `utility` / lightweight flash-lite tiers for judgment calls) with an explicit rubric stating:
   - the in-scope defect classes (in-repo compatibility shims, test-shaped production code, divergent fallbacks, logic in delegating/convenience constructors, test-path dishonesty, cross-slice duplication, and ADR invariant drift);
   - the legitimate exceptions (production-used defaults, inline-cited conditional production wiring, governed external boundaries, and runtime-framework reflection boundaries);
   - the required evidence for every finding **and** every dismissal (`<file>:<line>` plus concrete caller or production-wiring proof).
2. **Sweep the full defect class (counter the displacement effect):**
   For every active finding class, explicitly check its neighbouring unguarded shapes even where no detector fired—for example, for *"production surface only tests use"*, sweep constructors, then method overloads, then interface default methods, then optional parameters and defaulted fields.
3. Inspect for cross-slice blind spots invisible to single-diff checks:
   duplicate exception/DTO types created by separate slices, the same domain value derived differently across two read paths, and fallback branches that contradict ADR single-source-of-truth invariants.

---

## Step 4 — Verify Both Directions, Cite Rules & Label Impact

1. **Verify findings and dismissals personally:**
   Re-verify every finding that will become a proposed slice directly in live code before presenting it.
   Spot-check at least **2–3 subagent dismissals per defect class** (prioritizing high-churn or high-fan-out files);
   if any dismissal proves false, re-audit all dismissals from that subagent batch.
2. **No rule, no finding:**
   Every finding must cite the exact written rule it violates ([`rules/AGENTS.md`](../../rules/AGENTS.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md), `# Project Context` in `AGENTS.md`, or a specific ADR section).
   Never emit generic style opinions as findings;
   place recurring patterns that lack a governing rule into **Candidate Rules** for the human to accept, reject, or ignore.
3. **Label every behavioural finding with a traced production consumer:**
   - **live:**
     reachable in production configuration with an observable effect (hotfix candidate → `Do next`);
   - **latent:**
     reachable in production, but no current consumer reads the affected value (cleanup slice noting the exact trigger that would make it live);
   - **dead in production:**
     reachable only in test or impossible configurations (cleanup slice noting the misleading test coverage risk).

---

## Step 5 — Guardrails & Dispatchable Slices

1. **Leave a guardrail behind:**
   For the dominant finding class of the run, propose a concrete mechanical check (ratchet test, source scan, lint rule, or type/architecture test) as an ordinary backlog slice, or explicitly explain why it cannot be mechanized.
   If a finding class recurs across two audits without a guardrail proposal, call that out explicitly in the report as a process gap.
2. **Deduplicate and slice cleanly:**
   Cross-check candidate slices against existing items in [`docs/backlog.md`](../../docs/backlog.md) and prior rejections in `docs/adr/` before proposing them.
   Group verified findings into bounded, Worker-sized slices specifying:
   - Core files, unambiguous acceptance criteria linking inward to the governing rule or ADR, and exact verification command;
   - **Gear recommendation:**
     **Gear 2** ([`skills/dispatch/SKILL.md`](../dispatch/SKILL.md)) for bounded mechanical cleanups;
     **Gear 1 (Interactive Pairing)** when a slice collapses a central class, removes heavily depended fallbacks across dozens of tests, or involves high test fan-out;
   - **Wave / sequencing:**
     sequence slices that touch the same shared types or guardrail allowlist file;
   - **Guardrail delta:**
     exact ratchet or allowlist entries the slice removes (or `None`).
     Any slice modifying dependency wiring must require an integration or startup smoke check proving the production object graph resolves cleanly (for example, full application context load, DI container boot, or CLI startup test).
3. **Triage discipline & report size cap:**
   Route only genuine product, behaviour, or governed-contract choices to `Needs a decision` (restoring a value silently dropped by an in-repo shim is a bug fix, not an open decision).
   Cap incremental runs at roughly **5 proposed slices**, summarizing additional verified findings in a ranked **Remainder** section.
   Keep the chat report concise and scannable:
   summarize repetitive inventory counts by package or cluster with representative `<file>:<line>` anchors, writing any exhaustive per-type inventory to a scratch or artifact file rather than pasting 100+ lines into chat.

---

## Step 6 — Report, Human Approval, Stamp & Clean `main` Commit

1. Present the report using the Output Format below and **wait for explicit user approval** of:
   - proposed slices and their backlog tiers;
   - any Candidate Rules to promote into `# Project Context` in `AGENTS.md` (routing deeper architectural policies to `Needs a decision` or [`skills/ground/SKILL.md`](../ground/SKILL.md) instead);
   - disposition of any non-empty **Remainder** (record one compact follow-up pointer in [`docs/backlog.md`](../../docs/backlog.md) listing the deferred paths/classes, or explicitly dismiss them as accepted debt).
2. **Apply the Stamp Invariant (`<!-- last-code-audit: YYYY-MM-DD commit=<short-sha> -->`):**
   This stamp guarantees that every in-scope path up to `<short-sha>` has been audited against the full active rule set, and every unaddressed finding from that range is either queued in [`docs/backlog.md`](../../docs/backlog.md) or explicitly dismissed.
   - **Full-ruleset Baseline (complete)** and **Incremental** runs advance `<!-- last-code-audit: YYYY-MM-DD commit=<short-sha> -->` at the top of [`docs/backlog.md`](../../docs/backlog.md) to today's date and `git rev-parse --short HEAD` (even if the user declines all proposed slices, so the next incremental run does not re-audit the same range).
   - **Targeted** (path/subsystem), **single-rule Baseline**, and **incomplete or aborted** runs leave `last-code-audit` untouched.
3. **Lint and commit doc-only on `main`:**
<!-- RIG:IF distribution=rig -->
   After writing the approved [`docs/backlog.md`](../../docs/backlog.md) updates (and any approved crisp guardrails in `AGENTS.md`), run `rig reflow-docs` and `rig check-docs --fix` (verifying with `rig check-docs` and `rig reflow-docs --check`), then commit directly on `main` with a `docs(backlog):` Conventional Commit (for example, `docs(backlog): record code audit findings and update last-code-audit stamp`) and an `Unmandated-call:` trailer.
<!-- RIG:ELSE -->
   After writing the approved [`docs/backlog.md`](../../docs/backlog.md) updates (and any approved crisp guardrails in `AGENTS.md`), run `node scripts/reflow-docs.mjs` and `node scripts/check-doc-links.mjs --fix` (verifying with `node scripts/check-doc-links.mjs` and `node scripts/reflow-docs.mjs --check`), then commit directly on `main` with a `docs(backlog):` Conventional Commit (for example, `docs(backlog): record code audit findings and update last-code-audit stamp`) and an `Unmandated-call:` trailer.
<!-- RIG:ENDIF -->
<!-- RIG:IF harness=antigravity -->
   Run `git add` and `git commit` unsandboxed (`BypassSandbox: true`) so `.git/index.lock` and `.rig/hooks/pre-commit` can execute cleanly without sandbox restrictions.
<!-- RIG:ENDIF -->
4. Confirm `git status --short` is clean on `main`, and close cleanly—optionally recommending [`skills/handoff/SKILL.md`](../handoff/SKILL.md) if multiple approved waves are ready to hand off to a fresh execution session.

---

## Output Format

Return the audit report using this exact structure:

```markdown
## Code Audit Report: <mode> (<scope>, <stamp-sha>..<head>)

- **Active Rule Set:** <rig rules, AGENTS.md invariants, governing ADRs>
- **Stamp Action:** ADVANCE to `<head>` | UNCHANGED (<reason: targeted / single-rule / incomplete>)

### Counts by Defect Class
| Class | Count | Live | Latent | Dead in prod |
| :--- | :--- | :--- | :--- | :--- |
| `<class>` | `<n>` | `<n>` | `<n>` | `<n>` |

### Top Findings
- `<file>:<line>` — <defect> — breaks <rule or ADR §> — `<live|latent|dead>` (<traced consumer>)

### Legitimate Exceptions (Deliberately Skipped)
- `<file>:<line>` — <why legitimate, with caller or conditional-wiring evidence>

### Guardrail Proposals
- <mechanical check> — catches `<class>` (or `Not mechanizable because <reason>`)

### Candidate Rules (No Governing Rule Yet)
- None (or `<pattern>` — `<evidence>` — `<suggested rule wording>`)

### Proposed Slices
| Slice | Tier | Gear | Wave | Guardrail Delta | Core Files | Verification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `<slice-title>` | `Do next` / `Ready, unblocked` / `Needs a decision` | Gear 1 / Gear 2 | Wave `<n>` | `<allowlist delta or None>` | `<core-files>` | `<command>` |

### Remainder (Not Sliced This Run)
- None (or `<ranked summary; confirm whether to queue one follow-up pointer in docs/backlog.md or dismiss>`)
```
