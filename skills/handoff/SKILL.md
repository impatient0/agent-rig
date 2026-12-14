---
name: handoff
description: >-
  Use in an agent-rig repository when the user invokes /handoff, asks to "hand
  off to a fresh session", "generate a starter prompt", or "spin up a parallel
  session" for grounded work. Verifies clean main state, flushes unsettled
  decisions and rejected alternatives to docs/adr/ and docs/backlog.md first,
  and emits a lean, pointer-first copy-pasteable starter prompt for Gear 2
  dispatch, Gear 1 interactive pairing, or an explicitly targeted sibling
  repository.
---

# Clean-Trunk Fresh-Session Handoff (`handoff`)

Generate a high-signal, copy-pasteable starter prompt that lets a fresh cold session immediately start implementing grounded (`Open Decisions = 0`) work without re-grounding, Turn-1 shotgun exploration, or losing settled decisions and rejected alternatives.
<!-- RIG:IF distribution=rig -->
Apply this skill only inside a rigged repository (`rig status` reports `"mode": "attached"` or `"mode": "self-contained"`);
if the active workspace is unrigged, do not run `handoff` unless the user explicitly asks to onboard the repository first.
<!-- RIG:ENDIF -->
Because `handoff` is an `architect`-tier coordination and documentation procedure (touching only `docs/`, `AGENTS.md`, and `README.md` when flushing durable decisions), its documentation commits land directly on `main` without creating a code worktree.
In-flight code worktree handoffs are out of scope;
code branches must land on `main` via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md) before handing off dependent work.

---

## Step 1 — Resolve Target Scope, Gear & Parallel-Session Safety

Determine exactly what is being handed off before touching files or drafting the prompt:

1. **Implicit vs. explicit target scope:**
   - **Bare `/handoff` (no target specified):**
     Scan the current session and [`docs/backlog.md`](../../docs/backlog.md) (`Do next` / `Ready, unblocked`) to identify every settled (`Open Decisions = 0`), unimplemented slice from this session, and select **Gear 1 (Interactive Pairing)** or **Gear 2 ([`skills/dispatch/SKILL.md`](../dispatch/SKILL.md))** using the structural criteria in [`skills/ground/SKILL.md`](../ground/SKILL.md).
   - **Scoped `/handoff <target> [Gear 1 | Gear 2]`:**
     Restrict the handoff strictly to the slice(s), sibling repository, and/or Gear override specified by the user.
2. **Parallel-session conflict check (when the current session continues working in the same repository):**
   - Verify that the handed-off slice(s) have no functional dependency or structural/code-motion conflict with the work staying in this session;
     if a conflict or dependency exists, halt and flag it to the user before emitting the prompt.
   - Record a concrete **Concurrent-Session Boundary** for `Explicitly Ruled Out / Do Not` naming the active parallel slice(s)/paths so the spawned session does not modify overlapping files or prune unrelated items in [`docs/backlog.md`](../../docs/backlog.md).

---

## Step 2 — Clean-`main` Verification & Mandatory Persistence Flush

Never use the starter prompt as a shadow source of truth for durable repository knowledge (`docs/` >> code >> `README.md`):

1. **Verify clean trunk state:**
   Run `git status --short` and `git worktree list`.
   - Confirm the root checkout is on `main` (or `master`) with a clean working tree (aside from documentation edits staged during Step 2.2).
   - If uncommitted code edits exist, or an open worktree owns unmerged changes required by the handed-off scope, halt and instruct the user to finish and merge via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md) first.
2. **Flush durable decisions on `main` before emitting the prompt (Same-Repo Handoffs):**
   Scan the session from first turn to last for settled architectural decisions, contracts, **rejected alternatives**, or slice specs not yet persisted on `main`:
   - Record durable architectural decisions, contracts, invariants, and **rejected alternatives** in the governing ADR under `docs/adr/` (creating a new numbered ADR with a concise frontmatter `description` when no existing ADR owns the concern).
   - Record or update the grounded concrete slices in [`docs/backlog.md`](../../docs/backlog.md) (`Do next` / `Ready, unblocked` / `Gated on an in-flight milestone`) with Core files, unambiguous acceptance criteria linking inward to the governing ADR, explicit wave order, and deterministic verification command.
<!-- RIG:IF distribution=rig -->
   - Run `rig reflow-docs` and `rig check-docs --fix` (verifying with `rig check-docs` and `rig reflow-docs --check`), then commit directly on `main` with a `docs:` Conventional Commit and `Unmandated-call:` trailer.
<!-- RIG:ELSE -->
   - Run `node scripts/reflow-docs.mjs` and `node scripts/check-doc-links.mjs --fix` (verifying with `node scripts/check-doc-links.mjs` and `node scripts/reflow-docs.mjs --check`), then commit directly on `main` with a `docs:` Conventional Commit and `Unmandated-call:` trailer.
<!-- RIG:ENDIF -->
<!-- RIG:IF harness=antigravity -->
   - Run `git add` and `git commit` unsandboxed (`BypassSandbox: true`) so `.git/index.lock` and `.rig/hooks/pre-commit` can execute cleanly without sandbox restrictions.
<!-- RIG:ENDIF -->
   - If [`skills/ground/SKILL.md`](../ground/SKILL.md) or [`skills/wrap-up/SKILL.md`](../wrap-up/SKILL.md) already persisted all settled decisions and `main` is clean, skip straight to Step 2.3.
3. **Ground every citation mechanically from git and disk:**
   Read the live commit SHA (`git rev-parse --short HEAD`), exact committed ADR paths and section headings, exact slice titles in [`docs/backlog.md`](../../docs/backlog.md), and Core file paths from disk rather than relying on high-context conversational recall.

---

## Step 3 — Assemble the Copy-Pasteable Starter Prompt

Emit a single, lean, copy-pasteable starter prompt tailored to the resolved target Gear.
Obey three strict authoring rules:
- **Zero implementation recipes:**
  Never paste implementation code blocks, shell script bodies, line-by-line edit instructions, or multi-paragraph restatements of ADR prose already committed in the repository.
- **Freshness & scope-lock opener:**
  Open every prompt with the exact committed `<sha>` and an explicit instruction to verify `git rev-parse --short HEAD` and clean tree status, treat `Open Decisions = 0` as already settled in the cited docs, and skip re-grounding or broad codebase exploration.
- **Scannable human gates & explicit negative constraints:**
  Isolate any pre-authorized UI or contract gates ([`rules/ui-change-gate.md`](../../rules/ui-change-gate.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md)) in a dedicated `Pre-Authorized Gates` block citing the governing ADR/spec (or `None`), and include a compact `Explicitly Ruled Out / Do Not` block (2–5 bullets) citing rejected alternatives in `docs/adr/` plus tactical or concurrent-session boundaries.

### Shape A — Same-Repo Gear 2 (`dispatch`)

Use when handing off one or more autonomous-eligible slices for [`skills/dispatch/SKILL.md`](../dispatch/SKILL.md):
- Direct `/dispatch` kickoff naming the exact slice count/titles in [`docs/backlog.md`](../../docs/backlog.md), anchor `main` `<sha>`, and governing ADR path(s).
- **Planned Waves:**
  Group slices into parallel waves (up to 3 concurrent Workers) vs. sequential waves with exact slice IDs/titles and Core files.
- **Pre-Authorized Gates & Brief Directives:**
  List cleared UI/contract gates with ADR citations, any authorized wide caller fan-out beyond a Worker's default file cap (zero compatibility shims), non-blocking operational/deployment notes, and the expected wave merge/pause cadence (`/merge-to-main` + attribution report pause before the next wave).
- **Explicitly Ruled Out / Do Not:**
  Compact bullets citing rejected alternatives in `docs/adr/`, out-of-scope deferred items, and any concurrent-session boundary.

### Shape B — Same-Repo Gear 1 (Interactive Pairing)

Use when handing off an exploratory, visual/UI, or tightly coupled slice for Gear 1 Interactive Pairing:
- Anchor `main` `<sha>`, target linked worktree branch (`<type>/<slug>`), and any local setup note (such as symlinking `node_modules`).
- **Tiered Read-First Foundations:**
  Order the exact files the cold session should read first, separating governing ADR + backlog slice, already-landed read-only dependencies (explicitly marked *"do not modify unless a genuine bug surfaces"*), and existing local modules/fixtures to reuse directly.
- **Scope & Verification:**
  Concise behavioral checklist and the exact test/build verification command.
- **Pre-Authorized Gates & Explicitly Ruled Out / Do Not:**
  Any cleared gates, rejected alternatives, do-not-modify surfaces, and concurrent-session boundaries.
- **Interactive Review Gate:**
  State any required human preview or live smoke verification step before Cold Verifier stamping and `/merge-to-main`.

### Cross-Repo Target Rule (Only When Explicitly Targeting Another Repository)

Apply this rule **only** when the user explicitly asks to hand off work to a different repository (for example, a contract-owning repository handing an upstream protocol or API delta to an implementing sibling repository):
1. Verify that the canonical specification and/or ADR is committed on the **current** repository's `main`, and pin its exact repository path and commit `<sha>` (including any spec-sync or vendoring step if applicable to that repo pair).
2. Because the target repository does not yet contain those committed docs, relax the pointer-only constraint just enough to state the authoritative contract deltas, validation rules, safety/cancellation invariants, schema or privacy constraints, ruled-out alternatives, and verification test matrix inline (still zero implementation code recipes).
3. End with the explicit target Gear (`Gear 1` or `Gear 2 (/dispatch)`) and any cross-repo freshness/compatibility note.

---

## Step 4 — Emit the Pre-Copy Handoff Audit

Present a short **Handoff Audit** right above the copy-pasteable starter prompt so the user can verify committed state, cleared human gates, and ruled-out items in seconds before pasting into a fresh session.
Do not automatically run [`skills/wrap-up/SKILL.md`](../wrap-up/SKILL.md) unless the user asks for a full end-of-session backlog audit;
if merged slices still remain unpruned in [`docs/backlog.md`](../../docs/backlog.md), note that briefly in the audit.

---

## Output Format

Return the pre-copy audit followed by the copy-pasteable starter prompt using these two fenced blocks:

```markdown
## Handoff Audit

- **Target:** Same-Repo Gear 2 (`/dispatch`) | Same-Repo Gear 1 | Cross-Repo (`<target-repo>`)
- **Committed Anchor:** `<short-sha>` (`main` clean)
- **Docs Flushed on `main`:** None (already committed at `<short-sha>`) | `<commit-sha>` (`docs/adr/...`, `docs/backlog.md`)
- **Pre-Authorized Gates:** None | `<concise list of cleared UI/contract gates with ADR citations>`
- **Concurrent-Session Boundary:** None | `<active parallel scope staying in this session>`
- **Backlog Hygiene Note:** Clean | `<optional note if prior merged items still need /wrap-up pruning>`

Review the pre-authorized gates and `Explicitly Ruled Out / Do Not` bullets below before pasting into the fresh session.
```

```markdown
First verify `git rev-parse --short HEAD` matches `<short-sha>` and `git status --short` is clean (if `main` has moved, inspect `git log <short-sha>..HEAD` before acting).
`Open Decisions = 0` is already settled in the cited docs — skip re-grounding and broad codebase exploration.

<Mode-specific kickoff: `/dispatch` + Planned Waves (Gear 2), OR Gear 1 worktree + Tiered Read-First Foundations + Scope & Verification, OR Cross-Repo canonical spec `<path>` at `<sha>` + Contract Deltas & Invariants + Verification>

### Pre-Authorized Gates & Brief Directives
- <None, OR explicit UI/contract clearances citing ADR sections, wide caller fan-out authorization, and wave/review cadence>

### Explicitly Ruled Out / Do Not
- <Rejected alternative or negative constraint — citing `docs/adr/<file>.md` where durable>
- <Tactical scope bound or concurrent-session boundary, if applicable>
```
