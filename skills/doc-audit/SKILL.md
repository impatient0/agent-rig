---
name: doc-audit
description: >-
  Use in an agent-rig repository when the user invokes /doc-audit, asks to
  "audit docs", "audit documentation", "check doc hygiene", or verify markdown
  graph and backlog consistency. Audits documentation and docs/backlog.md for
  bloat, duplication, stale code claims, ADR rejections, or mixed concerns,
  checks mechanical link and format gates, updates the last-doc-audit tracking
  stamp, and commits the documentation changes directly on main.
---

# Documentation Graph & Hygiene Audit (`doc-audit`)

Run both mechanical and semantic checks across the repository's Markdown documentation and [`docs/backlog.md`](../../docs/backlog.md).
<!-- RIG:IF distribution=rig -->
Apply this skill only inside a rigged repository (`rig status` reports `"mode": "attached"` or `"mode": "self-contained"`).
<!-- RIG:ENDIF -->
Because `doc-audit` is strictly a documentation procedure (touching only `docs/`, `AGENTS.md`, and `README.md`), its updates are permitted and committed directly on `main` without creating a separate worktree.

---

## Step 1 — Mechanical Link & Format Gate

<!-- RIG:IF distribution=rig -->
Run `rig check-docs` and `rig reflow-docs --check`.
<!-- RIG:ELSE -->
Run `node scripts/check-doc-links.mjs` and `node scripts/reflow-docs.mjs --check`.
<!-- RIG:ENDIF -->
Fix any broken relative links, missing `#fragment` anchors, orphaned files under `docs/`, non-existent backticked repo paths, or multi-sentence lines first.

---

## Step 2 — Detect "Two Documents in One File"

Inspect each file under `docs/` (especially ADRs under `docs/adr/`) and `# Project Context` in `AGENTS.md` for mixed lifecycles:
- **Stable invariants & decisions** belong in ADRs or `AGENTS.md`.
- **Chronological implementation diaries** ("Slice 1 did X, Slice 2 changed Y") belong in commit history or `docs/implementation-notes/`, never appended indefinitely to an ADR.

---

## Step 3 — Deduplicate & Ground Docs and Backlog Against Code

1. Search for rules, diagrams, or architectural claims stated in more than one document;
   keep the canonical statement in one place and link to it from the others, respecting the repository truth hierarchy (`docs/` >> code >> `README.md`):
   - **`docs/adr/` (normative root):**
     owns architectural decisions, contracts, schemas, invariants, and rejected alternatives;
     must remain self-contained and never link outward to `README.md` or [`docs/backlog.md`](../../docs/backlog.md) for normative details.
   - **`AGENTS.md` (`# Project Context`):**
     owns operational facts (build/test commands, environment caveats, concise guardrails) and links *inward* to `docs/adr/`;
     if `AGENTS.md` accumulates architectural specifications missing from `docs/adr/`, promote the full specification into the governing ADR and leave a concise guardrail plus link in `AGENTS.md`.
     If a multi-stack repository (such as backend + frontend or multi-package workspace) still lists only a monolithic test command in `AGENTS.md`, proactively split it into path-scoped subsystem gates alongside the full gate.
   - **`README.md` (human overview):**
     summarizes capabilities and layout and links *inward* to `docs/adr/` and `AGENTS.md`.
<!-- RIG:IF distribution=rig -->
   - **No hardcoded `agent-rig`-managed settings in user-managed docs:**
     flag and remove any `agent-rig`-managed workflow constants or machine-local settings (such as active profiles, subagent model tiers, or rig hook and CLI defaults) duplicated into `# Project Context` in `AGENTS.md`, `README.md`, or `docs/`, since those are maintained by `agent-rig` rather than per-project prose.
<!-- RIG:ENDIF -->
   - **[`docs/backlog.md`](../../docs/backlog.md) (slice-level work queue):**
     holds concrete unlanded slice items only and links *inward* to `docs/adr/`;
     if an optional `roadmap.md` exists under `docs/`, keep it strictly directional (multi-milestone goals and rough sequencing, never normative), flag ungrounded multi-milestone epics creeping into [`docs/backlog.md`](../../docs/backlog.md), and flag completed milestones still listed as active in `roadmap.md`.
2. Verify behavioral claims in `README.md`, `AGENTS.md`, and `docs/` against the current implementation files on disk (delegating broad code-claim spot-checks to a fast read-only `utility` research subagent in `{{SUBAGENT_MODEL_UTILITY}}` so raw source files do not bloat the main `architect` context):
   - **Hard escalation on ADR-vs-code contradictions:**
     when live code contradicts a normative requirement in `docs/adr/`, **never silently rewrite the ADR to match the code**;
     halt or report the exact `<ADR>:<line>` vs. `<code>:<line>` contradiction and require explicit user confirmation before amending any normative ADR clause.
3. Audit [`docs/backlog.md`](../../docs/backlog.md) against `docs/adr/` and live code (including active backlog garbage collection):
   - Remove or move to `Not sanctioned` any item whose proposal was rejected in an ADR under `docs/adr/` (citing the ADR).
   - Prune any item that has already been implemented or made obsolete in the live codebase.
   - Re-validate every remaining item's actionability tier (`Do next`, `Ready, unblocked`, `Gated on an in-flight milestone`, `Needs a decision`, `Waiting on an external trigger`, `Not sanctioned`) bidirectionally:
     promote items whose blockers have landed or whose decisions were settled in an ADR, and demote any item in `Do next` or `Ready, unblocked` that still depends on unlanded in-repo work (into `Gated on an in-flight milestone`) or carries unresolved product or architectural questions (into `Needs a decision`).
   - **Consolidate & garbage-collect micro-items:**
     merge fragmented micro-items touching the same subsystem into one cohesive `Ready, unblocked` item (targeting at most one consolidated polish item per subsystem), and flag untouched low-value cleanup items sitting in `Ready, unblocked` across multiple audits for explicit user confirmation (*"Keep or dismiss?"*).

---

## Step 4 — Frontmatter Descriptions, Subdirectory Collections & Audit Stamp

1. Ensure permanent documentation files under `docs/` provide a concise, single-sentence frontmatter `description` (`--- ... description: ... ---`) so the generated documentation index in `AGENTS.md` explains each document's purpose without opening it.
2. When a topic directory under `docs/` grows to contain multiple related documents, organize it as a collection by placing a `README.md` with `collection: true` and a `description` in its frontmatter.
   The parent index will emit a single entry pointing to that `README.md`, which automatically maintains its own local documentation index block covering member documents and sub-collections.
3. Update the `<!-- last-doc-audit: YYYY-MM-DD commit=<short-sha> -->` tracking stamp at the top of [`docs/backlog.md`](../../docs/backlog.md) to the current date and `git rev-parse --short HEAD`.
<!-- RIG:IF distribution=rig -->
4. If Step 4 created any new documentation or collection `README.md` files, stage them first (`git add`) so tracked-link verification sees them, then run `rig reflow-docs` and `rig check-docs --fix` to refresh managed `AGENT-RIG:DOCS` index blocks, and confirm a clean pass with `rig check-docs` and `rig reflow-docs --check`.
<!-- RIG:ELSE -->
4. If Step 4 created any new documentation or collection `README.md` files, stage them first (`git add`) so tracked-link verification sees them, then run `node scripts/reflow-docs.mjs` and `node scripts/check-doc-links.mjs --fix` to refresh managed `AGENT-RIG:DOCS` index blocks, and confirm a clean pass with `node scripts/check-doc-links.mjs` and `node scripts/reflow-docs.mjs --check`.
<!-- RIG:ENDIF -->
<!-- RIG:IF harness=antigravity -->
   Run `git add` unsandboxed (`BypassSandbox: true`) when staging newly created files, since `.git/` is read-only inside the sandbox.
<!-- RIG:ENDIF -->

---

## Step 5 — Direct `main` Commit & Clean-Tree Verification

1. Check `git status --short` after completing Steps 1–4.
2. If the audit modified any documentation files or updated the tracking stamp, stage those documentation files (`docs/`, `AGENTS.md`, `README.md`) and commit them directly on `main` with a `docs:` Conventional Commit (for example, `docs: audit documentation and update last-doc-audit stamp`) and an `Unmandated-call:` trailer.
<!-- RIG:IF harness=antigravity -->
   Run `git add` and `git commit` unsandboxed (`BypassSandbox: true`) so `.git/index.lock` and `.rig/hooks/pre-commit` can execute cleanly without sandbox restrictions.
<!-- RIG:ENDIF -->
3. Re-run `git status --short` to confirm the working tree is clean on `main` before returning the audit report (and flag any unexpected uncommitted changes).

---

## Output Format

Return a documentation audit report using this exact structure:

```markdown
## Documentation Audit Report

- **Mechanical Gate:** PASS | FAIL
- **Link & Anchor Resolution:** PASS | FAIL
- **One Sentence Per Line:** PASS | FAIL
- **Audit Stamp Updated:** `<!-- last-doc-audit: YYYY-MM-DD commit=<short-sha> -->`
- **Commit:** `<short-sha>` (or `None — no changes`)
- **Working Tree State:** CLEAN | DIRTY

### Mixed Lifecycle Findings
- None (or `<file>:<line> — <chronological log mixed into stable decision>`)

### Duplicate Claims
- None (or `<file>:<line> — duplicate claim, canonical in <canonical-file>:<line>`)

### Stale Code Claims, Missing Paths & Backlog Drift
- None (or `<file>:<line> — claims <claim>, but live code at <path> shows <actual>`)

### Remediation & Actions Taken
- `<action taken or proposed>`
```
