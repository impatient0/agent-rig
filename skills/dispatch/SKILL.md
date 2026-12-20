---
name: dispatch
description: >-
  Use in an agent-rig repository when the user invokes /dispatch, asks to
  "sweep the backlog", "execute implementation plan", "run tasks autonomously",
  or dispatch multi-task waves. Triages candidate items into Dispatch Now vs.
  Ask User First, dispatches isolated Worker subagents in git worktrees under
  five stop triggers, and requires a cold read-only Verifier subagent
  (Executor != Verifier) before accepting any diff.
---

# Subagent-First Task Dispatch (`dispatch`)

Execute candidate tasks under **Gear 2 (Autonomous Dispatch)** through a **Tech Lead → Isolated Worker → Cold Verifier** pipeline so straightforward slices complete in parallel worktrees while ambiguous items are surfaced to the user immediately.
<!-- RIG:IF distribution=rig -->
Apply this skill only inside a rigged repository (`rig status` reports `"mode": "attached"` or `"mode": "self-contained"`);
if the active workspace is unrigged, do not run `dispatch` unless the user explicitly asks to onboard the repository first.
<!-- RIG:ENDIF -->

---

## Step 1 — Ground & Triage (The `Open Decisions = 0` Boundary)

Before spawning any subagents, verify that the root checkout is on `main` (or `master`) with a clean working tree (`git status --short`).
Because harness worktree sharing (such as `Workspace: "share"`) copies uncommitted working-tree edits from the root checkout into every spawned Worker worktree, halt and prompt the user if uncommitted changes exist (or commit pending [`docs/backlog.md`](../../docs/backlog.md) edits on `main` first if authorized).

Read the candidate items (from [`docs/backlog.md`](../../docs/backlog.md) or the user's prompt) and inspect the live codebase files they touch.
If the request targets an ungrounded milestone (from an optional `roadmap.md` under `docs/`) or a group of multiple `Needs a decision` items requiring interactive architectural brainstorming, run [`skills/ground/SKILL.md`](../ground/SKILL.md) first rather than turning `/dispatch` into a multi-turn design session.
Explore the codebase **only** until high-level ambiguity is cleared and zero open product, UX, or architectural decisions remain.
Partition every candidate item into one of two buckets:

1. **Bucket 1 — Dispatch Now (Autonomous Eligible):**
   Passes both gates:
   - **Gate A (Zero unapproved human-gated paths):**
     Does not modify visual layout, styling, interactive flows, or domain/persistence contracts governed by human-in-the-loop gates ([`rules/ui-change-gate.md`](../../rules/ui-change-gate.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md)) without an explicit, approved specification in the task brief.
   - **Gate B (Grounded specification):**
     Has unambiguous acceptance criteria, at least one identified existing Core file, and a deterministic verification command (`npm test`, `pytest`, `cargo test`, etc.).
2. **Bucket 2 — Ask User First:**
   Requires a product, UX, or architectural decision not answered by existing ADRs, or touches a governed contract without prior approval.

**Fulfilling Epistemic Hygiene during Triage:**
The Tech Lead fully satisfies the *Epistemic Hygiene & Investigation First* rule ([`rules/AGENTS.md`](../../rules/AGENTS.md)) for autonomous delegation once it confirms that:
1. The Core files and high-level module entry points exist on disk.
2. Zero unapproved human-gated boundaries ([`rules/ui-change-gate.md`](../../rules/ui-change-gate.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md)) are required.
3. Zero open product, UX, or architectural decisions remain (`Open Decisions = 0`).

The Tech Lead is **not** responsible for proving line-level root causes, tracing private helper call sites, or auditing internal function bodies during triage.
Under [`agents/worker.md`](../../agents/worker.md), that line-level epistemic hygiene belongs strictly to the Worker inside its isolated worktree.

**When to stop reading and delegate (Anti-Micromanagement):**
The moment remaining investigation is purely linear and deterministic (e.g., tracing internal helper line numbers, private subroutine branches, or local call sites inside a known module), the Tech Lead **must stop reading code**, construct the inline Task Brief, and dispatch the Worker.
Do not try to "make the Worker's life easier" by pre-solving local implementation mechanics, auditing every downstream call site, or preemptively smoothing out speed bumps before delegation.
Messy local discovery, edge-case wiring, and test fixture authoring belong to the Worker;
if the Worker genuinely hits an architectural fork or unexpected wall, the 5 Stop Triggers exist to escalate back to the Tech Lead.

**Parallel Wave Dispatch vs. Anticipated Structural Conflicts:**
Do not serialize slices into separate waves merely because they touch independent regions of the same file (such as separate CLI subcommands, separate sections of `README.md`, or separate test cases in a shared test file).
However, sequence Slice B behind Slice A (into the next wave or a linear branch stack) when:
1. Slice B functionally depends on a runtime contract, helper, or module introduced by Slice A.
2. Slice A performs a structural or code-motion refactor (moving, extracting, renaming, rewriting, or changing the signature of shared types/functions that Slice B calls or modifies), where running in parallel would force Worker B to implement against an obsolete layout or call shape and manually re-port its changes during conflict resolution.
3. The backlog item or user explicitly specifies an execution order.

For genuinely independent slices (including those with only incidental, localized file overlap), dispatch up to **3 Bucket 1 slices concurrently** off `main` in the same turn and rely on the **On-Hold in Worktree** lifecycle (`git merge main` inside the Worker's worktree) to resolve minor textual collisions when landing on `main`.
In the same turn (or while Workers run in the background), present the exact, code-grounded questions for Bucket 2 to the user.

---

## Step 2 — Write Grounded Task Briefs

Before spawning a Worker subagent, construct a grounded task brief passed **inline** directly inside the subagent's invocation prompt (for both the Worker in Step 3 and the Cold Verifier in Step 4) rather than written to `<git-common-dir>/rig-briefs/<slug>.md` or disk files (which trigger `.git/` permission prompts and extra file I/O round-trips).
Record the following fields:
- **Base commit SHA** (`git rev-parse HEAD`).
- **Slice scope:**
  - **Core files (Required, $\ge 1$ existing file):**
    Existing repository entry points anchoring the slice (proving the Tech Lead grounded the task in live code).
  - **Suggested files to create (Optional):**
    Candidate paths for new modules or unit test files.
- **Human-gated boundary status:**
  Explicit confirmation that zero unapproved human-gated files ([`rules/ui-change-gate.md`](../../rules/ui-change-gate.md), [`rules/contract-change-gate.md`](../../rules/contract-change-gate.md)) are required, or links to the approved spec/signature.
- **Invariants & acceptance criteria:**
  Citing the governing ADR or spec section.
  State **what** behavior and invariants must hold, not **how** to write the code:
  do not paste implementation code blocks, shell script bodies, or line-by-line edit recipes into the brief.
  When the slice changes the shape of a shared internal type or authorized contract, state that the change must be propagated to all in-repo callers with zero compatibility shims (explicitly authorizing caller fan-out beyond the default file cap if wide propagation is anticipated), without enumerating the call sites yourself.
- **Backlog isolation:**
  Workers must never edit [`docs/backlog.md`](../../docs/backlog.md) inside feature worktrees;
  Workers report any out-of-scope discoveries under `Discovered Follow-Ups (Out of Scope)` (`<file>:<line> — <observation>`), and only the Tech Lead updates [`docs/backlog.md`](../../docs/backlog.md) directly on `main` after a wave is merged.
- **Verification command:**
  Exact test and linter command the Worker must pass.
  When the repository defines path-scoped verification gates for distinct subsystems (for example, frontend vs. backend) and the slice stays strictly inside one subsystem without touching shared contracts or build roots, specify that scoped gate rather than an unrelated full-stack suite.
- **The 5 Stop Triggers** (governed by [`agents/worker.md`](../../agents/worker.md)).

---

## Step 3 — Spawn Isolated Worker Subagents

Spawn one Worker subagent per independent Bucket 1 slice in its own isolated git worktree.
<!-- RIG:IF harness=antigravity,claude -->
Because the harness provides native worktree isolation (such as subagent workspace branching), the Worker renames the initial harness-allocated branch rather than creating a second branch:

```bash
git branch -m <type>/<slug>
```
<!-- RIG:ELSE -->
Because the harness does not provide native worktree isolation, the orchestrator or Worker creates a dedicated linked worktree under `.worktrees/<slug>` on branch `<type>/<slug>`:

```bash
git worktree add .worktrees/<slug> -b <type>/<slug>
```
<!-- RIG:ENDIF -->

<!-- RIG:IF distribution=rig -->
<!-- RIG:IF harness=antigravity -->
Workers operate in execution tier `worker` (subagent tier `{{SUBAGENT_MODEL_WORKER}}` → `{{MODEL_WORKER}}`) governed by [`agents/worker.md`](../../agents/worker.md).
<!-- RIG:ELSE -->
Workers operate in execution tier `worker` (subagent model `{{SUBAGENT_MODEL_WORKER}}`, target `{{MODEL_WORKER}}`, effort `{{EFFORT_WORKER}}`) governed by [`agents/worker.md`](../../agents/worker.md).
<!-- RIG:ENDIF -->
<!-- RIG:ELSE -->
Workers operate in execution tier `worker` (subagent model `{{SUBAGENT_MODEL_WORKER}}`, target `{{MODEL_WORKER}}`, effort `{{EFFORT_WORKER}}`) governed by `./references/worker.md` passed inline in the subagent invocation prompt.
<!-- RIG:ENDIF -->

### Worker Lifecycle & Hold-Until-Merged

Workers follow a strict five-stage lifecycle:
1. **Spawn:**
   Launched in an isolated worktree with a grounded Task Brief.
2. **Implement & Self-Verify:**
   Traces root cause from Core files, writes code and tests, and verifies exit status `0`.
3. **Report:**
   Sends completion message with commit SHA, diff summary, and any `Discovered Follow-Ups (Out of Scope)` (`<file>:<line> — <observation>`) to Tech Lead.
4. **On-Hold in Worktree:**
   The Worker must remain alive and idle in its worktree until its branch is merged into `main`.
   If a subsequent merge collision occurs during `merge-to-main`, the Tech Lead messages this Worker to merge `main` and resolve conflicts in its native context.
5. **Terminate:**
   The Worker is suspended or terminated only after its branch has successfully landed in `main`.

### Worker Stop Triggers & Commit Trailer Contract

Each Worker traces local call sites from the Core files and is governed by the **Five Hard Stop Triggers** (human-gated boundary needed, spec contradiction or architectural fork, unrelated baseline test failure, scope explosion, and two consecutive failed fix attempts) and the **`Unmandated-call:` commit trailer contract** defined canonically in [`agents/worker.md`](../../agents/worker.md).
If any stop trigger fires, the Worker halts immediately in its worktree and reports the exact file, line, and question back to the Tech Lead.

---

## Step 4 — Cold Verifier Subagent (Executor != Verifier)

When a Worker reports completion, the Tech Lead **must not** trust the Worker's summary or review the diff inside the Worker's context.
<!-- RIG:IF distribution=rig -->
<!-- RIG:IF harness=antigravity -->
Spawn a fresh **Verifier** subagent in execution tier `verifier` (subagent tier `{{SUBAGENT_MODEL_VERIFIER}}` → `{{MODEL_VERIFIER}}`) following the exact prompt and checklist in [`agents/verifier.md`](../../agents/verifier.md).
<!-- RIG:ELSE -->
Spawn a fresh **Verifier** subagent in execution tier `verifier` (subagent model `{{SUBAGENT_MODEL_VERIFIER}}`, target `{{MODEL_VERIFIER}}`, effort `{{EFFORT_VERIFIER}}`) following the exact prompt and checklist in [`agents/verifier.md`](../../agents/verifier.md).
<!-- RIG:ENDIF -->
<!-- RIG:ELSE -->
Spawn a fresh **Verifier** subagent in execution tier `verifier` (subagent model `{{SUBAGENT_MODEL_VERIFIER}}`, target `{{MODEL_VERIFIER}}`, effort `{{EFFORT_VERIFIER}}`) following the exact prompt and checklist in `./references/verifier.md` passed inline in the subagent invocation prompt.
<!-- RIG:ENDIF -->
The Verifier must have command execution permissions enabled so it runs `git log`, `git diff`, and the verification command directly in the target worktree.
Instruct the Verifier strictly in prompt not to edit files, stage changes, or create commits.
<!-- RIG:IF distribution=rig -->
On `VERDICT: PASS`, the Cold Verifier runs `rig verify-stamp` directly inside its sandbox (falling back automatically to `${XDG_CACHE_HOME:-~/.cache}/agent-rig/verified/<repo-hash>/<head-sha>.json` when `.git` is mounted read-only), so the Tech Lead never proxy-stamps on the Verifier's behalf.
<!-- RIG:ENDIF -->
Do not act as an execution proxy;
pass the Verifier **only**:
1. The grounded task brief from Step 2 inline in its invocation prompt (base commit SHA, Core files, acceptance criteria, and verification command).
2. The target worktree path.

If the Verifier returns `VERDICT: FAIL`, send the specific `[BLOCKER]` items back to the Worker (up to 1 remediation round) or halt the slice and surface it to the user.

---

## Step 5 — Wave Cadence, Context Circuit Breaker & Follow-Up Discipline

Two execution cadences govern how waves advance once Cold Verifier checks complete:

1. **Default Interactive `/dispatch` (3-Slice Attribution Cap):**
   After at most **3 completed slices** (or any wave with a non-`none` `Unmandated-call:`, Stop Trigger, or live-ops gate), pause before merging and present a concise attribution report to the user before starting another wave.
2. **`Green-Light Auto-Advance` (explicitly opted into by the user or a [`skills/handoff/SKILL.md`](../handoff/SKILL.md) prompt):**
   When executing a grounded (`Open Decisions = 0`) multi-wave plan (typically planned at **~6–7 Gear 2 slices** per session), automatically merge each completed wave via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md) and advance to the next planned wave without pausing **if and only if every slice in the wave satisfies all five green-light conditions**:
   - Cold Verifier returned `VERDICT: PASS` (with zero unresolved blockers);
   - **every commit in the wave carries `Unmandated-call: none`** (zero unmandated behavioral, fallback, or edge-case calls);
   - zero Worker Stop Triggers fired;
   - zero attached live-ops or manual smoke gates require operator execution;
   - zero `live`-severity bugs or regressions were exposed by the wave. **Hard Pause Trigger:**
     If **any** slice in the wave carries a non-`none` `Unmandated-call:` trailer, hits a Stop Trigger, triggers a live-ops gate, or exposes a `live` regression, **halt immediately before `/merge-to-main`** and present the focused attribution report so the user explicitly reviews those exact calls before they land on `main`.
3. **Mid-Run Context Circuit Breaker:**
<!-- RIG:IF harness=antigravity -->
<!-- RIG:IF distribution=rig -->
   Before launching Wave 2 or any subsequent wave in Antigravity, run `rig context` inside the standard sandbox to read the latest `PLANNER_RESPONSE` live token total (`input_tokens + cache_read_tokens`) from `~/.gemini/antigravity/brain/$ANTIGRAVITY_CONVERSATION_ID/.system_generated/logs/transcript.jsonl`.
<!-- RIG:ELSE -->
   Before launching Wave 2 or any subsequent wave in Antigravity, read the latest `PLANNER_RESPONSE` entry's live token total (`input_tokens + cache_read_tokens`) from `~/.gemini/antigravity/brain/$ANTIGRAVITY_CONVERSATION_ID/.system_generated/logs/transcript.jsonl` (directly readable inside the standard sandbox; use only the latest entry, never a sum across turns).
<!-- RIG:ENDIF -->
   If live context exceeds **`250k` tokens** with more planned waves remaining, finish landing the current wave cleanly on `main` and offer [`skills/handoff/SKILL.md`](../handoff/SKILL.md) for the remaining waves rather than degrading into high context;
   when live context is readable and `<= 250k` tokens, do **not** trip the circuit breaker on slice count or routine Verifier `FAIL` remediation relays.
   Fall back to the structural heuristic **only** when live context is unavailable (for example, the live token check exits non-zero or the transcript is unreadable):
   trigger only after `>= 2` **main-session detours** where the Tech Lead itself leaves relay mode to read code, debug merge conflicts, or re-ground requirements directly in its own context (never counting routine Verifier-to-Worker `[BLOCKER]` remediation relays), or after exceeding the planned session scope with unscheduled waves remaining.
<!-- RIG:ELSE -->
   Because this harness does not expose a live in-sandbox token counter, trip the circuit breaker only if the Tech Lead itself has absorbed `>= 2` **main-session detours** (Stop Trigger deep-dives, manual merge-conflict debugging, or mid-run re-grounding where the Tech Lead reads code or logs directly in its own context — never counting routine Verifier-to-Worker `[BLOCKER]` remediation relays) or exceeded the planned ~6–7 slice session scope with more waves remaining;
   when triggered, finish landing the current wave cleanly on `main` and offer [`skills/handoff/SKILL.md`](../handoff/SKILL.md) for the remaining waves rather than degrading into high context.
<!-- RIG:ENDIF -->
4. **Follow-Up Triage & Zero-Silent-Drop Reconciliation:**
   - Recommend an immediate in-session follow-up wave **only** for **`live` bugs or regressions** exposed or introduced by the current wave.
   - Never spin up follow-up waves for `latent` rough edges, `dead in prod` items, or cosmetic nits;
     route them to [`skills/wrap-up/SKILL.md`](../wrap-up/SKILL.md) for subsystem-scoped coalescing or explicit dismissal.
   - Account for **100%** of Worker-reported `Discovered Follow-Ups (Out of Scope)` items in the wave and wrap-up reports (`Fixed in follow-up`, `Coalesced / Queued in docs/backlog.md`, or `Dismissed (<1-line reason>)`) so zero discoveries are silently dropped.

Every wave report (whether paused mid-run or summarized at completion) includes:
- Slices completed (branch names and commit SHAs).
- Cold Verifier verdict and findings.
- Consolidated table of every `Unmandated-call:` trailer across the wave so the user can approve or revert any judgment call in seconds.
- Any `Discovered Follow-Ups (Out of Scope)` (`<file>:<line> — <observation>`) reported by Workers during implementation and their disposition.

Workers remain on hold in their worktrees until each slice is merged into `main` via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md);
only after a slice is committed to `main` is its worktree removed and its Worker subagent terminated.
Once the wave (or final green-light wave) is merged to `main`, the Tech Lead runs [`skills/wrap-up/SKILL.md`](../wrap-up/SKILL.md) (or applies its backlog step directly on `main`) to prune completed slices, promote any `Gated` items they unblocked, and coalesce or dismiss any `Discovered Follow-Ups` in [`docs/backlog.md`](../../docs/backlog.md).

---

## Output Format

Return a wave execution report using this exact structure:

```markdown
## Dispatch Wave Report: Wave <number>

- **Status:** COMPLETE | BLOCKED | PARTIAL
- **Slices Dispatched:** <count>
- **Cold Verifier Verdict:** PASS | FAIL

### Completed Slices
- `<slice-name>`: branch `<type>/<slug>` (`<commit-sha>`) — verified by Cold Verifier

### Bucket 2 & Blocked Slices
- `<slice-name>`: `<file>:<line> — <exact question, architectural fork, or human gate needed>` (or `None`)

### Discovered Follow-Ups (Out of Scope)
- `<file>:<line> — <latent bug, edge case, or follow-up reported by Worker>` (or `None`)

### Consolidated Unmandated Calls
| Slice | Commit | Choice & Rationale | Citation |
| :--- | :--- | :--- | :--- |
| `<slug>` | `<sha>` | <choice — rationale or `none`> | `<file>:<line>` |

### Recommended Next Steps
- Merge verified branches into `main` via `skills/merge-to-main/SKILL.md`.
- Run `skills/wrap-up/SKILL.md` on `main` to prune completed items, re-tier unblocked items, and tier discovered follow-ups in `docs/backlog.md`.
```
