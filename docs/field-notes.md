---
description: Empirical rationale and failure-mode measurements for every mechanism in agent-rig.
---

# Field Notes: Why Each Mechanism Exists

Every guard, skill, and linter in `agent-rig` was created only after a written prompt rule failed in a real session and the failure mode was measured.

---

## 1. Why `dispatch` Splits Triage From Execution (And Why Executor != Verifier)

### Failure Mode A: All-or-Nothing Batch Refusal

In earlier iterations (`autonomous-slice`), autonomous execution was gated on whether an entire multi-slice batch was 100% free of open questions.
In practice, real project backlogs almost always mix three straightforward items with one item that needs a 30-second human decision.
When asked whether the batch qualified for autonomous execution, the model consistently defaulted to caution and recommended running the entire list manually.

**Fix in [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md):**
Triage is now per-item rather than per-batch.
The Tech Lead splits candidates into **Bucket 1 (Dispatch Now)** and **Bucket 2 (Ask User First)**, spawns isolated Worker subagents for Bucket 1 immediately, and asks the concrete Bucket 2 questions while the Workers run in the background.

### Failure Mode B: Single-Context Confirmation Bias

When the same agent context writes a 300-line diff and then "reviews" its own diff before committing, its context window is saturated with the chain-of-thought reasoning that justified its shortcuts.
Self-reviews in the executor's context routinely missed subtle spec drift and omitted `Unmandated-call:` trailers.

**Fix in [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md):**
Both Antigravity (`Workspace: "share"` + dedicated [`agents/worker.md`](../agents/worker.md) and [`agents/verifier.md`](../agents/verifier.md) subagents) and Claude Code (`isolation: "worktree"` + dedicated [`agents/worker.md`](../agents/worker.md) and [`agents/verifier.md`](../agents/verifier.md) subagents) support isolated execution and cold verification contexts.
`dispatch` enforces **Executor != Verifier**:
a fresh Verifier subagent receives *only* the grounded task brief and commit range, running verification commands directly in the worktree without editing files or receiving the Worker's reasoning.

---

## 2. Why Worktree Isolation Uses Both `PreToolUse` and Git Hooks

Written instructions in `AGENTS.md` telling sessions to work in a linked git worktree were occasionally bypassed during quick fixes—either via direct file-edit tool calls in the root checkout or via `sed -i` shell commands.

**Fix:**
1. `hooks/guard-main-checkout-edits.mjs` intercepts file-edit tools before code files are touched in the main checkout and returns the exact worktree setup command, while permitting direct edits to documentation, backlog, and project context files (`docs/`, `README.md`, `AGENTS.md`).
2. `.rig/hooks/pre-commit` enforces that the root checkout only accepts Cold-Verifier-stamped merge commits onto `main` (and the initial commit on an unborn repo), linter-verified doc-only commits, or `.rig/` / vendored harness asset updates, while refusing direct code edits and non-merge code commits.
   The legacy worktree-merge hook ~~`scripts/git-hooks/pre-merge-commit`~~ was replaced by `.rig/hooks/pre-merge-commit`, which enforces the Cold Verifier stamp gate (`rig verify-stamp`) on auto-committing merges onto `main`/`master`.
3. Keeping the root checkout attached to `main` as a merge-only trunk for code allows standard operations (`git pull`, `git status`, `git branch -d`) to work natively without detached-`HEAD` friction, while [`skills/merge-to-main/SKILL.md`](../skills/merge-to-main/SKILL.md) merges into `main` directly in the root checkout.

---

## 3. Why `guard-symlinked-node-modules.mjs` Tracks `cd <dir> &&`

Sharing `node_modules` across worktrees via a symlink (`ln -s ../../node_modules node_modules`) saves gigabytes of disk space and install time.
However, running `npm ci` or `npm install` inside a worktree with a symlinked `node_modules` mutates or wipes the shared root `node_modules` tree, breaking parallel worktrees mid-test.
Furthermore, in stateless shell tools (such as Antigravity's `run_command`, where every command starts at the workspace root), agents run `cd .worktrees/<slug> && npm install` rather than invoking `npm` with `cwd` already inside the worktree.

**Fix in `hooks/guard-symlinked-node-modules.mjs`:**
Parses command chains for leading `cd <dir>` segments as well as `--prefix`, `-C`, `--dir`, and `--cwd` flags across `npm`, `pnpm`, `yarn`, and `bun`, denying the command if the resolved target directory's `node_modules` is a symlink.

---

## 4. Why Documentation Is Enforced as a Directed Graph + One Sentence Per Line

1. **One sentence per line (`scripts/reflow-docs.mjs`):**
   Hard-wrapping paragraphs at 80 columns splits multi-word phrases across line breaks, breaking `grep` / `rg` searches and turning one-word edits into full-paragraph git diffs.
2. **Link & reachability graph (`scripts/check-doc-links.mjs`):**
   Unlinked files under `docs/` become invisible to cold sessions, and unverified backticked file paths rot silently when code is moved.

---

## 5. Why Two-Gear Execution and the `Open Decisions = 0` Boundary Exist

### Failure Mode A: The Double-Read Tax

In earlier dispatch designs, [`rules/AGENTS.md`](../rules/AGENTS.md) applied line-level epistemic rules globally, requiring the Tech Lead to cite exact file and line numbers before proposing a change.
For delegated tasks, this forced the architect tier to mentally solve 85% of the task during triage.
When the isolated Worker subagent spawned in a fresh context, it had to re-read those exact same files from scratch to implement the fix, paying token costs and latency twice.

### Failure Mode B: The "Manager Who Stopped Coding" Syndrome

Attempting to eliminate the Double-Read Tax by enforcing universal subagent delegation for all tasks ($N=1$) produced an opposite failure mode:
the Tech Lead was forbidden from inspecting code deeply, burying the actual code two layers away from the user.
The user was reduced to managing Jira tickets, and models running on lower tiers produced locally optimal diffs that passed tests but degraded overall architectural taste.

### Fix: Two User-Selected Gears & The `Open Decisions = 0` Boundary

`agent-rig` separates execution into two explicit, user-selected operational gears while keeping `Executor != Verifier` invariant across both:
1. **Gear 1 — Interactive Pairing (Default Mode):**
   The main session acts as a Player-Coach, inspecting code deeply with the user and writing diffs directly in a linked worktree.
   Before completing a slice, it spawns a cold Verifier subagent governed by [`agents/verifier.md`](../agents/verifier.md) to audit the diff.
2. **Gear 2 — Autonomous Dispatch ([`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md)):**
   Triggered explicitly by the user (`/dispatch` or backlog sweep).
   The Tech Lead explores only until **`Open Decisions = 0`** (Gate A human gates under `rules/` cleared, Gate B core files and acceptance criteria known).
   The Tech Lead dispatches an isolated Worker subagent governed by [`agents/worker.md`](../agents/worker.md) to trace line-level root causes under five hard stop triggers.

---

## 6. Why Task Briefs Are Passed Inline in Prompts

In earlier iterations, [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md) wrote Task Briefs to `<git-common-dir>/rig-briefs/<slug>.md`.
In practice, agent harnesses guard `.git/` at the tool boundary, triggering manual permission approval prompts on every file write into `.git/`.
Furthermore, every subagent invocation tool natively accepts an invocation prompt string whose complete trajectory is already persisted in the harness session transcript.
Passing grounded Task Briefs directly in the subagent's invocation prompt eliminates redundant disk round-trips and prevents spurious harness permission prompts.

---

## 7. Why `.rig/` Commits Are Permitted Directly on `main`/`master`

Pre-commit hooks originally restricted commits in the root checkout exclusively to verified merge commits and documentation-only changes.
When upstream `agent-rig` changes, initialized repositories receive updated git hooks (`.rig/hooks/`) or updated `--self-contained` asset files.
Blocking `.rig/` commits on `main` forced developers to create a temporary git worktree merely to accept a non-code hook refresh.
Permitting `.rig/`, vendored harness asset (`.gemini/`, `.claude/`, `.codex/`, `.cursor/`), and legacy ~~`scripts/git-hooks/`~~ deletion commits directly on `main`/`master` allows `rig update --repo <dir>` and `rig update --all` to automatically stage and commit repository asset updates on clean trunk checkouts without manual worktree scaffolding.

---

## 8. Why Epistemic Hygiene Is Scoped by Execution Gear Rather Than Overridden in `AGENTS.md`

### Failure Mode: The Two-Rule Collision in Autonomous Triage

In autonomous dispatch triage, agents face a direct conflict between two instructions:
1. **Epistemic Hygiene in [`rules/AGENTS.md`](../rules/AGENTS.md):**
   *"Never speculate about code, configuration, or behavior you have not opened and read."*
2. **Anti-Micromanagement in [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md):**
   *"The moment remaining investigation is purely linear... the Tech Lead must stop reading code, write the Task Brief, and dispatch the Worker."*

When an LLM prepares a task brief that references an internal function or file, it perceives an unresolvable dilemma:
reading the private implementation feels like micromanagement, but delegating without reading feels like speculating about unread code.
Because LLMs are heavily aligned to avoid hallucination, models default to over-investigating—reading thousands of lines of implementation code across multiple waves before dispatching.

### Why Overriding `AGENTS.md` Directly Fails

Attempting to resolve this tension by modifying [`rules/AGENTS.md`](../rules/AGENTS.md) with conditional exceptions (such as *"the Tech Lead does not read internal code"*) introduces two critical failure modes:
1. **Context pollution across subagents:**
   Harness inspection reveals that subagents (`worker`, `verifier`, `research`) unconditionally inherit the repository's `<user_rules>` and `AGENTS.md` in their prompts.
   Adding delegator-specific disclaimers to `AGENTS.md` pollutes the Worker's context with Tech Lead rules, increasing prompt confusion and rule-bleed across subagent tiers.
2. **Degrading Gear 1 Interactive Pairing:**
   In Gear 1 (interactive pairing), the human developer and agent collaborate directly as Player-Coaches.
   Weakening Epistemic Hygiene in `AGENTS.md` risks creating a lazy, aloof partner that refuses to trace call sites or verify root causes alongside the user.

### The Fix: Harmonious Scoping in `dispatch`

Rather than altering the universal engineering rules in [`rules/AGENTS.md`](../rules/AGENTS.md), [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md) explicitly defines how Epistemic Hygiene is *satisfied* during autonomous task triage:
- Confirming that candidate Core files and module boundaries exist on disk, verifying active human-in-the-loop gates (`rules/`), and ensuring `Open Decisions = 0` fully satisfies Epistemic Hygiene for the triage boundary.
- Proving line-level root causes, tracing private subroutine branches, and authoring test fixtures belong strictly to the Worker's Epistemic Hygiene inside its isolated worktree under [`agents/worker.md`](../agents/worker.md).

### The Pipelining Caveat: Sequential Over Interleaved Waves

Attempting to pipeline investigation across waves (investigating Wave 2 code while Wave 1 Workers run in the background) does not save net execution time and actively pollutes the Tech Lead's context window.
If a Wave 1 Worker triggers a Stop Trigger or encounters a merge collision, an orchestrator saturated with Wave 2 code struggles with context fragmentation.
Triage investigation must remain strictly wave-scoped.

---

## 9. Why Global Harnesses Enforce Strict Unrigged Repository Isolation

When a developer works across both rigged and deliberately unrigged repositories on the same machine, any global harness artifact that fires without checking repository state creates a "half-rigged" uncanny valley:
1. Global `PreToolUse` command hooks (`hooks/guard-remote-mutation.mjs` and `hooks/guard-symlinked-node-modules.mjs`) intercept `ssh`, `git push`, or package-manager commands in unrigged projects.
2. Global rule files placed in `~/.claude/rules/` ([`rules/ui-change-gate.md`](../rules/ui-change-gate.md) and [`rules/contract-change-gate.md`](../rules/contract-change-gate.md)) are injected by Claude Code into the system prompt of every project on the machine, telling the agent to use linked git worktrees and `/dispatch` in repositories that do not use `agent-rig`.

**Fix in [`docs/adr/0004-strict-unrigged-repository-isolation.md`](adr/0004-strict-unrigged-repository-isolation.md):**
All four `PreToolUse` guards share canonical rigged-repository detection in `hooks/lib/hook-io.mjs` (`isRiggedRepo`, `isWorktreeRiggedRepo`, and `isDirectoryInRiggedRepo`), immediately allowing commands and edits when the target directory is not inside a rigged repository.
Gate rules are pruned from global `rules/` directories and vendored per rigged repository under `.rig/rules/`, with `rewriteDocLinks` in `bin/rig.mjs` rewriting global skill and subagent links to `.rig/rules/`.

---

## 10. Why `AGENTS.md` Is Profile-Agnostic and Preset Profiles Are Never Copied Into Local Config

When a developer works across multiple machines with different subscription tiers (or when teammates using Antigravity, Claude Code, Codex, and Cursor collaborate on the same rigged repository), two configuration anti-patterns emerged:
1. **Full-copy local config shadowing upstream presets:**
   Copying `templates/profiles.json` into a full local config file on first install meant that when upstream `agent-rig` updated its built-in presets (for example, migrating from `gemini-4-argon` to `gemini-4-neon` or `gpt-6-1-sol` to `gpt-6.2-astra`), machines with an existing local config file remained permanently stuck on stale models.
2. **Cross-machine `AGENTS.md` ping-pong commits:**
   Hydrating concrete profile and model names (`{{RIG_PROFILE}}`, `{{MODEL_*}}`) into the demarcated block of a repository's committed `AGENTS.md` coupled repository git state to whichever machine last ran `rig update --all`.

**Fix in [`docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md`](adr/0005-workflow-only-opinionatedness-and-unified-profiles.md):**
`agent-rig` enforces workflow-only opinionatedness:
the demarcated `AGENTS.md` block is 100% harness-agnostic and profile-agnostic, while concrete model bindings are hydrated into each machine's global harness skills and subagents from the unified `templates/profiles.json` catalog and sparse `~/.config/agent-rig/config.json` overrides (with copy-on-write pinning into `<harness>-custom` only when `rig profile set` is invoked).

---

## 11. Why Secret & IaC Guards Are Thin Ergonomic Bump-Stops (And Why Userland DLP Was Superseded)

### Why the Thin `.rig/deny` Bump-Stop Exists

Cold sessions and isolated Worker subagents debugging authentication or infrastructure failures routinely read `.env`, inspect `~/.ssh/id_*`, or run `sops -d` to stdout before activating [`skills/secure-credential-handoff/SKILL.md`](../skills/secure-credential-handoff/SKILL.md), permanently recording plaintext values in session transcripts.
Two mechanisms from [`docs/adr/0006-configurable-deny-policy-and-secops-guards.md`](adr/0006-configurable-deny-policy-and-secops-guards.md) proved essential and survived intact in [`docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md`](adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md):

1. **`@defaults` inheritance over copy-seeding:**
   Hardcoding un-overridable paths in hook scripts breaks legitimate test fixtures, while copy-seeding dozens of globs into every repository's `.rig/deny` repeats the stale-config drift from Section 10. Seeding `.rig/deny` with a single `@defaults` directive (evaluating `templates/deny.default` top-to-bottom under `.gitignore` last-match-wins precedence) lets repositories inherit upstream updates via `rig update` while supporting `!pattern` exemptions, gitignored `.rig/deny.local`, and blank-slate deletion of `@defaults`.
2. **`$HOME` session-level gating under ADR 0004:**
   Checking only whether a target file resides inside a rigged repository misses `read_file ~/.ssh/id_ed25519` or `cat ~/.aws/credentials` executed from a rigged session.
   Gating `hooks/guard-secret-exposure.mjs` on `isDirectoryInRiggedRepo(cwd) || (targetPath && isDirectoryInRiggedRepo(targetPath, cwd))` blocks rigged sessions from accidentally reading `$HOME` credential stores while preserving [`docs/adr/0004-strict-unrigged-repository-isolation.md`](adr/0004-strict-unrigged-repository-isolation.md) zero-interference inside unrigged repositories.
3. **Plain config-file protection for `.rig/deny`:**
   Just as `hooks/guard-main-checkout-edits.mjs` protects managed `AGENTS.md` blocks, it refuses `edit_file`/`write_file`/`Edit`/`Write` calls targeting `.rig/deny` or `.rig/deny.local` so autonomous agents do not silently edit project configuration to bypass a bump-stop.

### Post-Mortem: Why ADR 0006 Userland DLP Was Superseded by ADR 0007

Implementing [`docs/adr/0006-configurable-deny-policy-and-secops-guards.md`](adr/0006-configurable-deny-policy-and-secops-guards.md) grew `hooks/` to over 5,300 lines of JavaScript (~4,400 lines across userland DLP, 512 KiB content-header sniffing, deep shell pipeline/fd analyzers, shell anti-tamper heuristics, and 16 `@content:*`, `@shell:*`, and `@remote:*` rule switches).
Real-session evaluation revealed three decisive failures:

1. **Self-blocking false positives alongside trivial single-line bypasses:**
   The `@content:private-key` header sniffer blocked `read_file` on `tests/guard-secret-exposure.test.mjs` itself because the test fixture strings matched its `PRIVATE KEY` regex, while any allowed `Makefile` target, test runner (`npm test`), or language runtime (`node -e`, `python3 -c`) bypassed static `PreToolUse` Bash string parsing in a single line.
2. **Risk compensation ("false sense of security"):**
   Framing `agent-rig` with "SecOps", content-header DLP, and shell anti-tamper locks made static argument hooks resemble an OS security boundary (like AppArmor or OPA), encouraging users to run autonomous agents inside the same OS account and filesystem namespace as unlocked production `age`, `ssh`, and cloud credentials—where a fat-tailed leak to stdout is irreversible.
3. **Disproportionate parser maintenance:**
   Maintaining custom CLI flag tables and deep pipeline AST heuristics duplicated capabilities that belong in OS kernel sandboxes (`bwrap`, devcontainers, Landlock/Seatbelt) and native harness permission lists.

**Fix in [`docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md`](adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md):**
`hooks/lib/deny-policy.mjs` is strictly a pure `.gitignore`-style path/glob engine, `hooks/guard-secret-exposure.mjs` (~215 lines) blocks `Read`/`Grep` on denied globs plus only the three high-frequency LLM slips (`cat`/`head`/`tail`/`less`/`more`/`bat` on denied files, bare `sops -d`/`--decrypt`/`decrypt` to terminal stdout, and bare `env`/`printenv`/`export -p`), and `hooks/guard-remote-mutation.mjs` replaces the `@remote:*` CLI analyzers with a compact offline-flag IaC check—while explicitly directing sensitive repositories to OS mount/network sandboxes, SOPS public-key-only `.sops.yaml` authoring, hardware/socket-confirmed keys, and GitOps CI.

---

## 12. Why Interactive Milestone Grounding (`ground`) and Roadmap/Backlog Separation Exist

Auditing three consecutive greenfield milestone sessions (M2, M3, and M4 in a real Java/Python project using `agent-rig`) revealed why [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md) alone left a structural pre-execution gap:

1. **Greenfield milestones dilute [`docs/backlog.md`](backlog.md):**
   In mature repositories, [`docs/backlog.md`](backlog.md) holds concrete, slice-level work items ready for `/dispatch`, whereas greenfield projects accumulate multi-milestone epics (`M1 -> M5`) whose actual scope cannot be locked until earlier milestones exist in code.
   Separating an optional directional `roadmap.md` under `docs/` (scaffolded via `rig init --roadmap` from `templates/docs/roadmap.md`, never dispatched directly) from slice-level [`docs/backlog.md`](backlog.md) restores both files to a single lifecycle.
2. **Pre-dispatch grounding drove 0/9 Worker Stop Triggers—but ad-hoc prompts burned 100k–140k Turn-1 tokens:**
   Across all three audited milestones, 3–6 interactive grounding turns split oversized milestones into 2–4 bounded slices, routed exploratory/live-ops slices to Gear 1, and yielded **9/9 Gear 2 Workers with zero architectural Stop Triggers and 15/15 first-pass Cold Verifier passes**.
   Meanwhile, reading code selectively during grounding surfaced critical live constraints (existing caches, transport debouncing, bundled dependencies) that prose-only planning would miss, while workers still absorbed the ~200k+ edit/test/debug churn (22k–34k main-context tokens per Gear 2 slice vs. ~245k for one Gear 1 slice).
   However, generic opening prompts (*"familiarize yourself with the project"*) triggered unfocused shotgun reads of 46–52 files (+100k–140k tokens) in Turn 1 before scope was even narrowed, and models repeatedly omitted downsides of their own proposed defaults or clung to stale assumptions until challenged.
3. **Same-session vs. split-session handoff depends on context depth and wave horizon:**
   Measured context at Wave 1 dispatch ranged from 176k (M3, finishing 3 waves cleanly at 313k) to 255k (M4, finishing at 320k) and 394k (M2 after an inline Gear 1 slice, finishing at 485k).
   Sessions that committed settled contracts into `docs/adr/` and concrete slices into [`docs/backlog.md`](backlog.md) on `main` before dispatching avoided doc drift and enabled clean cold-session handoffs without translation loss.

**Fix in [`skills/ground/SKILL.md`](../skills/ground/SKILL.md) and `rig init --roadmap`:**
`ground` formalizes interactive 2–4 slice milestone and backlog refinement as an `architect`-tier skill separate from `/dispatch`, requiring deliberate (not shotgun) code grounding, upstream/config-layer boundary checks, anti-anchoring option framing (`Option A` / `Option B` / `Strongest Downside of Option A` / `Reversibility` plus live fact verification), structural Gear 1 vs. Gear 2 routing, direct `main` persistence of ADRs and grounded slices, and an explicit same-session vs. fresh-session handoff choice.

---

## 13. Why Contract Gates Use Observable Boundaries and Check 5 Uses Caller-Default Symmetry

Reviewing a long-lived Java/Spring service evolved across six ADR-driven slices revealed that ~36% of a 2,371-line class consisted of test-only telescoping constructors, optional-dependency `null` guards on unconditionally registered beans, and divergent fallback branches that unit tests exercised instead of the real production paths.
These were not random slips—four interacting `agent-rig` rules made "add an overload / make it nullable / add a fallback" the cheapest compliant edit while making honest caller propagation look risky:

1. **Visibility conflated with contracts:**
   [`rules/contract-change-gate.md`](../rules/contract-change-gate.md) previously gated shapes crossing "module or package boundaries" and told the Cold Verifier to fail any modified "public signature", rewarding additive overloads over updating callers.
2. **Ambiguous scope boundaries and Check 1 mismatch:**
   The universal anti-refactoring clause left caller updates looking like out-of-scope adjacent edits, while Check 1 in [`agents/verifier.md`](../agents/verifier.md) required diffs to stay strictly within Core files and omitted the test/doc exemption from [`agents/worker.md`](../agents/worker.md).
3. **Broken-windows contagion:**
   Once an early slice introduced telescoping constructors and optional bean wiring, subsequent isolated Workers copied that pattern as the "local convention" across sibling classes.
4. **Intent is unverifiable by a light Verifier:**
   Checking whether an optional parameter was "added to avoid updating callers" asks a light Verifier model to guess author intent and risks false positives on healthy dependency-injection defaults (such as `homeDir = os.homedir()` in `bin/rig.mjs`).

**Fix across [`rules/contract-change-gate.md`](../rules/contract-change-gate.md), [`rules/AGENTS.md`](../rules/AGENTS.md), [`agents/worker.md`](../agents/worker.md), [`agents/verifier.md`](../agents/verifier.md), [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md), and [`skills/ground/SKILL.md`](../skills/ground/SKILL.md):**
- **Observable contract boundary & explicit caller propagation:**
  Contracts are defined by external or atomic-deploy observable shapes (wire, persistence, published/independently deployed surfaces, or boundaries explicitly locked in `AGENTS.md`), never language-level visibility alone;
  updating in-repo production and test callers is explicitly in scope, and [`agents/verifier.md`](../agents/verifier.md) Check 1 aligns with [`agents/worker.md`](../agents/worker.md) Stop Trigger #4 (honoring brief-authorized fan-out and the test/doc exemption).
- **Observable default/optionality symmetry (Check 5) + anti-contagion:**
  A default, overload, or optional dependency is legitimate only if production uses that default or absent branch as its real behavior (citing conditional production registration inline) or if required by a governed external boundary or runtime framework (such as ORM/serialization);
  tests may override production defaults, never the reverse, and Workers must never replicate pre-existing shims found in surrounding code.
- **Deliberately deferred per-diff cross-slice checks:**
  Per-diff cross-slice checks (accretion tripwires and Verifier debt radars) were kept out of [`agents/verifier.md`](../agents/verifier.md) so light Verifier models stay focused on single-slice invariants, while periodic cross-slice auditing was deferred until a manual pilot established its signal-to-noise ratio and shaped [`skills/code-audit/SKILL.md`](../skills/code-audit/SKILL.md) (Section 14).

---

## 14. Why Periodic Cross-Slice Code Audits (`/code-audit`) Complement Per-Diff Verifier Check 5

Running a cold manual pilot audit on the same Java/Spring repository from Section 13 (seeded by a constructor reflection ratchet) surfaced legacy and cross-slice rot that per-diff verification cannot see:
104 types with 202 extra test-only constructors, 90 of 102 `ObjectProvider.getIfAvailable()` calls targeting unconditionally registered beans, 11 divergent fallback paths (including an ADR-violating quorum/webhook bypass), 14 logic-bearing convenience constructors, 260+ test call sites constructing impossible configurations, 5 cross-slice duplication clusters, and a latent bug where cloning through a legacy constructor silently reset a new `takeoverCooldown` field.
All 10 cleanup slices landed in six days, bringing both constructor ratchet allowlists to `Set.of()`, alongside a second source-scan ratchet for `getIfAvailable()`.

Three empirical lessons from the pilot and the six-day cleanup shaped [`skills/code-audit/SKILL.md`](../skills/code-audit/SKILL.md):

1. **The displacement effect:**
   Immediately after the constructor ratchets hit zero, the same "production surface only tests use" defect resurfaced in its nearest unguarded shape (test-only method overloads and interface convenience overloads), requiring five piecemeal cleanup branches over four days.
   Audits must sweep neighbouring shapes of a defect class even where no detector fired, and leave behind a mechanical guardrail for the dominant class so each run gets cheaper.
2. **Untrusted lightweight dismissals & uncalibrated severity:**
   `flash_lite` subagents falsely dismissed real findings as "legitimate", and the pilot initially over-labelled a latent bug as live while routing an obvious bug fix into `Needs a decision`.
   Classification fan-out therefore runs in the `verifier` tier rather than `utility`, the `architect` re-verifies findings and spot-checks at least 2–3 dismissals per class, and behavioural findings carry traced `live` / `latent` / `dead in production` labels.
3. **Rule-backed scope and clean git-stamp semantics:**
   Requiring every finding to cite a written rule (routing uncited smells to `Candidate Rules`) prevents generic style nitpicking, while keeping a single `<!-- last-code-audit: YYYY-MM-DD commit=<short-sha> -->` stamp in [`docs/backlog.md`](backlog.md) (advanced only by complete full-ruleset Baseline and Incremental runs, with `wrap-up` suppressing greenfield nags until real merge/commit activity accumulates) avoids mutable post-commit path ledgers that conflict across parallel worktrees or diverge across clones.

---

## 15. Why Conditional Auto-Advance, Unified Gear 2 Sessions, Audit Cooldowns, and Backlog GC Exist

Auditing 20 real sessions across three rigged repositories (`agent-rig`, `tg-cadence`, and `hermaion`) immediately after shipping [`skills/code-audit/SKILL.md`](../skills/code-audit/SKILL.md) revealed five compounding workflow failure modes:

1. **Approval fatigue from ceremonial wave pauses vs. real oversight gaps:**
   Across 69 distinct user turns, 53 (~77%) were boilerplate handoff copy-pastes, bare `"Yes, /merge-to-main and proceed"` confirmations, or manual cross-session merge locks, while zero code defects were caught by human review during execution waves (all 5 real catches came from Cold Verifiers).
   Worse, approval fatigue and unconditional auto-chaining let concrete risks slip past human inspection:
   Workers smuggled public parameter-default, HTTP status, and live retry changes into `Unmandated-call:` trailers with zero hard Stop Triggers fired, `/handoff` unilaterally pre-authorized an ambiguous CLI alias removal, `/doc-audit` silently rewrote a normative ADR clause to match code, and infrastructure changes shipped without live smoke checks.
2. **Unnecessary multi-session fragmentation & 3/3 `.git/MERGE_HEAD` collisions:**
   Every Gear 2 bucket session finished at `96k–163k` tokens (even a 6-wave session), whereas high context occurred only in Gear 1 (`335k–518k`) and audit sessions (`201k–287k`).
   Splitting 5–7 Gear 2 slices across 3–4 concurrent sessions caused root-checkout `.git/MERGE_HEAD` collisions in 3 out of 3 repositories and caused a stale static `Concurrent-Session Boundary` to introduce a live guard bypass once sibling buckets had already landed.
3. **Self-amplifying hygiene treadmills & same-day audit re-triggers:**
   Stamping `last-code-audit` before cleanup ran—combined with promoting 100% of mixed `Remainder` items and bug-specific `Candidate Rules`, plus spawning follow-up waves for `latent`/`dead` trivia—generated 9–16 merges in a single day across all four audit cycles, tripping `wrap-up`'s 8-merge threshold at `0d` and leaving backlogs longer after cleanup than before.
4. **Append-only backlog inflow without a dismissal or coalescing exit ramp:**
   Because [`agents/worker.md`](../agents/worker.md) had no materiality bar for `Discovered Follow-Ups (Out of Scope)` and [`skills/wrap-up/SKILL.md`](../skills/wrap-up/SKILL.md) routed every discovery into [`docs/backlog.md`](backlog.md) without a `Dismiss` or subsystem-coalescing rule, roughly 60% of Worker discoveries were cosmetic trivia that threatened to flood the backlog.
5. **Systemic Antigravity `.git/` read-only sandbox churn:**
   Because [`skills/merge-to-main/SKILL.md`](../skills/merge-to-main/SKILL.md) and [`agents/worker.md`](../agents/worker.md) lacked Antigravity's `BypassSandbox: true` git-write directive, sessions burned over 100 wasted `EROFS` retries and split inconsistently between direct Worker commits and Tech Lead proxy commits.

**Fix across [`skills/code-audit/SKILL.md`](../skills/code-audit/SKILL.md), [`skills/handoff/SKILL.md`](../skills/handoff/SKILL.md), [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md), [`skills/wrap-up/SKILL.md`](../skills/wrap-up/SKILL.md), [`skills/merge-to-main/SKILL.md`](../skills/merge-to-main/SKILL.md), [`skills/doc-audit/SKILL.md`](../skills/doc-audit/SKILL.md), [`skills/ground/SKILL.md`](../skills/ground/SKILL.md), [`agents/worker.md`](../agents/worker.md), and [`agents/verifier.md`](../agents/verifier.md):**
- **Built-in execution plan & immediate handoff in `code-audit`, defaulting to 1 unified Gear 2 session (~6–7 slices):**
  [`skills/code-audit/SKILL.md`](../skills/code-audit/SKILL.md) now applies a 3-point Candidate Rule promotion filter (requiring $\ge 2$ occurrences and reporting extra cleanup slices upfront), splits `Remainder` into *Deferred Valid Debt* (1–2 consolidated items) vs. *Low-Value Noise* (default: dismiss), surfaces `Open Decisions & Gate Clearances` explicitly, and emits ready-to-paste execution handoff prompt(s) immediately after committing on `main`.
- **Conditional `Green-Light Auto-Advance` + hardened Cold Verifier Check 2:**
  [`skills/handoff/SKILL.md`](../skills/handoff/SKILL.md) and [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md) auto-merge and advance across planned waves only when every slice passes with `VERDICT: PASS`, `Unmandated-call: none`, zero Stop Triggers, zero `live` regressions, and no attached `Live-Ops / Smoke Gate`, pausing hard before merge on any non-`none` `Unmandated-call:` and tripping the mid-run context circuit breaker only on live context `> 250k` tokens (via `rig context`, falling back to `>= 2` main-session detours excluding routine Verifier remediation relays only when live tokens are unavailable)—while [`agents/verifier.md`](../agents/verifier.md) fails any attempt to smuggle public defaults, status codes, or retry semantics into trailers or drop brief requirements into follow-ups.
- **Anti-treadmill cooldown & backlog garbage collection:**
  [`skills/wrap-up/SKILL.md`](../skills/wrap-up/SKILL.md) requires `>= 12` merges AND `>= 7` days (or `>= 25` merges / `>= 30` days with code commits, reporting `COOLING DOWN` during days `0–6`), enforces a `Dismiss` / per-subsystem-coalesce / new-item filter with 100% follow-up reconciliation, [`agents/worker.md`](../agents/worker.md) raises the follow-up materiality bar, and [`skills/doc-audit/SKILL.md`](../skills/doc-audit/SKILL.md) enforces hard escalation on ADR-vs-code contradictions plus active backlog consolidation and pruning.
- **Clean Antigravity `.git/` writes & `MERGE_HEAD` backoff:**
  [`agents/worker.md`](../agents/worker.md) and [`skills/merge-to-main/SKILL.md`](../skills/merge-to-main/SKILL.md) explicitly use `BypassSandbox: true` for git writes under Antigravity (keeping builds and tests sandboxed), and [`skills/merge-to-main/SKILL.md`](../skills/merge-to-main/SKILL.md) performs 1–2 bounded 30s backoff waits on concurrent `.git/MERGE_HEAD` locks before escalating.
