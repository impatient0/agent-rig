---
name: ground
description: >-
  Use in an agent-rig repository when the user invokes /ground, asks to "ground
  milestone", "ground backlog", "refine milestone", or "prepare for dispatch"
  on a bounded group of 2-4 roadmap or backlog items. Inspects live code
  deliberately to surface prerequisites, cross-repo/config boundaries, and open
  decisions with anti-anchoring options, recommends structural Gear 1 vs. Gear 2
  routing, persists settled ADRs and slice specs on main, and offers a clean
  same-session or fresh-session handoff to /dispatch.
---

# Interactive Milestone & Backlog Grounding (`ground`)

Transform a rough milestone (from an optional `roadmap.md` under `docs/`), a small group of `Needs a decision` items in [`docs/backlog.md`](../../docs/backlog.md), or a multi-slice feature request into bounded, `Open Decisions = 0` slices ready for **Gear 2** ([`skills/dispatch/SKILL.md`](../dispatch/SKILL.md)) or **Gear 1 (Interactive Pairing)**.
<!-- RIG:IF distribution=rig -->
Apply this skill only inside a rigged repository (`rig status` reports `"mode": "attached"` or `"mode": "self-contained"`);
if the active workspace is unrigged, do not run `ground` unless the user explicitly asks to onboard the repository first.
<!-- RIG:ENDIF -->
Because `ground` is an interactive `architect`-tier alignment and documentation procedure (touching only `docs/`, `AGENTS.md`, and `README.md` when persisting settled decisions), its documentation commits land directly on `main` without creating a code worktree.

---

## Step 1 — Bounded Scope & Deliberate Code Grounding

1. **Bound the scope to 2–4 slices:**
   Anchor grounding to one concrete milestone (such as `M1` or `M4` in an optional `roadmap.md` under `docs/`), a cohesive group of 2–4 items from [`docs/backlog.md`](../../docs/backlog.md), or a bounded multi-slice user request.
   Do not turn a grounding session into an unbounded whole-roadmap audit;
   if the target milestone expands beyond 4 concrete slices, split it into sequential stages and ground the immediate stage first.
2. **Read live code deliberately, not exhaustively:**
   Read the relevant ADRs under `docs/adr/`, [`docs/backlog.md`](../../docs/backlog.md), project config/schema files, and the **specific** source files whose live contracts, state transitions, or edge cases govern open decisions.
   Deep code grounding is valuable when a design decision depends on real implementation facts (such as existing caches, transport debouncing, or dependency capabilities);
   avoid unfocused shotgun reads of unrelated subsystems or future-wave internals that bloat context before scope is narrowed.
   When surveying a broad, unfamiliar subsystem merely to locate entry points or verify existing behavior, spawn a fast read-only `utility` research subagent (`{{SUBAGENT_MODEL_UTILITY}}`) so raw file dumps stay out of the main session's context window.
3. **Run two explicit boundary checks before drafting options:**
   - **Upstream & cross-repo boundary:**
     Check whether any proposed heuristic is compensating for a raw transport, protocol, or domain fact owned by an upstream service or sibling repository.
   - **Config-layer boundary:**
     Check whether proposed knobs belong in behavioral policy configuration, runtime application configuration, or environment secrets rather than mixing layers.

---

## Step 2 — Overview, Prerequisites & Structural Gear Routing

Before diving into detailed option trade-offs, present a concise map of the target scope:
1. **Slice decomposition & wave sequencing:**
   Break oversized milestones into concrete slices and identify functional dependencies or structural/code-motion conflicts (which slices can run concurrently in one wave vs. must sequence across waves).
   When a slice reshapes a widely used internal type or signature, note the rough caller fan-out and split or sequence a dedicated reshape-and-propagate slice before feature slices if propagation would exceed a Worker's default file cap.
2. **Prerequisites & external blockers:**
   List external dependencies, upstream API/schema contracts, credentials, or local environment prerequisites (such as offline package caches or running daemons) that must be satisfied before execution.
3. **Tentative Gear 1 vs. Gear 2 routing (structural criteria, not vibes):**
   Recommend **Gear 1 (Interactive Pairing)** when a slice involves exploratory or nonlinear domain modeling, visual/UX taste iteration, live-ops/credential smoke verification, or tightly coupled cross-cutting changes where Workers would immediately hit Stop Trigger #2 or #4.
   Recommend **Gear 2 ([`skills/dispatch/SKILL.md`](../dispatch/SKILL.md))** only when acceptance criteria and a deterministic verification command can be locked upfront, Core files are bounded, and any UI or contract changes ([`rules/ui-change-gate.md`](../../rules/ui-change-gate.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md)) will be explicitly authorized before dispatch.
   Gear selection is always explicitly confirmed by the user, with **Gear 1** remaining an escape hatch if any slice proves too nonlinear during discussion.
4. **Open decisions list:**
   Enumerate every unresolved product, UX, architectural, or contract decision that blocks `Open Decisions = 0`, excluding routine local coding mechanics that belong to Workers.

---

## Step 3 — Interactive Decision Loop (Anti-Anchoring)

Walk through the open decisions interactively with the user until `Open Decisions = 0`:

1. **Structured option framing for every open decision:**
   - **Option A (Proposed Default):**
     Concrete recommendation grounded in live code and existing ADRs.
   - **Option B (Strongest Viable Alternative):**
     A genuine alternative with distinct trade-offs, never a strawman.
   - **Strongest Downside / Risk of Option A:**
     Explicitly steelman the main argument, failure mode, or maintenance cost against your own default.
   - **Reversibility:**
     State whether the choice is a **one-way door** (persistence schema, public wire protocol, CLI/API contract, cross-repo boundary) or a **two-way door** (internal wiring, tunable default).
2. **Verify external facts before recommending defaults:**
   When a default depends on current model pricing, library capabilities, dependency BOM compatibility, or upstream API behavior, verify the live facts first rather than anchoring on stale assumptions.
   If new evidence contradicts an earlier recommendation, update the default immediately instead of carrying the stale anchor forward.
3. **No batch-accept shortcuts on one-way doors or human gates:**
   Never collapse irreversible contract choices or human-gated paths ([`rules/ui-change-gate.md`](../../rules/ui-change-gate.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md)) into a blanket "approve all defaults" prompt.
   Iterate openly on critiques, counter-proposals, and follow-up questions until the user explicitly settles every open decision.

---

## Step 4 — Durable Persistence (`main`) & Clean Handoff Fork

Once `Open Decisions = 0` and the user confirms the slice plan and Gear routing:

1. **Persist settled decisions directly on `main` (when durable or multi-wave):**
   - Record durable architectural decisions, domain/schema contracts, invariants, and **rejected alternatives** in the governing ADR under `docs/adr/` (creating a new numbered ADR with a concise frontmatter `description` when no existing ADR owns the concern) so Workers can cite them in code comments and future cold sessions do not re-litigate dead ends.
   - Write or update the grounded concrete slices in [`docs/backlog.md`](../../docs/backlog.md) (`Do next` / `Ready, unblocked` / `Gated on an in-flight milestone`) with Core files, unambiguous acceptance criteria linking inward to the governing ADR, explicit wave order, and deterministic verification command.
<!-- RIG:IF distribution=rig -->
   - Run `rig reflow-docs` and `rig check-docs --fix` (verifying with `rig check-docs` and `rig reflow-docs --check`), then commit the documentation updates directly on `main` with a `docs:` Conventional Commit and `Unmandated-call:` trailer so `main` is clean before any worktree branches off it.
<!-- RIG:ELSE -->
   - Run `node scripts/reflow-docs.mjs` and `node scripts/check-doc-links.mjs --fix` (verifying with `node scripts/check-doc-links.mjs` and `node scripts/reflow-docs.mjs --check`), then commit the documentation updates directly on `main` with a `docs:` Conventional Commit and `Unmandated-call:` trailer so `main` is clean before any worktree branches off it.
<!-- RIG:ENDIF -->
<!-- RIG:IF harness=antigravity -->
   - Run `git add` and `git commit` unsandboxed (`BypassSandbox: true`) so `.git/index.lock` and `.rig/hooks/pre-commit` can execute cleanly without sandbox restrictions.
<!-- RIG:ENDIF -->
   - Skip pre-execution doc commits **only** when all settled decisions are purely tactical/slice-local for an immediate single-wave same-session dispatch (confirming `git status --short` on `main` is clean).
2. **Present the Handoff Choice to the user:**
   - **Option A — Proceed in this session:**
     Start [`skills/dispatch/SKILL.md`](../dispatch/SKILL.md) (or Gear 1 interactive pairing in a linked worktree) immediately with full conversational nuance.
     Best when session context is still lean (roughly `< 150k–180k` tokens), running 1–2 immediate waves, and dead-end exploration stayed small.
   - **Option B — Hand off to a fresh session:**
     End this grounding session cleanly on `main` and invoke [`skills/handoff/SKILL.md`](../handoff/SKILL.md) to emit a lean, pointer-first starter prompt anchored to the committed `docs/adr/` + [`docs/backlog.md`](../../docs/backlog.md) pair (or open a fresh session directly to run `/dispatch`).
     Explicitly recommend Option B when grounding was heavy or exploratory, when context is already elevated (roughly `> 180k–200k` tokens or after a prior Gear 1 slice), or when 3+ sequential waves or external cross-repo waits remain.
<!-- RIG:IF harness=antigravity -->
<!-- RIG:IF distribution=rig -->
     In Antigravity, run `rig context` inside the standard sandbox to read the latest `PLANNER_RESPONSE` live token total (`input_tokens + cache_read_tokens`) from `~/.gemini/antigravity/brain/$ANTIGRAVITY_CONVERSATION_ID/.system_generated/logs/transcript.jsonl`.
<!-- RIG:ELSE -->
     In Antigravity, you may verify live context directly inside the sandbox by reading the latest `PLANNER_RESPONSE` token total (`input_tokens + cache_read_tokens`) in `~/.gemini/antigravity/brain/$ANTIGRAVITY_CONVERSATION_ID/.system_generated/logs/transcript.jsonl`.
<!-- RIG:ENDIF -->
<!-- RIG:ENDIF -->

---

## Output Format

Return a final grounding summary (once `Open Decisions = 0`) using this exact structure:

```markdown
## Grounding Report: <milestone-or-scope>

- **Status:** READY (`Open Decisions = 0`) | PARTIAL (waiting on prerequisites)
- **Slices Grounded:** <count>
- **Docs Committed on `main`:** `<short-sha>` (`docs/adr/...`, `docs/backlog.md`) | None (tactical single-wave)
- **Recommended Handoff:** SAME-SESSION | FRESH-SESSION (<1-line rationale>)

### Grounded Slice Plan & Gear Routing
| Slice | Gear | Wave / Sequencing | Core Files | Verification |
| :--- | :--- | :--- | :--- | :--- |
| `<slice-name>` | Gear 1 / Gear 2 | Wave 1 (parallel) / Wave 2 (after `<dep>`) | `<core-files>` | `<command>` |

### Settled Decisions & Rejected Alternatives
- **<Decision topic>:** Chose <decision> (rejected <alternative> — <reason>); recorded in `<ADR path or inline brief>`.

### Prerequisites & Boundary Checks
- **Upstream / Cross-Repo:** `<clean or concrete upstream prerequisite>`
- **Config Layering:** `<clean or concrete config boundary>`
- **Human Gates Cleared:** `<None or authorized UI/contract spec>`

### Next Step
- Proceed in this session with `/dispatch` (or Gear 1 worktree), OR run `/handoff` (`skills/handoff/SKILL.md`) to generate a copy-pasteable starter prompt for a fresh session against the committed slices in `docs/backlog.md`.
```
