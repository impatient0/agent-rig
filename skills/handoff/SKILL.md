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

## Step 1 — Resolve Target Scope, Session Sizing, Gear & Parallel-Session Safety

Determine exactly what is being handed off before touching files or drafting the prompt:

1. **Implicit vs. explicit target scope:**
   - **Bare `/handoff` (no target specified):**
     Scan the current session and [`docs/backlog.md`](../../docs/backlog.md) (`Do next` / `Ready, unblocked`) to identify every settled (`Open Decisions = 0`), unimplemented slice from this session, and select **Gear 1 (Interactive Pairing)** or **Gear 2 ([`skills/dispatch/SKILL.md`](../dispatch/SKILL.md))** using the structural criteria in [`skills/ground/SKILL.md`](../ground/SKILL.md).
   - **Scoped `/handoff <target> [Gear 1 | Gear 2]`:**
     Restrict the handoff strictly to the slice(s), sibling repository, and/or Gear override specified by the user.
2. **Session sizing & sequential-first default:**
   - **Gear 2 sessions:**
     Default to **1 unified Gear 2 session** covering up to **~6–7 Gear 2 slices** across sequential/parallel waves (up to 3 concurrent Workers per wave with serialized merging inside one orchestrator, avoiding cross-session `.git/MERGE_HEAD` contention and stale boundary drift).
     Split Gear 2 work into multiple sessions only when approved slices exceed ~7, and default to **sequential** execution across sessions unless the user explicitly opts into concurrent same-repo sessions.
   - **Gear 1 sessions:**
     Cap Gear 1 handoffs at **1–2 slices per session** so main-session context stays crisp.
3. **Parallel-session conflict check (only when two sessions will run concurrently in the same repository):**
   - Verify that the handed-off slice(s) have no functional dependency or structural/code-motion conflict with the work staying in this session;
     if a conflict or dependency exists, halt and flag it to the user before emitting the prompt.
   - Record a concrete **Concurrent-Session Boundary** with an explicit **release condition** (for example, *"Active only while sibling branch/worktree exists or `<sibling-commit-or-slice>` has not landed on `main`; verify `git log <anchor>..HEAD` and `git worktree list` at startup and lift automatically once landed"*) so later sessions never obey an obsolete boundary after the sibling merges.
   - In multi-session sequential chains, note explicitly that live `main`, committed [`docs/backlog.md`](../../docs/backlog.md), and `docs/adr/` supersede stale handoff prose if earlier sessions evolved allowlists or helpers.

---

## Step 2 — Clean-`main` Verification & Mandatory Persistence Flush

Never use the starter prompt as a shadow source of truth for durable repository knowledge (`docs/` >> code >> `README.md`):

1. **Verify clean trunk state:**
   Run `git status --short` and `git worktree list`.
   - Confirm the root checkout is on `main` (or `master`) with a clean working tree (aside from documentation edits staged during Step 2.2).
   - If uncommitted code edits exist, or an open worktree owns unmerged changes required by the handed-off scope, halt and instruct the user to finish and merge via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md) first.
2. **Ensure durable decisions are flushed on `main` (via `ground` or `wrap-up`):**
   - If [`skills/ground/SKILL.md`](../ground/SKILL.md) or [`skills/wrap-up/SKILL.md`](../wrap-up/SKILL.md) already persisted all settled decisions, rejected alternatives, and slice updates on `main` and the tree is clean, skip straight to Step 2.3.
   - Otherwise, run [`skills/wrap-up/SKILL.md`](../wrap-up/SKILL.md) (Steps 2–3) on `main` as a prerequisite so every settled architectural decision, contract, **rejected alternative**, and grounded slice is recorded in `docs/adr/` and [`docs/backlog.md`](../../docs/backlog.md), linted, and committed on `main` before emitting the starter prompt.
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
- **Scannable human gates, strict provenance, & explicit negative constraints:**
  Isolate any pre-authorized UI or contract gates ([`rules/ui-change-gate.md`](../../rules/ui-change-gate.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md)) in a dedicated `Pre-Authorized Gates` block citing the governing ADR/spec (or `None`), and include a compact `Explicitly Ruled Out / Do Not` block (2–5 bullets) citing rejected alternatives in `docs/adr/` plus tactical or concurrent-session boundaries. **Pre-Authorization Provenance & ADR-Check Rule:**
  list a gate or surface change under `Pre-Authorized Gates` **only** when the user explicitly approved it in this session or an existing ADR already mandates it with zero contradiction across live `docs/adr/`;
  never unilaterally pre-authorize an ambiguous choice (such as removing vs. documenting CLI flags), and explicitly disclose any Gear reclassification compared to the prior audit or grounding report inside `### Handoff Audit`.

### Shape A — Same-Repo Gear 2 (`dispatch`)

Use when handing off one or more autonomous-eligible slices for [`skills/dispatch/SKILL.md`](../dispatch/SKILL.md):
- Direct `/dispatch` kickoff naming the exact slice count/titles in [`docs/backlog.md`](../../docs/backlog.md), anchor `main` `<sha>`, and governing ADR path(s).
- **Planned Waves:**
  Group up to ~6–7 slices into parallel waves (up to 3 concurrent Workers) vs. sequential waves with exact slice IDs/titles and Core files.
- **Execution Cadence:**
  - **`Green-Light Auto-Advance`** (default for grounded `Open Decisions = 0` cleanup or feature plans):
    auto-merge via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md) and auto-advance to the next planned wave without pausing whenever every slice in the wave passes with `VERDICT: PASS`, `Unmandated-call: none` on every commit, zero Stop Triggers, zero `live` regressions, and no live-ops smoke gate;
    **hard-pause before `/merge-to-main`** immediately on any non-`none` `Unmandated-call:`, Stop Trigger, live-ops gate, or `live` regression;
    on the context circuit breaker (live context `> 250k` tokens, falling back to `>= 2` main-session detours—excluding routine Verifier remediation relays—only when live tokens are unavailable), finish landing the current verified wave cleanly on `main` and offer `/handoff` for remaining waves.
  - **`Wave-by-Wave Manual`**: pause after each wave's Cold Verifier stamp to present attribution and obtain explicit `/merge-to-main` approval (recommended for high-risk, security, or infrastructure plans).
- **Live-Ops / Smoke Gate:**
  Specify `None`, or the exact operator command or runtime verification required before `/wrap-up` (for example, dry-run Ansible `check` or live service execution).
- **Pre-Authorized Gates & Brief Directives:**
  List only provenanced, ADR-checked UI/contract clearances, any authorized wide caller fan-out beyond a Worker's default file cap (zero compatibility shims), and non-blocking operational/deployment notes.
- **Explicitly Ruled Out / Do Not:**
  Compact bullets citing rejected alternatives in `docs/adr/`, out-of-scope deferred items, and any concurrent-session boundary with its explicit release condition.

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

Present a short **Handoff Audit** as native Markdown right above the copy-pasteable starter prompt so the user can verify committed state, cleared human gates, and ruled-out items in seconds before pasting into a fresh session.

---

## Output Format

Render `### Handoff Audit` as native Markdown (not inside a code fence) so the UI renders it cleanly, followed by the copy-pasteable starter prompt inside a single fenced `markdown` block:

### Handoff Audit

- **Target:**
  Same-Repo Gear 2 (`/dispatch`) | Same-Repo Gear 1 | Cross-Repo (`<target-repo>`)
- **Committed Anchor:**
  `<short-sha>` (`main` clean)
- **Docs Flushed on `main`:**
  None (already committed at `<short-sha>`) | `<commit-sha>` (`docs/adr/...`, [`docs/backlog.md`](../../docs/backlog.md))
- **Execution Cadence:**
  `Green-Light Auto-Advance` | `Wave-by-Wave Manual` | `Interactive Pairing (Gear 1)`
- **Live-Ops / Smoke Gate:**
  None | `<exact operator dry-run or live smoke check required before /wrap-up>`
- **Pre-Authorized Gates:**
  None | `<concise list of explicitly approved or ADR-mandated UI/contract gates with citations; note any Gear reclassification vs. prior report>`
- **Concurrent-Session Boundary:**
  None | `<active parallel scope + explicit release condition>`

Review the pre-authorized gates, cadence, and `Explicitly Ruled Out / Do Not` bullets below before pasting into the fresh session.

```markdown
First verify `git rev-parse --short HEAD` matches `<short-sha>` and `git status --short` is clean (if `main` has moved, inspect `git log <short-sha>..HEAD` before acting; live `main`, `docs/backlog.md`, and `docs/adr/` supersede any stale detail in this prompt).
`Open Decisions = 0` is already settled in the cited docs — skip re-grounding and broad codebase exploration.

<Mode-specific kickoff: `/dispatch` + Planned Waves (Gear 2), OR Gear 1 worktree + Tiered Read-First Foundations + Scope & Verification, OR Cross-Repo canonical spec `<path>` at `<sha>` + Contract Deltas & Invariants + Verification>

### Execution Cadence & Live-Ops Gate
- **Cadence:** `Green-Light Auto-Advance` (auto-merge and advance waves only when `VERDICT: PASS` + `Unmandated-call: none` + `0` Stop Triggers + zero `live` regressions + no live-ops gate; hard-pause before merging on any non-`none` `Unmandated-call:`, Stop Trigger, live-ops gate, or `live` regression; on the context circuit breaker—live context `> 250k` tokens, falling back to `>= 2` main-session detours excluding routine Verifier remediation relays only when live tokens are unavailable—finish landing the current verified wave on `main` and offer `/handoff` for remaining waves) | `Wave-by-Wave Manual` | `Interactive Pairing (Gear 1)`
- **Live-Ops / Smoke Gate:** <None, OR exact operator verification required before `/wrap-up`>

### Pre-Authorized Gates & Brief Directives
- <None, OR explicitly approved / ADR-checked UI and contract clearances plus authorized wide caller fan-out>

### Explicitly Ruled Out / Do Not
- <Rejected alternative or negative constraint — citing `docs/adr/<file>.md` where durable>
- <Tactical scope bound or concurrent-session boundary with explicit release condition, if applicable>
```
