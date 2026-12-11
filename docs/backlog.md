---
description: Actionability-tiered backlog of upcoming, gated, decision-needed, and unsanctioned work for agent-rig.
---

# Backlog (`agent-rig`)

<!-- last-doc-audit: 2026-12-06 commit=8d58108 -->
<!-- Authoring rule: Check docs/adr/ for prior rejections and verify against live code (using a read-only utility research subagent if outside current session context) before inserting any item directly into its actionability tier below. -->

## Do next
<!-- High-leverage, unblocked, spec-complete items ready for immediate execution or dispatch (Open Decisions = 0, identified Core files, and verification command). -->

- None currently queued.

## Ready, unblocked
<!-- Clear scope, identified Core files, and unambiguous acceptance criteria (Open Decisions = 0); can be picked up by a Worker subagent at any time without human input. -->

- **Forward `homeDir` through `initRepo` to `resolveProfile` and isolate remaining `homeDir` test calls:**
  In `bin/rig.mjs`, `initRepo` invokes `resolveProfile` without forwarding `homeDir`, so callers passing an explicit `homeDir` still fall back to `os.homedir()` for profile resolution unless `process.env.HOME` is overridden.
  Additionally, `updateRepo` in `tests/docsIndexCollectionsAndDescriptions.test.mjs` and `checkRepoPendingUpdates` in `tests/guard-secret-exposure.test.mjs` omit `homeDir`.
  Forward `homeDir` to `resolveProfile` in `initRepo` (`bin/rig.mjs`) and pass explicit temporary `homeDir` directories in both test files.
  Core files: `bin/rig.mjs`, `tests/docsIndexCollectionsAndDescriptions.test.mjs`, `tests/guard-secret-exposure.test.mjs`.
  Verification: `npm test`.

- **Avoid reporting unchanged hydrated Markdown files in `updateRepo`'s `copied` array:**
  In `bin/rig.mjs`, `updateRepo` calls `copyOrHydrateDir` and `writeHydratedFile`, which unconditionally push hydrated `.md` files (`skills/`, `agents/`, `rules/`) into `copied` even when the destination file is already byte-for-byte identical on disk (unlike `copyFileSafe`, which pushes unchanged files to `skipped`).
  Compare hydrated output against existing destination contents before writing so direct `updateRepo()` calls on already up-to-date self-contained repositories classify unchanged files under `skipped` rather than `copied`.
  Core files: `bin/rig.mjs`, `tests/cli.test.mjs`.
  Verification: `npm test`.

## Gated on an in-flight milestone
<!-- Clear scope, but blocked until a named feature or refactor lands; must state the exact unblocking condition. -->

- None currently queued.

## Needs a decision
<!-- Blocked on an explicit product, UX, or architectural question; must state the concrete question to ask the user. -->

- **Standalone compiled CLI binary vs. Node runtime dependency:**
  `agent-rig` currently executes via Node.js scripts (`bin/rig.mjs`, harness hooks, and repository scripts) driven by shebangs and runtime wrappers.
  In environments where Node is managed in user-space versions (such as NVM or fnm) without global symlinks on system `PATH`, non-interactive subshells and harness runners fail to resolve `node`.
  Compiling `rig` into a standalone, single-executable binary (in Go, Rust, or via Node SEA / `bun build --compile`) would eliminate host runtime dependencies and shebang resolution fragility.
  Key trade-offs and open questions:
  distribution complexity requires cross-compilation CI pipelines and platform release archives instead of the current lightweight `git pull && rig update` model;
  development velocity favors script-based hooks that allow immediate local edits without compilation steps;
  the threshold for adopting this is whether multi-machine environment heterogeneity or external distribution warrants maintaining a release matrix.

- **Decoupling repository documentation linters from Node in non-Node projects:**
  `rig init --self-contained` vendors `scripts/check-doc-links.mjs` and `scripts/reflow-docs.mjs` into `.rig/scripts/`, while `.rig/hooks/pre-commit` (`rig hook pre-commit`) and `rig check-docs` / `rig reflow-docs` execute those `.mjs` scripts to enforce doc graph invariants.
  In non-JavaScript projects (such as Go, Rust, or Python services), this introduces a Node.js runtime requirement exclusively for documentation checking.
  Key trade-offs and open questions:
  whether target repositories should vendor standalone POSIX shell / compiled linters, or delegate `rig check-docs` to the developer's globally installed `rig` CLI;
  how external contributors and headless CI runners in non-Node repositories run doc verification if verification delegates to the host `rig` CLI;
  whether doc link checking and reflow formatting can be implemented in portable POSIX shell / awk or distributed as tiny static utility binaries.

- **Deterministic Gear 2 orchestrator subcommand (`rig dispatch`) invoked transitively from Gear 1:**
  Under [`docs/adr/0002-two-gear-execution-and-worker-subagent.md`](adr/0002-two-gear-execution-and-worker-subagent.md), Gear 2 autonomous wave execution ([`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md)) currently relies on the host harness's prompt-driven subagent tools to enforce the `Triage -> Worktree -> Worker -> Cold Verifier -> Merge Gate` state machine, the five hard stop triggers in [`agents/worker.md`](../agents/worker.md), and read-only Cold Verifier isolation in [`agents/verifier.md`](../agents/verifier.md).
  Moving the Gear 2 state machine into a native `rig` CLI orchestrator subcommand (`bin/rig.mjs`) would allow the interactive Gear 1 session to stay inside the developer's preferred host harness (Antigravity, Claude Code, Cursor, or Codex) and invoke Gear 2 transitively as a deterministic tool.
  `rig` would manage worktree creation, bind Worker `cwd` roots, enforce modified-file-count caps (Stop Trigger #4) and consecutive test-failure limits (Stop Trigger #5) in code rather than prose, run the Cold Verifier in a clean read-only/test-only context without the Worker's transcript, and pause cleanly in `.worktrees/<slug>` whenever a Stop Trigger fires so the developer and main session can seamlessly downshift to Gear 1 in the same conversation before resuming the wave.
  Key trade-offs and open questions:
  whether Worker and Verifier execution turns inside `rig` should wrap headless host harness CLIs (preserving flat-rate subscription billing), call provider APIs directly (BYOK), or embed a lightweight open-source agent loop;
  how paused Worker contexts are suspended and resumed across interactive Gear 1 interventions when an architectural fork (Stop Trigger #2) is resolved in chat;
  whether deterministic state gates should first land as lightweight `rig` subcommands called by existing harness subagents before building a full headless runner loop.

- **First-class read-only `.git/` sandbox handoff for Worker commits:**
  Empirical audits of three Antigravity dispatch sessions showed a 100% `EROFS` (`Read-only file system`) failure rate on Worker `.git/` writes (9/9 Workers failed `git commit` inside sandboxed linked worktrees), forcing the Tech Lead to proxy-commit Worker diffs and risking accidental `git add -A` staging of build/cache artifacts like `__pycache__/*.pyc` (Cold Verifier `rig verify-stamp` is already resolved via automatic XDG cache fallback in `bin/rig.mjs`).
  Key trade-offs and open questions:
  whether Antigravity-hydrated [`agents/worker.md`](../agents/worker.md) and [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md) should formalize a proxy-commit handoff contract where the Worker returns the exact file list plus Conventional Commit message with `Unmandated-call:` trailers while forbidding blind `git add -A` in Tech Lead proxy commits.

- **Reconcile default `rig init` `.rig/` vendoring with ADR 0005 `attached` vs. `self-contained` mode:**
  [`docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md`](adr/0005-workflow-only-opinionatedness-and-unified-profiles.md) (Decision 4) specifies that default `rig init` creates a lightweight `attached` repository committing only `AGENTS.md`, `docs/`, `.rig/hooks/pre-commit`, `.rig/hooks/pre-merge-commit`, `.rig/deny`, and `.rig/rules/`, whereas `rig init --self-contained` vendors `.rig/bin/rig.mjs`, `.rig/templates/`, `.rig/scripts/`, `.rig/hooks/*.mjs`, and hydrated harness dot-directories.
  In live `bin/rig.mjs`, `initRepo` (`lines 3517–3605`) unconditionally vendors `.rig/bin/rig.mjs`, `.rig/templates/`, `.rig/scripts/`, and `.rig/hooks/*.mjs` even when `selfContained` is `false`, and `isSelfContainedRepo` (`lines 1709–1720`) returns `true` whenever `.rig/bin/rig.mjs` exists — causing `rig status` (`tests/cli.test.mjs:2449`) to classify default `rig init` repositories as `mode: "self-contained"` while `updateRepo` (`lines 2279–2376`) only refreshes `.rig/rules/` and `.rig/templates/deny.default` when `isSelfContained` is `true`.
  Key trade-offs and open questions:
  whether default `rig init` should gate `.rig/bin/rig.mjs`, `.rig/templates/`, `.rig/scripts/`, and `.rig/hooks/*.mjs` on `--self-contained` (preserving strict ADR 0005 lightweight `attached` mode while updating `updateRepo` and `isRiggedRepo` to support attached `.rig/rules/` and `--no-worktrees`), or keep `.rig/` runtime vendoring in default `rig init` so git hooks work without a global `rig` install and narrow `isSelfContainedRepo` (plus ADR 0005) to vendored harness dot-directories (`.gemini/`, `.claude/`, `.codex/`, `.cursor/`).

## Waiting on an external trigger
<!-- Blocked on an upstream release, real-world usage data, or a measured bottleneck; must state the trigger metric or event. -->

- **CLI `rig --version` flag and `.rig/` `schemaVersion` manifest stamp:**
  `rig status` and `rig update` currently detect rigging drift mechanically via byte-for-byte and post-hydration comparison against `RIG_ROOT` without storing a version stamp in target repositories.
  Add a `rig --version` flag in `bin/rig.mjs` (printing the `package.json` version and short git SHA when running from a checkout) and an optional integer `schemaVersion` stamp under `.rig/` only when triggered by formal published npm releases requiring external bug triage without a local `RIG_ROOT`, or by a non-idempotent breaking migration for user-editable files such as `.rig/deny`.

- **Optional Playwright `browser-driver` plugin/skill:**
  Re-introduce the headless Playwright REPL skill only if Antigravity's native browser tools prove insufficient for deterministic geometry verification in real projects.

- **Tier 3 cross-slice hygiene checks and churn-scoped `/code-audit` skill:**
  Evaluate adding `ground` accretion tripwires, a bounded non-blocking Verifier debt radar, `wrap-up` debt-signal routing, or a cold-session churn-scoped `/code-audit` skill (targeting cross-slice duplicate types, drifted dual derivations, and pre-existing shims/fallbacks per [`docs/field-notes.md`](field-notes.md)) only after manual codebase audits (starting with Envoy) measure real signal-to-noise without overloading light Verifier models.

## Not sanctioned
<!-- Recorded so the idea is not forgotten, but explicitly out of scope unless priorities change. -->

- **Single-agent fallback branches inside [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md):**
  Deliberately omitted so subagent-capable harnesses have zero prompt escape hatches to skip the cold Verifier subagent.

- **Custom git wrapper subcommands (`rig pull`, `rig merge`):**
  Rejected to avoid wrapping standard git operations in bespoke CLI abstractions;
  merge orchestration remains in [`skills/merge-to-main/SKILL.md`](../skills/merge-to-main/SKILL.md) using native `git` commands.
