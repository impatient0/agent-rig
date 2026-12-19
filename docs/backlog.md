---
description: Actionability-tiered backlog of upcoming, gated, decision-needed, and unsanctioned work for agent-rig.
---

# Backlog (`agent-rig`)

<!-- last-doc-audit: 2026-12-06 commit=8d58108 -->
<!-- last-code-audit: 2026-12-19 commit=0697617 -->
<!-- Authoring rule: Check docs/adr/ for prior rejections and verify against live code (using a read-only utility research subagent if outside current session context) before inserting any item directly into its actionability tier below. -->

## Do next
<!-- High-leverage, unblocked, spec-complete items ready for immediate execution or dispatch (Open Decisions = 0, identified Core files, and verification command). -->

- **Fix `build-agensi.mjs` `SKILL.md` basename link corruption, dead `statSync` symlink check, unlinked ADR 0001 bundling, and bundler tests:**
  In `scripts/build-agensi.mjs` (`rewriteDocContent`, `lines 321–328`), `targetPath.endsWith(path.basename(repoDocPath))` matches `'SKILL.md'` from `'skills/merge-to-main/SKILL.md'`, silently rewriting every non-self `SKILL.md` link ([`skills/ground/SKILL.md`](../skills/ground/SKILL.md), [`skills/handoff/SKILL.md`](../skills/handoff/SKILL.md), [`skills/wrap-up/SKILL.md`](../skills/wrap-up/SKILL.md), [`skills/doc-audit/SKILL.md`](../skills/doc-audit/SKILL.md), [`skills/code-audit/SKILL.md`](../skills/code-audit/SKILL.md), [`skills/rig-onboard/SKILL.md`](../skills/rig-onboard/SKILL.md), [`skills/rig-update/SKILL.md`](../skills/rig-update/SKILL.md), [`skills/secure-credential-handoff/SKILL.md`](../skills/secure-credential-handoff/SKILL.md)) inside built `dispatch` packages to `merge-to-main.md`, violating [`docs/adr/0003-conditional-markdown-hydration-and-marketplace-bundling.md`](adr/0003-conditional-markdown-hydration-and-marketplace-bundling.md) Decision 2. Additionally, `createZipArchive` (`line 178`) and `verifySkillPackage` (`line 558`) call `statSync` instead of `lstatSync` (making `st.isSymbolicLink()` dead), `buildSkillPackage` (`lines 378–381`) bundles `agent-rig`'s repo-specific [`docs/adr/0001-record-architecture-decisions.md`](adr/0001-record-architecture-decisions.md) unlinked into `doc-audit` and `wrap-up`, `isMainScript` (`line 707`) omits `realpathSync`, and `slugifyHeading` / `stripAgentFrontmatter` duplicate helpers in `scripts/check-doc-links.mjs`.
  Match `bundledRefs` by resolved repo-relative path (never bare basename), switch `createZipArchive` and `verifySkillPackage` to `lstatSync`, drop the unlinked ADR 0001 reference copy from `doc-audit`/`wrap-up`, reuse shared helpers from `scripts/check-doc-links.mjs` (`realpathSync` in `isMainScript`), and add a real symlink-rejection test, standalone script subprocess execution test, and rewritten-link target fidelity assertions in `tests/buildAgensi.test.mjs`.
  Gear / Wave:
  Gear 2, Wave 1. Core files:
  `scripts/build-agensi.mjs`, `scripts/check-doc-links.mjs`, `tests/buildAgensi.test.mjs`.
  Verification: `npm test && npm run build:agensi`.

- **Fix shell-guard `~/` path resolution, scoped `(...)` subshell `cd` tracking, `rig allow` `list` position check, `.rig/deny` stub drift, and hook test gaps:**
  In `hooks/lib/shell-parser.mjs` (`splitTopLevel`, `lines 335–338`), unquoted `( ... )` subshells are flattened into top-level command lists so a subshell `cd` permanently leaks `activeCwd` into outer sibling commands across all three shell guards, while `hooks/guard-remote-mutation.mjs` (`lines 645, 781`) and `hooks/guard-symlinked-node-modules.mjs` (`lines 189, 221`) omit `~`/`~/` home expansion on `cd`, `terraform -chdir`, and package-manager directory flags, violating [`docs/adr/0004-strict-unrigged-repository-isolation.md`](adr/0004-strict-unrigged-repository-isolation.md) Decision 3. Additionally, `checkRigAllowMutation` (`hooks/guard-remote-mutation.mjs:172`) allows any `rig allow` command containing `'list'` anywhere in `allowArgs` (`rig allow remote <host> list`), `.rig/deny` still cites removed ADR 0006 `!@rule-id` syntax ([`docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md`](adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md) Decision 1), and `hooks/lib/hook-io.mjs` (`lines 151–153, 180–184, 225`) retains unregistered `Glob`/`find_by_name` parsing and schema/env harness inference contrary to [`docs/adr/0001-record-architecture-decisions.md`](adr/0001-record-architecture-decisions.md) Decision 2. Share a single shell-segment traversal and `~`-aware path resolver across all three shell guards with scoped `(...)` subshell `cwd`, restrict `'list'` in `checkRigAllowMutation` to subcommand position, align `.rig/deny` with `DENY_POLICY_STUB`, remove dead `Glob`/`find_by_name` and schema-to-harness promotion in `hooks/lib/hook-io.mjs`, and add `.rig/deny` edit-refusal tests in `tests/guard-main-checkout-edits.test.mjs`, stdin-to-stdout subprocess tests for both harness schemas in `tests/guard-symlinked-node-modules.test.mjs`, and explicit `cwd` fixtures in `tests/guard-remote-mutation.test.mjs`.
  Gear / Wave:
  Gear 2, Wave 1. Core files:
  `hooks/lib/shell-parser.mjs`, `hooks/lib/hook-io.mjs`, `hooks/guard-remote-mutation.mjs`, `hooks/guard-symlinked-node-modules.mjs`, `hooks/guard-secret-exposure.mjs`, `.rig/deny`, `tests/shellParser.test.mjs`, `tests/hookIo.test.mjs`, `tests/guard-remote-mutation.test.mjs`, `tests/guard-symlinked-node-modules.test.mjs`, `tests/guard-main-checkout-edits.test.mjs`, `tests/guard-secret-exposure.test.mjs`.
  Verification: `npm test`.

- **Fix `bin/rig.mjs` pre-commit collection index bypass, `statusRepo` global asset fabrication, CLI positional flag misbinding, POSIX XDG stamp check, and remaining `rigRoot`/`homeDir` forwarding:**
  In `bin/rig.mjs`, `runPreCommitHook` (`lines 4029–4152`) nests the collection `README.md` (`docs/`) `AGENT-RIG:DOCS` check inside `if (agentsLine)` (skipping collection index validation whenever `AGENTS.md` is not staged), skips validation if `AGENT-RIG:START..END` is deleted from `AGENTS.md`, and drops `homeDir`/`rigRoot` at `lines 4052–4053`.
  Furthermore, `statusRepo` (`lines 3901, 3916–3934`) drops `{ rigRoot }` on `isSelfContainedRepo` and fabricates `skills.global` and `hooks.global` from `rigRoot` when zero harnesses are installed in `homeDir` (masking a `harness: 'antigravity'` typo in `tests/cli.test.mjs:2383`), four ad-hoc `args.find` positional parsers in `main()` (`lines 4543, 4586, 4602, 4611, 4836, 4845, 4854`) misbind `--harness <id>` or `--home <dir>` values as `<target-dir>`, `.rig/hooks/pre-commit` and `.rig/hooks/pre-merge-commit` POSIX fallbacks ignore `${XDG_CACHE_HOME:-~/.cache}/agent-rig/verified/` stamps, `attachRepo` (`lines 3208–3217`) omits `.rig/rules/AGENTS.md` ([`docs/adr/0004-strict-unrigged-repository-isolation.md`](adr/0004-strict-unrigged-repository-isolation.md) Decision 4), and `initRepo` (`lines 3297–3319`), `installForClaude` (`line 1424`), and `fallbackVerifyStampPath` (`lines 4296–4304`) drop explicit `rigRoot` or `homeDir: false`.
  Un-nest collection `README.md` checks and guard against `AGENT-RIG:START..END` deletion in `runPreCommitHook`, report `skills.global`/`hooks.global` strictly from actual installed harnesses (and fix `tests/cli.test.mjs:2383`), extract one shared option-aware CLI positional parser in `bin/rig.mjs`, check XDG cache stamps in `.rig/hooks/pre-commit` and `.rig/hooks/pre-merge-commit` POSIX fallbacks, vendor `.rig/rules/AGENTS.md` in `attachRepo`, and forward `rigRoot`/`homeDir` consistently.
  Gear / Wave:
  Gear 2, Wave 1. Core files:
  `bin/rig.mjs`, `.rig/hooks/pre-commit`, `.rig/hooks/pre-merge-commit`, `tests/cli.test.mjs`, `tests/gitHooks.test.mjs`.
  Verification: `npm test && node bin/rig.mjs status`.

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

- **Centralize `hook-io.mjs` rigged-repo and git-root helpers across `bin/rig.mjs` and `guard-main-checkout-edits.mjs` and remove duplicate `.rig/hooks/hook-io.mjs` vendoring:**
  Contrary to [`docs/adr/0004-strict-unrigged-repository-isolation.md`](adr/0004-strict-unrigged-repository-isolation.md) Decision 2, `bin/rig.mjs` (`lines 64–116, 1894, 2248, 3066–3073, 3732–3739, 4004–4011`) and `hooks/guard-main-checkout-edits.mjs` (`lines 133–150`) duplicate `isRigHooksPath`, `isWorktreeRiggedRepo`, `isRiggedRepo`, and `resolveGitRoots` instead of importing them from `hooks/lib/hook-io.mjs`, and `bin/rig.mjs` (`lines 1722, 2366, 3598`) vendors an unused duplicate copy to `.rig/hooks/hook-io.mjs` while `initRepo` and `updateRepo` hardcode individual `copyFileSafe` calls instead of iterating `VENDORED_RIG_FILES`.
  Import canonical repository-state and git-root helpers from `hooks/lib/hook-io.mjs` across `bin/rig.mjs` and `hooks/guard-main-checkout-edits.mjs`, remove `.rig/hooks/hook-io.mjs` from `VENDORED_RIG_FILES`, drive `initRepo`/`updateRepo` `.rig/` asset copying from `VENDORED_RIG_FILES`, and update manual `.rig/bin/rig.mjs` test fixtures in `tests/gitHooks.test.mjs` to include `.rig/hooks/lib/hook-io.mjs`.
  Gear / Wave:
  Gear 2, Wave 2 (sequence after Wave 1 `Do next` slices).
  Core files: `bin/rig.mjs`, `hooks/lib/hook-io.mjs`, `hooks/guard-main-checkout-edits.mjs`, `tests/gitHooks.test.mjs`, `tests/cli.test.mjs`.
  Verification: `npm test && node bin/rig.mjs status`.

- **Remove in-repo compatibility shims, dead aliases, and test-only production exports/defaults across `bin/`, `hooks/`, and `scripts/`:**
  Per [`rules/AGENTS.md`](../rules/AGENTS.md) Epistemic Hygiene and [`rules/contract-change-gate.md`](../rules/contract-change-gate.md), remove unreferenced or test-only production shims and update all in-repo test callers directly:
  delete `configFilePath` (`bin/rig.mjs:258–272`), `installGlobal` / `install-global` (`bin/rig.mjs:1689, 4416`), deleted `models.json`/`rig-config.default.json` fallbacks in `loadCatalog` (`bin/rig.mjs:224, 232–246`), `.rig.local.json` fallback in `detectRepoHarness` (`bin/rig.mjs:206–215`), polymorphic argument shims in `hydrateText` (`bin/rig.mjs:725–728`) and `hydrateAntigravityHooksJson` (`bin/rig.mjs:1193–1194`), dead `detectedOnly` branch in `installRig` (`bin/rig.mjs:1622–1623`), unused parameters and removed global [`rules/AGENTS.md`](../rules/AGENTS.md) candidates in `buildManagedAgentsBlock` (`bin/rig.mjs:849–857`), test-only re-exports in `bin/rig.mjs` (`lines 49–56, 122–129`), `hooks/guard-main-checkout-edits.mjs` (`line 20`), and `scripts/build-agensi.mjs` (`lines 30–32, 49`), test-only wrappers `checkCommand`/`toTokens` (`hooks/guard-remote-mutation.mjs:25–27, 876–881`), `isPathDenied`/`policy.rules` (`hooks/lib/deny-policy.mjs:308, 412–414`), `maskQuotes`/`splitSegments`/`segOrTokens` branches (`hooks/lib/shell-parser.mjs:46–48, 225, 238, 362–364`), dead `targetCollectionRel` and unused defaults in `scripts/check-doc-links.mjs` (`lines 180, 323–329, 632`), and test-only defaulted `cwd`/`harness` parameters on `checkEditTarget`, `existingAncestor`, and `isDenyPolicyFile`.
  Gear / Wave:
  Gear 1, Wave 2 (sequence after Slice 4 due to multi-test fan-out across `tests/guard-remote-mutation.test.mjs`, `tests/denyPolicy.test.mjs`, and `tests/guard-main-checkout-edits.test.mjs`).
  Core files: `bin/rig.mjs`, `hooks/guard-remote-mutation.mjs`, `hooks/guard-main-checkout-edits.mjs`, `hooks/lib/deny-policy.mjs`, `hooks/lib/shell-parser.mjs`, `hooks/lib/hook-io.mjs`, `scripts/check-doc-links.mjs`, `scripts/build-agensi.mjs`, `tests/cli.test.mjs`, `tests/guard-remote-mutation.test.mjs`, `tests/guard-main-checkout-edits.test.mjs`, `tests/denyPolicy.test.mjs`, `tests/shellParser.test.mjs`, `tests/checkDocLinks.test.mjs`, `tests/docsIndexAndAdrStatus.test.mjs`, `tests/docsIndexCollectionsAndDescriptions.test.mjs`.
  Verification: `npm test`.

- **Add mechanical architecture, export-reachability, `lstatSync`, and hook-manifest guardrail test suite (`architectureGuardrails.test.mjs` under `tests/`):**
  Add a permanent guardrail test suite (`architectureGuardrails.test.mjs` under `tests/`) asserting:
  every exported symbol across `bin/`, `hooks/`, and `scripts/` (outside an explicit minimal CLI/library entrypoint allowlist) has at least one non-test production reference;
  zero production files call `.isSymbolicLink()` on a `statSync(...)` result;
  every `VENDORED_RIG_FILES` destination is referenced in production and every tool name special-cased in `hooks/lib/hook-io.mjs` is registered in `hooks.json` or `hooks/claude-hooks.json`;
  every `hooks/guard-*.mjs` script has stdin-to-stdout subprocess coverage for both registered harness schemas;
  and `TARGET_SKILLS` plus an explicit `RIG_ONLY_SKILLS` set in `scripts/build-agensi.mjs` partition 100% of `skills/` directories.
  Gear / Wave:
  Gear 2, Wave 3 (sequence after Wave 2 shim removal).
  Core files: `tests/`, `scripts/build-agensi.mjs`.
  Verification: `npm test`.

- **Fix doc-linter parser edge cases, deduplicate docs-index builders, and tighten doc-linter test assertions:**
  In `scripts/check-doc-links.mjs`, fix `mergeManagedAgentsFile` (`lines 490, 514`) outputting preamble text above `AGENT-RIG:START` twice, fix `parseDocFrontmatter` (`lines 64–71`) coercing unquoted descriptions beginning with `True`/`False` into booleans, fix `isEphemeralDoc` (`line 131`) matching body `---` horizontal rules, skip YAML frontmatter and check `inFence` before `<!-- AGENT-RIG:* -->` markers consistently across `scripts/check-doc-links.mjs` and `scripts/reflow-docs.mjs` (aligning `templates/` and `agents/` doc-graph coverage with [`AGENTS.md`](../AGENTS.md) Documentation Graph Rules), deduplicate `buildCollectionDocsIndexBlock` and `buildDocsIndexBlock` (`lines 180–454`), fix the wrong `extractManagedDocsBlock` helper call and stripped-block test in `tests/docsIndexAndAdrStatus.test.mjs` (`lines 164, 241`), and add CLI `--check` exit-code tests in `tests/reflowDocs.test.mjs`.
  Gear / Wave:
  Gear 2. Core files:
  `scripts/check-doc-links.mjs`, `scripts/reflow-docs.mjs`, `tests/checkDocLinks.test.mjs`, `tests/docsIndexAndAdrStatus.test.mjs`, `tests/reflowDocs.test.mjs`.
  Verification: `npm test`.

- **Clean up undocumented `statusRepo` JSON alias keys, `rig allow remote` flag/positional aliases, and CLI usage `[--home <dir>]` parity:**
  In `bin/rig.mjs`, reconcile undocumented `skillsPresent`/`hooksPresent` duplicate fields in `statusRepo` (`lines 3968–3969`) and undocumented `-l`, `--repo`, and positional `list`/`clear`/`revoke <host>` aliases in `rig allow remote` (`lines 4657–4718`) by removing unapproved aliases (updating `tests/cli.test.mjs` directly) or documenting and testing intentional CLI flags in [`AGENTS.md`](../AGENTS.md), and sync `[--home <dir>]` across CLI usage help strings (`lines 4862–4877`).
  Gear / Wave:
  Gear 2 (sequence after Wave 2 `bin/rig.mjs` slices).
  Core files: `bin/rig.mjs`, `AGENTS.md`, `tests/cli.test.mjs`, `tests/guard-remote-mutation.test.mjs`.
  Verification: `npm test`.

## Gated on an in-flight milestone
<!-- Clear scope, but blocked until a named feature or refactor lands; must state the exact unblocking condition. -->

- **Remove legacy root-`skills/` self-contained sync branch and align `templates/ci/rig-verify.yml` `.rig/scripts/` fallback:**
  Blocked until *"Reconcile default `rig init` `.rig/` vendoring with ADR 0005 `attached` vs. `self-contained` mode"* under `Needs a decision` settles the `.rig/` vendoring boundary for `attached` vs. `self-contained` repositories.
  Once settled, remove the ~180-line legacy root-`skills/` sync branch in `checkRepoPendingUpdates` (`bin/rig.mjs:2054–2129`) and `updateRepo` (`bin/rig.mjs:2505–2607`) superseded by harness dot-directories in [`docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md`](adr/0005-workflow-only-opinionatedness-and-unified-profiles.md) Decision 4, and update `templates/ci/rig-verify.yml` (`lines 37–43`) so CI doc verification matches the settled `.rig/` script layout without redundantly re-running linters already executed by `npm test`.
  Core files: `bin/rig.mjs`, `templates/ci/rig-verify.yml`, `tests/cli.test.mjs`.
  Verification: `npm test`.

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

- **Classify `ground`, `handoff`, and `code-audit` under ADR 0003 marketplace tiers and decide link-crawling vs. explicit bundler manifest:**
  [`docs/adr/0003-conditional-markdown-hydration-and-marketplace-bundling.md`](adr/0003-conditional-markdown-hydration-and-marketplace-bundling.md) Decision 2 specifies a link-crawling standalone bundler splitting skills into the Free SDD & Hygiene Tier (`rig-onboard`, `doc-audit`, `wrap-up`, `secure-credential-handoff`), the Paid Autonomous Execution Flagship (`dispatch`), and CLI-only exclusions (`rig-update`).
  Three skills added after ADR 0003 — [`skills/ground/SKILL.md`](../skills/ground/SKILL.md), [`skills/handoff/SKILL.md`](../skills/handoff/SKILL.md), and [`skills/code-audit/SKILL.md`](../skills/code-audit/SKILL.md) — are currently absent from `TARGET_SKILLS` in `scripts/build-agensi.mjs` (`lines 41–47`) and unclassified in ADR 0003, while `buildSkillPackage` (`lines 365–381`) hardcodes per-skill `bundledRefs` branches rather than crawling Markdown links.
  Key trade-offs and open questions:
  which of `ground`, `handoff`, and `code-audit` should ship as standalone Free Tier packages, bundle under `dispatch/references/` in the Paid Flagship, or remain `rig`-only exclusions alongside `rig-update`;
  and whether `scripts/build-agensi.mjs` should implement true Markdown link-crawling per ADR 0003 Decision 2 or update ADR 0003 to formalize explicit per-skill `bundledRefs` manifests.

## Waiting on an external trigger
<!-- Blocked on an upstream release, real-world usage data, or a measured bottleneck; must state the trigger metric or event. -->

- **CLI `rig --version` flag and `.rig/` `schemaVersion` manifest stamp:**
  `rig status` and `rig update` currently detect rigging drift mechanically via byte-for-byte and post-hydration comparison against `RIG_ROOT` without storing a version stamp in target repositories.
  Add a `rig --version` flag in `bin/rig.mjs` (printing the `package.json` version and short git SHA when running from a checkout) and an optional integer `schemaVersion` stamp under `.rig/` only when triggered by formal published npm releases requiring external bug triage without a local `RIG_ROOT`, or by a non-idempotent breaking migration for user-editable files such as `.rig/deny`.

- **Optional Playwright `browser-driver` plugin/skill:**
  Re-introduce the headless Playwright REPL skill only if Antigravity's native browser tools prove insufficient for deterministic geometry verification in real projects.

- **Update Antigravity `flash` tier metadata once Google migrates `flash` to Gemini Helium:**
  Empirical subagent probes on 2026-12-18 showed that Antigravity's `pro` tier upgraded to `gemini-helium-tiered-xhigh` while `flash` still resolves to `gemini-4-hydrogen-tiered-high`.
  Update `templates/profiles.json` (`antigravity-pro` `verifier` model string and `models` catalog mappings) and `tests/cli.test.mjs` once a `flash` subagent probe confirms Antigravity has migrated `flash` to Gemini Helium.

## Not sanctioned
<!-- Recorded so the idea is not forgotten, but explicitly out of scope unless priorities change. -->

- **Single-agent fallback branches inside [`skills/dispatch/SKILL.md`](../skills/dispatch/SKILL.md):**
  Deliberately omitted so subagent-capable harnesses have zero prompt escape hatches to skip the cold Verifier subagent.

- **Custom git wrapper subcommands (`rig pull`, `rig merge`):**
  Rejected to avoid wrapping standard git operations in bespoke CLI abstractions;
  merge orchestration remains in [`skills/merge-to-main/SKILL.md`](../skills/merge-to-main/SKILL.md) using native `git` commands.
