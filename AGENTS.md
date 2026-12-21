<!-- AGENT-RIG:START -->
<!-- Managed by `rig init` / `rig update`. Do not edit between AGENT-RIG:START and AGENT-RIG:END. -->
# Universal Agentic Engineering Rules (`agent-rig`)

## Epistemic Hygiene & Investigation First

Never speculate about code, configuration, or behavior you have not opened and read.
During direct interactive pairing, state the root cause and cite the exact file and line that proves it before proposing or executing a fix.
When preparing tasks for autonomous delegation, ground requirements against live core files and existing ADRs until zero open product, UX, or architectural decisions remain before writing a task brief.
If a requirement has genuine ambiguity that changes data structures, governed contracts ([`rules/contract-change-gate.md`](rules/contract-change-gate.md)), runtime schemas, or user-visible behavior, stop and ask a brief, direct question before writing code.
When implementing a non-obvious domain invariant or ADR decision in code, add a concise comment next to the code citing the governing doc or ADR during implementation.
Do not gold-plate, add speculative abstractions, or refactor code your change does not require.
Code your change *does* require is in scope:
callers of signatures you changed, and tests or fixtures that construct changed types.
Update them directly;
never add compatibility shims (overloads, telescoping or defaulted constructors, optional parameters, or adapters) for in-repo callers.
A default, overload, or optional dependency is legitimate only if production uses that default or absent branch as its real behavior (with an inline comment citing the conditional registration when a collaborator can be omitted in production), or if it is required by a governed external boundary or runtime framework;
tests may override production defaults, but production must never be the only caller supplying what tests leave defaulted.
Test convenience lives in test fixtures and builders, never in test-only production constructors, branches, or fallback re-implementations.

---

## Session-Per-Worktree Isolation

By default, parallel agent sessions never share a working tree:

1. **Root checkout stays attached to `main` as a merge-only trunk for code** and code files are never edited directly.
   Documentation, backlog, and project context files (`docs/`, `README.md`, `AGENTS.md`) may be edited and committed directly on `main`, guarded by automated doc linters in `.rig/hooks/pre-commit`.
   `hooks/guard-main-checkout-edits.mjs` blocks direct code edits and edits to the demarcated agent-rig block in `AGENTS.md`, and `.rig/hooks/pre-commit` (along with `.rig/hooks/pre-merge-commit`) ensures only Cold-Verifier-stamped merge commits, verified doc-only commits, or `.rig/` / vendored harness asset updates land on `main`.
   Standard operations (`git pull`, `git status`) work natively in the root checkout.
2. **Work happens in a linked git worktree** on a `<type>/<slug>` branch (`feature/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`):
   - When dispatching subagents, spawn each Worker in an isolated worktree using the harness's native worktree-isolation option (or create a worktree under `.worktrees/<slug>`).
   - When working directly in a session, enter a linked worktree via the harness's native worktree tool or `git worktree add .worktrees/<slug> -b <type>/<slug>` before editing any file.
   - If the repository has a `node_modules` directory at the root, symlink it into the worktree (`ln -s ../../node_modules node_modules`) unless the branch modifies dependencies.
     `hooks/guard-symlinked-node-modules.mjs` blocks `npm`/`pnpm`/`yarn`/`bun` installs against a symlinked `node_modules`.
3. **Merging to `main` happens only when requested by the user**:
   - **Local single-developer workflow:**
     Merges verified worktree branches in the attached root checkout via [`skills/merge-to-main/SKILL.md`](skills/merge-to-main/SKILL.md).
   - **Multi-developer / team Pull Request workflow:**
     Still develops and verifies every slice inside an isolated linked worktree (`<type>/<slug>`) and runs the Cold Verifier ([`agents/verifier.md`](agents/verifier.md)).
     When authorized by the user, push the worktree branch to the remote to open a Pull Request verified by CI (`rig-verify.yml`, seeded from templates/ci/rig-verify.yml) before merging into `main`.
     After merge, the root checkout runs `git pull` and removes the linked worktree.

---

## Two-Gear Execution Model & `Executor != Verifier`

Work is structured into two explicit, user-selected operational gears while preserving `Executor != Verifier` and session-per-worktree isolation across both gears:

1. **Gear 1 — Interactive Pairing (Default Mode):**
   The main session operates as a hands-on **Player-Coach** in the `architect` tier.
   It reads code deeply alongside the user, co-designs domain contracts, algorithms, and interfaces, edits files directly inside a linked git worktree, and commits with `Unmandated-call:` trailers.
   Before declaring a slice complete or merging to `main`, it must spawn a fresh **Verifier** subagent governed by [`agents/verifier.md`](agents/verifier.md) with command execution enabled to run the verification gate live in the worktree without editing files.
2. **Gear 2 — Autonomous Dispatch ([`skills/dispatch/SKILL.md`](skills/dispatch/SKILL.md)):**
   Invoked explicitly when the user requests `/dispatch`, "sweep the backlog", or runs a multi-slice implementation plan.
   The main session operates as a **Tech Lead Orchestrator**:
   it grounds candidate items only until the `Open Decisions = 0` boundary, partitions tasks into **Bucket 1 (Dispatch Now)** and **Bucket 2 (Ask User First)**, dispatches isolated **Worker** subagents governed by [`agents/worker.md`](agents/worker.md) in linked worktrees, and audits each completed Worker branch with a fresh **Verifier** subagent.
   The Tech Lead must stop investigating as soon as high-level ambiguity is cleared rather than pre-solving local implementation details or writing code in Task Briefs, must verify a clean `main` working tree before spawning subagents, must dispatch independent slices concurrently while sequencing slices that have functional dependencies or anticipated structural/code-motion conflicts, and updates the backlog (`docs/`) directly on `main` after a wave is merged rather than delegating backlog edits to Workers.

### Verification Hygiene & Delta Scoping

1. **Skip redundant re-verification on byte-for-byte identical stamped trees:**
   Never re-run test suites on a tree that is byte-for-byte identical to a commit already stamped by a Cold Verifier (for example, a zero-delta [`skills/merge-to-main/SKILL.md`](skills/merge-to-main/SKILL.md) merge where `main` is already an ancestor of the stamped branch tip).
   This never exempts the Cold Verifier from running live verification on unstamped Executor changes (`Executor != Verifier`).
2. **Verify only the delta since the last verified commit & proactively maintain scoped gates:**
   Scope Cold Verifier audits and test runs to `<verify-base>..HEAD`, where `<verify-base>` is the most recent Cold-Verifier-stamped ancestor (at worst `main` / the last verified merge, at best the previous stamped commit on the branch).
   When initializing a multi-stack repository or introducing a new independent subsystem (such as adding a `frontend/` alongside a backend or a separate workspace package), proactively define and maintain path-scoped verification gates alongside the full gate in `AGENTS.md` (mapping each subsystem path to its targeted test/build command and stating which shared contracts, build roots, or cross-cutting config files require the full gate) so Workers and Verifiers run only the gates covering touched subsystems.
3. **Never ingest raw test output into the main `architect` session:**
   When the main `architect` session needs to run a test suite (such as Gear 1 local checks or a true 3-way `merge-to-main`), either delegate the run to a subagent (`verifier` / `utility`) or redirect stdout/stderr to a scratch log file and read only the exit status plus a bounded failure tail on non-zero exit.
   This restriction applies strictly to the main `architect` session and does **not** apply to isolated `worker` or `verifier` subagents, which must run verification commands directly in their worktree and inspect failure output directly on non-zero exit.

### Human-Gated Boundaries (UI & Domain Contracts)

Autonomous subagents may not mutate visual layouts or system contracts without prior human authorization:
- **UI & Interaction Boundary:**
  Governed by [`rules/ui-change-gate.md`](rules/ui-change-gate.md).
- **Domain & Schema Contract Boundary:**
  Governed by [`rules/contract-change-gate.md`](rules/contract-change-gate.md).

### Execution Tiers & Subagent Model Selection

Work is structured across four canonical execution tiers whose active model and effort bindings are configured per harness via `rig profile` (and hydrated into your harness's active skills and subagent definitions):
- **`architect`**: Main session / Tech Lead, interactive milestone and backlog grounding ([`skills/ground/SKILL.md`](skills/ground/SKILL.md)), fresh-session handoff ([`skills/handoff/SKILL.md`](skills/handoff/SKILL.md)), triage, backlog management, doc auditing ([`skills/doc-audit/SKILL.md`](skills/doc-audit/SKILL.md)), code auditing ([`skills/code-audit/SKILL.md`](skills/code-audit/SKILL.md)), repo onboarding ([`skills/rig-onboard/SKILL.md`](skills/rig-onboard/SKILL.md)), session wrap-up ([`skills/wrap-up/SKILL.md`](skills/wrap-up/SKILL.md)), ADR authoring, and handling Worker stop triggers.
- **`worker`**: Isolated implementation subagents running in linked worktrees governed by [`agents/worker.md`](agents/worker.md).
- **`verifier`**: Cold audit subagent governed by [`agents/verifier.md`](agents/verifier.md).
- **`utility`**: Fast mechanical procedures ([`skills/merge-to-main/SKILL.md`](skills/merge-to-main/SKILL.md), [`skills/rig-update/SKILL.md`](skills/rig-update/SKILL.md), [`skills/secure-credential-handoff/SKILL.md`](skills/secure-credential-handoff/SKILL.md)) and targeted read-only research subagents.
  Whenever launching a subagent, explicitly pass the tier's resolved subagent model selector from the hydrated subagent definition or skill instructions (or query `rig model resolve <role>`) rather than defaulting to `inherit`.

---

## CLI Entry Points (`rig`)

Agents can discover and run core `rig` CLI commands directly across sessions and worktrees:
- `rig status [<target-dir>]` — inspect repository rig configuration, active hooks, and installed skills.
- `rig check-docs [<target-dir>] [--fix]` — verify internal Markdown link resolution, heading anchors, and doc reachability (pass `--fix` to refresh managed documentation index blocks).
- `rig reflow-docs [<target-dir>] [--check]` — enforce or verify one-sentence-per-line Markdown formatting.
- `rig attach [<target-dir>]` — configure `core.hooksPath .rig/hooks`, attach `main` in the root checkout, and register a cloned repository without creating scaffolding worktrees.
- `rig verify-stamp [<target-dir>]` — record a Cold Verifier pass stamp (`<git-common-dir>/rig/verified/<head-sha>.json`, with automatic fallback to `${XDG_CACHE_HOME:-~/.cache}/agent-rig/verified/` when `.git` is mounted read-only) on a clean non-`main` branch before merging.
- `rig context [--conversation-id <id>] [--json]` — read the live session context token count (`input_tokens + cache_read_tokens`) from the latest `PLANNER_RESPONSE` entry in the active Antigravity transcript, exiting non-zero when unavailable so skills fall back cleanly.
- `rig allow remote <host> [--ttl <duration> | --permanent]` — temporarily allowlist a remote host in `<git-common-dir>/rig/allowed-remotes.json` (default `24h`, shared across worktrees; use `--list`, `--revoke <host>`, or `--clear` to inspect or revoke, or annotate exact `Host` stanzas in `~/.ssh/config` with `# agent-rig: allow` as a permanent manual fallback).
- `rig update [--all] [--repo <target-dir>]` — refresh global harness plugins, check initialized repositories for pending updates, or selectively update clean repositories ([`skills/rig-update/SKILL.md`](skills/rig-update/SKILL.md)).
- `rig eject [<target-dir>]` — cleanly remove `.rig/` and unset `core.hooksPath` while preserving `AGENTS.md` and `docs/`.

---

## Commit Discipline & Attribution Trailers

- Use Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `docs: ...`, `test: ...`, `chore: ...`).
- Keep commits atomic: one logical slice per commit, with tests passing before commit.
- On delegated or autonomous slices, record `Unmandated-call: <choice> — <rationale> (<file>:<line>)` (or `Unmandated-call: none`) on every commit per the canonical trailer rules, positive/negative examples, and Stop Trigger #2 boundary in [`agents/worker.md`](agents/worker.md).

---

## Documentation Graph Rules

Every Markdown file in a rigged repository follows two mechanical invariants enforced by `scripts/check-doc-links.mjs` and `scripts/reflow-docs.mjs` plus one authority hierarchy:

1. **One sentence per line:**
   Do not hard-wrap mid-sentence or put multiple sentences on one line.
2. **Resolved, reachable link graph:**
   - Every relative link and `#fragment` heading anchor must resolve.
   - Cross-references to repo docs must use standard Markdown links, never wiki-style brackets, wildcard globs, or bare backticked doc paths.
   - Every file under `docs/` must be reachable from `AGENTS.md`, `CLAUDE.md`, a `SKILL.md` file under `skills/`, or a rule file under `rules/`.
   - Every backticked repo path (`src/...`, `scripts/...`, `bin/...`, `hooks/...`, `skills/...`, `agents/...`) must exist on disk or be struck through (`~~\`scripts/removed.mjs\`~~`) when documenting a deletion.
3. **Truth & authority hierarchy (`docs/` >> code >> `README.md`):**
   - Normative intent flows from `docs/` (with ADRs under `docs/adr/` as the primary authority for architectural decisions, contracts, schemas, invariants, and rejected alternatives) >> live code (truth for current runtime behavior) >> `README.md` (human overview).
   - `AGENTS.md` `# Project Context` owns operational facts (build/test commands, environment caveats, concise guardrails) and links *inward* to `docs/`;
     `README.md`, slice-level backlog docs, and any optional directional `roadmap.md` under `docs/` likewise link *inward* to `docs/adr/`, and an ADR must never depend on `README.md`, the backlog, or a roadmap for normative details.
   - Keep `docs/` work-tracking lifecycles separate:
     an optional `roadmap.md` under `docs/` holds directional multi-milestone epics (edited directly on `main` by humans or interactive planning sessions, never dispatched directly), while the repository backlog holds concrete slice-level work items ready for execution or blocked on one concrete condition or decision (use [`skills/ground/SKILL.md`](skills/ground/SKILL.md) to turn a milestone into grounded slices).
   - When live code and `docs/` disagree, treat it as explicit drift to resolve (fix the code or update/supersede the doc) rather than treating `README.md` as normative or letting `AGENTS.md` outgrow `docs/adr/`.
<!-- AGENT-RIG:END -->

<!-- AGENT-RIG:DOCS:START -->
<!-- Managed by `rig update` / `rig check-docs`. Do not edit between AGENT-RIG:DOCS:START and AGENT-RIG:DOCS:END. -->
## Documentation Index

- [`docs/backlog.md`](docs/backlog.md) — Backlog (`agent-rig`) — Actionability-tiered backlog of upcoming, gated, decision-needed, and unsanctioned work for agent-rig.
- [`docs/field-notes.md`](docs/field-notes.md) — Field Notes: Why Each Mechanism Exists — Empirical rationale and failure-mode measurements for every mechanism in agent-rig.
- [`docs/adr/0001-record-architecture-decisions.md`](docs/adr/0001-record-architecture-decisions.md) — ADR 0001: Record Architecture Decisions and Dual-Protocol Hook Architecture — Record architectural decisions in docs/adr/ and separate hook payload schema from harness identity.
- [`docs/adr/0002-two-gear-execution-and-worker-subagent.md`](docs/adr/0002-two-gear-execution-and-worker-subagent.md) — ADR 0002: Two-Gear Execution Model and Isolated Worker Subagent — Two-gear execution model separating interactive pairing from autonomous dispatch with isolated worker subagents.
- [`docs/adr/0003-conditional-markdown-hydration-and-marketplace-bundling.md`](docs/adr/0003-conditional-markdown-hydration-and-marketplace-bundling.md) — ADR 0003: Conditional Markdown Hydration and Standalone Marketplace Bundling — HTML-comment conditional hydration in canonical Markdown files and zero-maintenance standalone skill bundling under PolyForm Shield.
- [`docs/adr/0004-strict-unrigged-repository-isolation.md`](docs/adr/0004-strict-unrigged-repository-isolation.md) — ADR 0004: Strict Unrigged Repository Isolation — Binary rigged-or-unrigged repository boundary eliminating global hook, rule, and skill leakage into unrigged repositories.
- [`docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md`](docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md) — ADR 0005: Workflow-Only Opinionatedness, Unified Profile Presets, and Three-Mode Repository Adoption — Decouple committed repository rules from machine-specific model profiles, unify built-in presets in templates/profiles.json, and formalize the three repository adoption modes.
- [`docs/adr/0006-configurable-deny-policy-and-secops-guards.md`](docs/adr/0006-configurable-deny-policy-and-secops-guards.md) — ADR 0006: Configurable `.rig/deny` Policy, Secret-Exposure Guard, and IaC Remote Guards (Superseded by ADR 0007) — Configurable .rig/deny policy with @defaults inheritance, mechanical secret-exposure guard, shared pipeline-aware shell parser, and IaC/remote orchestration guards.
- [`docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md`](docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md) — ADR 0007: Thin Ergonomic Bump-Stops Over Userland DLP and Security Theater — Replace deep userland DLP, content sniffing, and CLI flag analyzers with ~200-line typo bump-stops and pure .gitignore-style .rig/deny globs while deferring real isolation to OS and cryptographic boundaries.
<!-- AGENT-RIG:DOCS:END -->

# Project Context (`agent-rig`)

`agent-rig` is a subagent-first, platform-agnostic agentic workflow rig providing multi-protocol `PreToolUse` guards, Triage/Worker/Verifier task dispatch, git worktree isolation locks, and documentation graph linters.

- **Test and verification gate** — `npm test` (runs `node --test tests/*.test.mjs`, `scripts/check-doc-links.mjs`, and `scripts/reflow-docs.mjs --check`)
- **CLI entry point** — `bin/rig.mjs` (`rig install`, `rig update`, `rig profile`, `rig model resolve`, `rig init`, `rig attach`, `rig hook pre-commit`, `rig allow`, `rig verify-stamp`, `rig context`, `rig check-docs`, `rig reflow-docs`, `rig status`, `rig eject`)
- **Architecture and empirical rationale** — [`docs/field-notes.md`](docs/field-notes.md), [`docs/adr/0001-record-architecture-decisions.md`](docs/adr/0001-record-architecture-decisions.md), and [`docs/adr/0002-two-gear-execution-and-worker-subagent.md`](docs/adr/0002-two-gear-execution-and-worker-subagent.md)
- **Active backlog** — [`docs/backlog.md`](docs/backlog.md)
- **Self-update cadence (deliberately unattached)** — Keep `agent-rig` unregistered from `state.json` (`initializedRepos`) so self-updates stay explicit;
  after merging changes into `main`, run `rig update --repo .` (syncs global harness assets and re-hydrates `AGENTS.md` from [`rules/AGENTS.md`](rules/AGENTS.md) if needed), then push `main`, running `rig update --all` afterward only when requested by the user.
- **Code and test hygiene guardrails:**
  - Always call `lstatSync` (never `statSync`) before checking `.isSymbolicLink()`.
  - Parse CLI positionals in `bin/rig.mjs` through a shared option-aware helper (never raw `args.find`), and traverse shell segments across `hooks/guard-*.mjs` through shared `hooks/lib/shell-parser.mjs` helpers with `~` expansion and scoped `(...)` subshell `cwd`.
  - Restrict helper duplication under `scripts/` strictly to standalone-vendored linters (`scripts/check-doc-links.mjs`, `scripts/reflow-docs.mjs`), and require at least one stdin-to-stdout subprocess test per harness schema for every `hooks/guard-*.mjs` script.

---

## Rules, Subagents & Skills Index

- **Universal Engineering Rules** — [`rules/AGENTS.md`](rules/AGENTS.md)
- **Human-in-the-Loop UI Gate** — [`rules/ui-change-gate.md`](rules/ui-change-gate.md)
- **Human-in-the-Loop Contract Gate** — [`rules/contract-change-gate.md`](rules/contract-change-gate.md)
- **Isolated Worker Subagent** — [`agents/worker.md`](agents/worker.md)
- **Cold Verifier Subagent** — [`agents/verifier.md`](agents/verifier.md)
- **Skills (`skills/`):**
  - [`skills/ground/SKILL.md`](skills/ground/SKILL.md) — Interactive 2–4 slice milestone and backlog grounding (`Open Decisions = 0`, anti-anchoring trade-off framing, structural Gear 1 vs. Gear 2 routing, and clean handoff to `dispatch`)
  - [`skills/handoff/SKILL.md`](skills/handoff/SKILL.md) — Clean-trunk fresh-session handoff flushing settled decisions and rejected alternatives to `main` and emitting a lean, pointer-first starter prompt for Gear 2, Gear 1, or cross-repo targets
  - [`skills/dispatch/SKILL.md`](skills/dispatch/SKILL.md) — Triage → Isolated Worker → Cold Verifier execution pipeline
  - [`skills/wrap-up/SKILL.md`](skills/wrap-up/SKILL.md) — End-of-session checkpoint, direct backlog tiering, passive drift reconciliation, and `doc-audit` / `code-audit` freshness checks
  - [`skills/doc-audit/SKILL.md`](skills/doc-audit/SKILL.md) — Token-budget, duplication, and code-grounding audit for Markdown docs and [`docs/backlog.md`](docs/backlog.md)
  - [`skills/code-audit/SKILL.md`](skills/code-audit/SKILL.md) — Cold-session, read-only cross-slice code audit against written rules proposing mechanical guardrails and dispatchable cleanup slices
  - [`skills/rig-onboard/SKILL.md`](skills/rig-onboard/SKILL.md) — Legacy repository onboarding workflow eliminating dual-convention state
  - [`skills/rig-update/SKILL.md`](skills/rig-update/SKILL.md) — Global harness and clean-trunk repository asset update and verification procedure
  - [`skills/merge-to-main/SKILL.md`](skills/merge-to-main/SKILL.md) — Safe worktree-to-`main` merge procedure in the root checkout
  - [`skills/secure-credential-handoff/SKILL.md`](skills/secure-credential-handoff/SKILL.md) — Mode-`0600` secret handoff for non-interactive shell calls
