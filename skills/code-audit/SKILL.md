---
name: code-audit
description: >-
  Use in an agent-rig repository when the user invokes /code-audit, asks to
  "audit the code", "audit for shims", "check code hygiene", or when wrap-up
  reports that a code audit is due. Runs a cold, read-only audit of cross-slice
  and legacy code against written rules (rig rules, AGENTS.md, ADRs), proposes
  mechanical guardrails, dispatchable cleanup slices, and a unified execution
  plan, and after user approval records them in docs/backlog.md, updates the
  last-code-audit stamp, and emits clean-trunk execution handoff prompt(s).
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
2. When no project-specific detectors are declared (or to supplement them), run lightweight language-agnostic scans (optionally delegating raw deterministic detector execution and grep/script inventory gathering—never finding classification or dismissal judgment—to a read-only `utility` subagent in `{{SUBAGENT_MODEL_UTILITY}}`):
   - test-justification comments in production code (`"for tests"`, `"unit test"`, `"standalone"`, `"test-only"`);
   - production symbols whose only references live under test directories;
   - `null` or absence guards on injected collaborators without inline conditional-wiring citations;
   - multiple constructors or overloads on the same type or method;
   - near-duplicate type names across sibling packages or modules.
3. Exclude `.rig/deny` secret globs (such as `.env*`, `*.sops.y*ml`, and key material) from broad repository greps so encrypted metadata or secret paths never enter audit transcripts.
4. Prioritize inventory targets by git churn and file size within scope;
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
     On **Incremental** runs, default to proposing slices only for `live` findings, `latent` findings, and active rule or guardrail regressions;
     do not propose standalone cleanup slices for `dead in prod` cosmetics unless they actively block a guardrail ratchet.

---

## Step 5 — Guardrails, Promotion Filter & Execution Plan

1. **Leave a guardrail behind (proportionally):**
   For the dominant finding class of the run, propose a concrete mechanical check (ratchet test, source scan, lint rule, or type/architecture test) as an ordinary backlog slice, or explicitly explain why it cannot be mechanized.
   Weigh maintenance cost against defect severity:
   prefer lightweight checks or existing linters over multi-hundred-line custom AST linters whose upkeep exceeds the defect class.
   If a finding class recurs across two audits without a guardrail proposal, call that out explicitly in the report as a process gap.
2. **Apply the 3-point Candidate Rules promotion filter:**
   Propose a Candidate Rule for `# Project Context` in `AGENTS.md` only when the pattern is a **recurring structural class** ($\ge 2$ independent occurrences across files or slices, never a one-off bug fix) and does not belong in a governing ADR instead.
   Always state **`Extra cleanup slices if promoted: 0 | <N> (<brief titles>)`** alongside every Candidate Rule so the user sees its immediate scope cost before approving.
3. **Deduplicate, slice cleanly, and surface open decisions upfront:**
   Cross-check candidate slices against existing items in [`docs/backlog.md`](../../docs/backlog.md) and prior rejections in `docs/adr/` before proposing them.
   Surface every CLI, API, contract, or ADR choice explicitly in `### Open Decisions & Gate Clearances` before approval;
   never leave remove-vs-document choices ambiguous or unilaterally pre-authorize changes that contradict an existing ADR.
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
4. **Triage discipline & split Remainder:**
   Route only genuine product, behaviour, or governed-contract choices to `Needs a decision` (restoring a value silently dropped by an in-repo shim is a bug fix, not an open decision).
   Cap proposed immediate slices at roughly **5–6 slices**, and split additional observations cleanly into two explicit Remainder categories instead of one mixed bucket:
   - **Deferred Valid Debt (Default: Queue 1–2 Consolidated Items):**
     genuine high-fan-out or secondary rule violations beyond the cap, grouped into at most 1–2 subsystem-scoped backlog items rather than fragmented micro-slices;
   - **Low-Value / Strictly Permitted Noise (Default: Dismiss):**
     cosmetic nits, production-used defaults, or zero-impact `dead in prod` trivia that should be dismissed under the Boy Scout Rule rather than queued in [`docs/backlog.md`](../../docs/backlog.md).
5. **Unified Execution Plan & report conciseness:**
   Draft a concise **Proposed Execution Plan** right inside the report:
   default to **1 unified Gear 2 execution session** for up to **~6–7 Gear 2 slices** (using intra-session waves of up to 3 concurrent Workers and serialized merging, avoiding concurrent same-repo sessions by default), separating **Gear 1 session(s)** only when Gear 1 slices exist (1–2 Gear 1 slices per session) or sequential Gear 2 sessions only when approved Gear 2 slices exceed ~7.
   Keep the chat report concise and scannable:
   summarize repetitive inventory counts by package or cluster with representative `<file>:<line>` anchors, writing any exhaustive per-type inventory to a scratch or artifact file rather than pasting 100+ lines into chat.

---

## Step 6 — Report, Approval, Stamp, Commit & Execution Handoff

1. Present the report using the Output Format below and **wait for explicit user approval** in one confirmation turn covering:
   - proposed slices, their backlog tiers, and any `Open Decisions & Gate Clearances`;
   - any Candidate Rules to promote into `# Project Context` in `AGENTS.md` (routing deeper architectural policies to `Needs a decision` or [`skills/ground/SKILL.md`](../ground/SKILL.md) instead);
   - disposition of **Deferred Valid Debt** (queue 1–2 consolidated subsystem items vs. dismiss) and **Low-Value Noise** (default: dismiss);
   - the **Proposed Execution Plan** (unified Gear 2 session with `Green-Light Auto-Advance` vs. `Wave-by-Wave Manual`, plus any Gear 1 session or `Live-Ops / Smoke Gate`).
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
4. **Confirm clean `main` and immediately emit execution handoff prompt(s):**
   Confirm `git status --short` is clean on `main` and record the new committed `HEAD` SHA (`git rev-parse --short HEAD`).
   When one or more executable slices were approved, immediately emit ready-to-paste clean-trunk starter prompt(s) following [`skills/handoff/SKILL.md`](../handoff/SKILL.md) (Shape A for the unified Gear 2 session with the approved `Execution Cadence` and `Live-Ops / Smoke Gate`; Shape B for any separate Gear 1 session) anchored to that exact commit SHA—eliminating a separate manual `/handoff` round-trip.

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
- None (or `<pattern>` — `<evidence (>= 2 occurrences)>` — `<suggested rule wording>` — `Extra cleanup slices if promoted: 0 | <N> (<titles>)`)

### Open Decisions & Gate Clearances
- None (or `<exact contract, CLI, API, or ADR decision requiring explicit user confirmation before pre-authorizing>`)

### Proposed Slices
| Slice | Tier | Gear | Wave | Guardrail Delta | Core Files | Verification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `<slice-title>` | `Do next` / `Ready, unblocked` / `Needs a decision` | Gear 1 / Gear 2 | Wave `<n>` | `<allowlist delta or None>` | `<core-files>` | `<command>` |

### Proposed Execution Plan
- **Session 1 (Gear 2, `<n>` slices, Cadence: `Green-Light Auto-Advance` | `Wave-by-Wave Manual`):** Wave 1 (`<slices>`), Wave 2 (`<slices>`); **Live-Ops / Smoke Gate:** `None` | `<command>`.
- **Session 2 (Gear 1, if any):** `<1–2 slices, sequential after Session 1>`.

### Remainder (Not Sliced This Run)
- **Deferred Valid Debt (Default: Queue 1–2 Consolidated Items):** None (or `<1–2 grouped subsystem items>`)
- **Low-Value / Strictly Permitted Noise (Default: Dismiss):** None (or `<why safe to dismiss under Boy Scout Rule>`)
```
