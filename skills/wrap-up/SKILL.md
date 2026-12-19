---
name: wrap-up
description: >-
  Use in an agent-rig repository at the end of a coding session or after
  merging a wave when the user invokes /wrap-up, says "wrap up", "end session",
  "finish session", or requests a session checkpoint. Verifies git/worktree
  cleanliness and test gates, routes undocumented decisions and deferred work
  directly on main to ADRs, docs/backlog.md, or AGENTS.md, re-tiers backlog
  items for passive drift, and checks whether a cold-session /doc-audit or
  /code-audit is due.
---

# End-of-Session Checkpoint (`wrap-up`)

Run this checklist on `main` after landing any finished worktrees via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md) so the next cold session starts with a clean tree, green tests, an accurate backlog, and zero trapped context in the conversation transcript.
<!-- RIG:IF distribution=rig -->
Apply this skill only inside a rigged repository (`rig status` reports `"mode": "attached"` or `"mode": "self-contained"`);
if the active workspace is unrigged, do not run `agent-rig` doc linters or create [`docs/backlog.md`](../../docs/backlog.md).
<!-- RIG:ENDIF -->
Because `wrap-up` is strictly a documentation and project-context procedure (touching only `docs/`, `AGENTS.md`, and `README.md`), its updates are permitted and committed directly on `main` without creating a separate worktree.

---

## Step 1 — Mechanical State & Test Gate

1. Run `git status --short` and `git worktree list`.
   - Flag any uncommitted edits, untracked scratch files, or open feature worktrees.
   - If a verified feature worktree is ready to land, merge it into `main` via [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md) first (or confirm with the user that it is intentionally left in-flight) before committing `wrap-up` documentation updates on `main`.
<!-- RIG:IF distribution=rig -->
2. Run documentation linters (`rig check-docs` and `rig reflow-docs --check`).
<!-- RIG:ELSE -->
2. Run documentation linters (`node scripts/check-doc-links.mjs` and `node scripts/reflow-docs.mjs --check`).
<!-- RIG:ENDIF -->
   - Skip re-running the project's code test suite when `HEAD` on `main` already matches a verified merge commit (or only documentation files changed since the last verified commit);
     otherwise run the applicable verification gate via a subagent or with stdout/stderr redirected to a scratch log so raw test traces never enter the main `architect` context.
   - Do not declare wrap-up complete while tests or doc checks are failing.

---

## Step 2 — Conversation Archaeology & Backlog Drift Check (On `main`)

Scan the session from the first turn to the last for three categories of durable knowledge that would otherwise vanish when the conversation closes:

1. **Architectural decisions & rejected alternatives (`docs/adr/`):**
   - If the session settled a durable design choice or ruled out a plausible approach, record or update it in the governing ADR under `docs/adr/` (creating a new numbered ADR file with a concise frontmatter `description` when no existing ADR owns the concern) so future sessions do not re-litigate it.
2. **Backlog drift reconciliation & author-time placement ([`docs/backlog.md`](../../docs/backlog.md)):**
   - **Prune & re-tier existing items for passive drift:**
     Remove any backlog items completed during the session or wave;
     check `Gated on an in-flight milestone` and promote any item whose unblocking condition was satisfied by the merged changes;
     check `Needs a decision` and re-tier any item whose open question was resolved by a newly recorded ADR or user decision;
     if the repository maintains an optional `roadmap.md` under `docs/` and a milestone finished during this session, move it to `Completed Milestones` while keeping [`docs/backlog.md`](../../docs/backlog.md) strictly slice-level.
   - **Triage, coalesce, or dismiss new deferred follow-ups & Worker escalations ([`docs/backlog.md`](../../docs/backlog.md)):**
     For any out-of-scope improvements, deferred slices, or `Discovered Follow-Ups (Out of Scope)` reported by Workers, verify against `docs/adr/` (to confirm the idea was not previously rejected) and against live code (spawning a fast read-only `utility` research subagent in `{{SUBAGENT_MODEL_UTILITY}}` if the target module is outside the current session's context), then apply a strict three-way filter so [`docs/backlog.md`](../../docs/backlog.md) never becomes an unbounded micro-item inbox:
     1. **Dismiss (do not write to [`docs/backlog.md`](../../docs/backlog.md)):**
        zero-impact cosmetics, stale comments or docstrings without behavioral risk, production-used defaults, `dead in prod` trivia, or speculative edge cases;
        record a concise 1-line `Dismissed (<reason>)` note under `Follow-Ups Dismissed` in the wrap-up report so nothing is silently dropped.
     2. **Coalesce per subsystem:**
        when a minor-but-real `latent` rough edge belongs to the same subsystem or module cluster as an existing `Ready, unblocked` item, append it as one clause inside that existing item (keeping at most one consolidated polish item per subsystem) rather than spawning a separate micro-bullet.
     3. **Create a new item only for:**
        a distinct `live` or `latent` bug, a genuine `Needs a decision` fork, or an unrepresented subsystem cluster, placing it directly into its matching actionability tier in [`docs/backlog.md`](../../docs/backlog.md):
        - **`Do next`** — High-leverage, unblocked, spec-complete items ready for immediate execution or [`skills/dispatch/SKILL.md`](../dispatch/SKILL.md) (`Open Decisions = 0`, identified Core files, and verification command).
        - **`Ready, unblocked`** — Clear scope, identified Core files, and unambiguous acceptance criteria (`Open Decisions = 0`);
          can be picked up by a Worker subagent at any time without human input.
        - **`Gated on an in-flight milestone`** — Clear scope, but blocked until a named feature or refactor lands;
          must state the exact unblocking condition.
        - **`Needs a decision`** — Blocked on an explicit product, UX, or architectural question;
          must state the concrete question to ask the user.
        - **`Waiting on an external trigger`** — Blocked on an upstream release, real-world usage data, or a measured bottleneck;
          must state the trigger metric or event.
        - **`Not sanctioned`** — Recorded so the idea is not forgotten, but explicitly out of scope unless priorities change.
3. **Cross-session project context & workflow rules (`AGENTS.md`):**
   - If a non-obvious domain invariant, footgun, or reusable project convention emerged, update `# Project Context` in `AGENTS.md` (or propose an update to [`rules/AGENTS.md`](../../rules/AGENTS.md) when working on `agent-rig` itself).
   - If the session introduced a new independent subsystem (such as adding a `frontend/` alongside a backend) or a multi-stack repo still lists only a monolithic verification command, proactively add path-scoped verification gates alongside the full gate in `AGENTS.md`.
   - When a slice refines or hardens a contract, schema, or invariant already governed by an ADR, update the governing ADR under `docs/adr/` first and keep `AGENTS.md` to a concise guardrail linking inward to that ADR.

---

## Step 3 — Cold-Session Reachability Check & Direct `main` Commit

Verify that every new or updated document under `docs/` is linked from an entry point a fresh agent session reads (`AGENTS.md`, `CLAUDE.md`, a `SKILL.md` file under `skills/`, or a rule file under `rules/`).
Verify that new permanent docs include a concise frontmatter `description` to keep the documentation index informative.
If adding a grouped set of documents in a subdirectory, add a `README.md` with `collection: true` frontmatter so the documentation index generator maintains its local index and preserves BFS reachability from `AGENTS.md`.
<!-- RIG:IF distribution=rig -->
Run `rig reflow-docs` and `rig check-docs --fix` (then verify with `rig check-docs` and `rig reflow-docs --check`), and commit the documentation updates directly on `main` with a `docs:` or `docs(backlog):` Conventional Commit and `Unmandated-call:` trailer.
<!-- RIG:ELSE -->
Run `node scripts/reflow-docs.mjs` and `node scripts/check-doc-links.mjs --fix` (then verify with `node scripts/check-doc-links.mjs` and `node scripts/reflow-docs.mjs --check`), and commit the documentation updates directly on `main` with a `docs:` or `docs(backlog):` Conventional Commit and `Unmandated-call:` trailer.
<!-- RIG:ENDIF -->
<!-- RIG:IF harness=antigravity -->
Run `git add` and `git commit` unsandboxed (`BypassSandbox: true`) so `.git/index.lock` and `.rig/hooks/pre-commit` can execute cleanly without sandbox restrictions.
<!-- RIG:ENDIF -->

---

## Step 4 — Check Audit Freshness & Triage Closing Summary

1. **Inspect the `doc-audit` tracking stamp in [`docs/backlog.md`](../../docs/backlog.md):**
   Read `<!-- last-doc-audit: YYYY-MM-DD commit=<short-sha> -->` at the top of [`docs/backlog.md`](../../docs/backlog.md) and check how many days and commits (`git rev-list --count <short-sha>..HEAD`) have elapsed since the last full documentation audit.
   - If the stamp is missing, the commit SHA is placeholder `0000000`, more than **14 days** have elapsed, or more than **20 commits** have landed since `<short-sha>`, add a reminder in the report prompting the user to run `/doc-audit` ([`skills/doc-audit/SKILL.md`](../doc-audit/SKILL.md)) **in a fresh, clean session**.
   - **Never offer or attempt to execute `doc-audit` inside the current session**;
     only notify the user in the report so they can invoke it in a clean context window.
2. **Inspect the `code-audit` tracking stamp in [`docs/backlog.md`](../../docs/backlog.md):**
   Read `<!-- last-code-audit: YYYY-MM-DD commit=<short-sha> -->` at the top of [`docs/backlog.md`](../../docs/backlog.md) and check elapsed days, merged branches (`git rev-list --count --merges <short-sha>..HEAD`), and code-touching commits excluding docs and `.rig/` (`git rev-list --count <short-sha>..HEAD -- . ':!docs/' ':!.rig/' ':!README.md' ':!AGENTS.md'`), using repository totals (`HEAD`) when the stamp is missing or placeholder `0000000`.
   - Flag `/code-audit` ([`skills/code-audit/SKILL.md`](../code-audit/SKILL.md)) as **DUE** (in a fresh, clean session) when:
     - a non-placeholder stamp is present and **(`>= 12` merged branches AND `>= 7` days elapsed)**, OR **`>= 25` merged branches** (regardless of age), OR **(`>= 30` days elapsed AND `>= 1` code-touching commit)** since `<short-sha>`;
     - the stamp is missing or placeholder `0000000` **and** the repository has crossed the baseline activity threshold (at least **8 merged branches** or **40 commits** total—otherwise report `NOT YET DUE` so brand-new repositories are not nagged before real code exists);
     - or the current session added or tightened a code invariant under `# Project Context` in `AGENTS.md` **without** its cleanup slices already queued in [`docs/backlog.md`](../../docs/backlog.md) (prompting a single-rule baseline restricted to that invariant).
   - When a non-placeholder stamp is in the **`0–6` day cooldown window** with `12 <= merges < 25` (typically right after landing an audit's own cleanup waves), report **`COOLING DOWN`** rather than `DUE` so cleanup sprints do not immediately re-trigger another audit.
   - If **both** `/doc-audit` and `/code-audit` are due, recommend running `/doc-audit` first so ADRs and [`docs/backlog.md`](../../docs/backlog.md) are clean before `/code-audit` audits against them.
   - **Never offer or attempt to execute `code-audit` inside the current session**;
     only notify the user in the report so they can invoke it in a clean context window.
3. **Present the closing summary separating:**
   - **Finish now (< 2 minutes):**
     Uncommitted changes, missing doc links, or unmerged worktree branches ready for [`skills/merge-to-main/SKILL.md`](../merge-to-main/SKILL.md).
   - **Recorded & safe to defer:**
     Items captured or re-tiered in [`docs/backlog.md`](../../docs/backlog.md) or ADRs with their exact file links.
   - If the user wants to immediately continue queued `Do next` or `Ready, unblocked` work in a fresh session, offer [`skills/handoff/SKILL.md`](../handoff/SKILL.md) (`/handoff`) to generate a clean-trunk starter prompt.

---

## Output Format

Return an end-of-session wrap-up report using this exact structure:

```markdown
## Session Wrap-Up Report

- **Working Tree State:** CLEAN | DIRTY
- **Active Worktrees:** <count> active (<paths or none>)
- **Test & Doc Gate:** PASS | FAIL
- **Doc Audit Status:** UP TO DATE (<days>d, <commits> commits since <sha>) | DUE — run `/doc-audit` in a clean session (<days>d, <commits> commits since <sha>)
- **Code Audit Status:** UP TO DATE (<days>d, <merges> merges, <code-commits> code commits since <sha>) | COOLING DOWN (<days>d, <merges> merges since <sha>; wait until 7d or 25 merges) | NOT YET DUE (no baseline yet; <merges> merges, <commits> commits) | DUE — run `/code-audit` in a clean session (<reason>; if Doc Audit is also DUE, run `/doc-audit` first)

### Routed Session Knowledge
- **ADRs Created / Updated:** None (or `docs/adr/<file>.md — <summary>`)
- **Backlog Items Pruned / Re-Tiered:** None (or `<item title>: <old-tier> -> <new-tier or pruned>`)
- **Backlog Items Queued / Coalesced:** None (or `<item title> in docs/backlog.md (<tier>; new or coalesced)`)
- **Follow-Ups Dismissed:** None (or `<file>:<line> — <1-line reason dismissed without queuing>`)
- **Project Context / Rules Updated:** None (or `AGENTS.md — <summary>`)

### Finish Now (< 2 minutes)
- None (or `<actionable immediate item, e.g. merge branch <branch> via skills/merge-to-main/SKILL.md>`)

### Safe to Defer
- None (or `<deferred item title> — recorded in <path> (<tier>)`)
```
