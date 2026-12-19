---
name: merge-to-main
description: >-
  Use in an agent-rig repository when the user invokes /merge-to-main, asks to
  "merge to main", "merge branch", "land worktree", or finalize a verified
  slice. Merges a worktree branch into main from the attached root checkout,
  verifies the uncommitted merge when main has diverged (skipping redundant
  re-runs on zero-delta merges of already-stamped tips), commits, and removes
  the worktree.
---

# Safe Worktree Merge to `main` (`merge-to-main`)

Because the repository's root checkout stays attached to `main` as a merge-only trunk, verified merges land directly in the root checkout while feature work stays isolated in linked worktrees.
<!-- RIG:IF distribution=rig -->
Apply this skill only inside a rigged repository (`rig status` reports `"mode": "attached"` or `"mode": "self-contained"`);
in an unrigged repository, use standard git commands instead.
<!-- RIG:ENDIF -->

---

## Step 1 — Pre-Flight

1. **Inside the worktree:**
   Confirm the working tree is clean (`git status --short`) and record the branch name (`BRANCH=$(git symbolic-ref --short HEAD)`).
2. **Inside the root checkout:**
   Confirm you are on `main` (`git -C <root> symbolic-ref --short HEAD`), the working tree is clean (`git -C <root> status --short`), and no unresolved merge is in progress (`test ! -f "<root>/.git/MERGE_HEAD"`). *(If another session is mid-merge, perform 1–2 bounded backoff waits of ~30s—for example via `schedule`—before stopping and escalating to the user, rather than stacking merges or immediately paging the human as a manual mutex).*
3. **Optional remote pull:**
   If a remote tracking branch is configured, fast-forward `main` first (`git -C <root> pull --ff-only`).
<!-- RIG:IF distribution=rig -->
4. **Verify Cold Verifier stamp:**
   Ensure the incoming branch tip (`$BRANCH`) has a Cold Verifier stamp recorded by `rig verify-stamp` at `<git-common-dir>/rig/verified/<head-sha>.json` (or its read-only-`.git` cache fallback under `${XDG_CACHE_HOME:-~/.cache}/agent-rig/verified/`).
   Merges onto `main` or `master` are enforced by `.rig/hooks/pre-merge-commit` and `.rig/hooks/pre-commit`, and `branch.<main|master>.mergeOptions` is set to `--no-ff` so bare `git merge` cannot fast-forward past the gate.
<!-- RIG:ENDIF -->

---

## Step 2 — Test the Uncommitted Merge in the Root Checkout

1. **Run the merge without committing:**
   ```bash
   git -C <root> merge --no-commit --no-ff "$BRANCH"
   ```
<!-- RIG:IF harness=antigravity -->
   Run git write commands in Steps 2 and 3 (`git merge`, `git commit`, `git worktree remove`, `git branch -d`) with `BypassSandbox: true` directly so `.git/ORIG_HEAD.lock`, `.git/index.lock`, `.git/packed-refs.lock`, and `.rig/hooks/pre-commit` execute cleanly without wasted `EROFS` retries (keep test verification runs inside the standard sandbox).
<!-- RIG:ENDIF -->
2. **Conflict Resolution Ownership:**
   If any check fails or merge conflicts occur, abort the merge immediately:
   ```bash
   git -C <root> merge --abort
   ```
   Never edit conflict files or resolve merges in the root checkout;
   the main checkout edit guard refuses code modifications there, and the orchestrator lacks line-level slice context.
   All conflict resolution is owned by the authoring Worker whose incoming branch caused the conflict.
   Task that Worker inside its live worktree to run `git merge main`, resolve conflicting files using its direct domain context of the slice, verify tests, and commit the merge.
   Spawn a fresh Cold Verifier subagent ([`agents/verifier.md`](../../agents/verifier.md)) to audit the resolved branch diff against `main` before re-attempting the merge.
<!-- RIG:IF distribution=rig -->
   Resolving conflicts in the worktree creates a new `HEAD` SHA that invalidates any prior stamp, so the fresh Cold Verifier pass must run `rig verify-stamp` on the new `HEAD` before re-attempting the merge.
<!-- RIG:ENDIF -->
3. **Verification gate (Ancestor Fast-Path vs. True 3-Way Merge):**
   - **Zero-delta fast-path (skip redundant re-verification):**
     Before or right after staging the uncommitted merge, check whether `main` is already an ancestor of `$BRANCH` (`git -C <root> merge-base --is-ancestor HEAD "$BRANCH"`) and confirm zero tree delta against the Cold-Verifier-stamped tip (`git -C <root> diff --quiet "$BRANCH"`).
     When both hold, the uncommitted merge tree is byte-for-byte identical to the Cold-Verifier-stamped `$BRANCH` tip — **skip re-running the test suite** and proceed directly to Step 3 (`git commit`). *(Keep `--no-ff` so the merge commit and Cold Verifier hook audit trail are preserved).*
   - **True 3-way merge (`main` diverged while `$BRANCH` was in flight):**
<!-- RIG:IF distribution=rig -->
     When `main` has advanced past the branch base, verify the uncommitted merge state in `<root>` using the repository's verification suite (`npm test`, `rig check-docs`, `rig reflow-docs --check`, or the path-scoped gates covering all subsystems touched by the combined merge diff).
<!-- RIG:ELSE -->
     When `main` has advanced past the branch base, verify the uncommitted merge state in `<root>` using the repository's verification suite (`npm test`, `node scripts/check-doc-links.mjs`, `node scripts/reflow-docs.mjs --check`, or the path-scoped gates covering all subsystems touched by the combined merge diff).
<!-- RIG:ENDIF -->
   - **Context hygiene (true 3-way merges):**
     Never ingest raw verbose test output into the main `architect` session;
     either delegate the merge-state check to a `verifier` / `utility` subagent or redirect stdout/stderr to a scratch log and inspect only the exit status (plus a bounded failure tail on non-zero exit).

---

## Step 3 — Commit and Clean Up

Execute these steps in order, either individually or chained as a single compound command:

```bash
git -C <root> commit -m "Merge branch '$BRANCH' into main" && \
git -C <root> worktree remove <worktree-path> && \
git -C <root> branch -d "$BRANCH"
```

1. **Commit the verified merge in the root checkout:**
   ```bash
   git -C <root> commit -m "Merge branch '$BRANCH' into main"
   ```
2. **Remove the completed worktree safely:**
   ```bash
   git -C <root> worktree remove <worktree-path>
   ```
   *(Always use `git worktree remove`, never `rm -rf`, so symlinked `node_modules` are not accidentally traversed or deleted).*
3. **Delete the merged feature branch:**
   ```bash
   git -C <root> branch -d "$BRANCH"
   ```
   *(Safe branch deletion now succeeds immediately because the root checkout's active `HEAD` is already at the new merge commit).*

---

## Single-Pass Tip Merging for Linear Stacks

When multiple verified worktree branches form a linear ancestry chain or stack, merging the tip branch into `main` in a single pass lands the entire verified stack.
Merging intermediate branches individually is unnecessary because the tip branch already contains all ancestor commits.

1. **Verify stack ancestry:**
   Confirm each branch in the stack is verified and forms a direct ancestry chain (`git merge-base --is-ancestor <ancestor-branch> <tip-branch>`).
<!-- RIG:IF distribution=rig -->
   Running `rig verify-stamp` on `$TIP_BRANCH` stamps the tip `HEAD` SHA checked in `MERGE_HEAD`.
<!-- RIG:ENDIF -->
2. **Merge the tip branch without committing:**
   ```bash
   git -C <root> merge --no-commit --no-ff "$TIP_BRANCH"
   ```
3. **Verify the merged stack (Ancestor Fast-Path vs. True 3-Way Merge):**
   If `main` is already an ancestor of `$TIP_BRANCH` (`git -C <root> merge-base --is-ancestor HEAD "$TIP_BRANCH"`) and `git -C <root> diff --quiet "$TIP_BRANCH"` holds, the staged tree is byte-for-byte identical to the Cold-Verifier-stamped `$TIP_BRANCH` tip — skip re-running tests and proceed directly to committing and cleaning up the stack.
<!-- RIG:IF distribution=rig -->
   Otherwise (`main` diverged), run the repository's verification suite in `<root>` (`npm test`, `rig check-docs`, `rig reflow-docs --check`, or the path-scoped gates covering all touched subsystems) via a subagent or with stdout/stderr redirected to a scratch log so raw test traces never enter the main `architect` context.
<!-- RIG:ELSE -->
   Otherwise (`main` diverged), run the repository's verification suite in `<root>` (`npm test`, `node scripts/check-doc-links.mjs`, `node scripts/reflow-docs.mjs --check`, or the path-scoped gates covering all touched subsystems) via a subagent or with stdout/stderr redirected to a scratch log so raw test traces never enter the main `architect` context.
<!-- RIG:ENDIF -->
4. **Commit and remove all stack worktrees and branches:**
   Commit the verified merge and clean up all constituent worktrees and branches across the stack in a single compound command:
   ```bash
   git -C <root> commit -m "Merge branch '$TIP_BRANCH' into main" && \
   git -C <root> worktree remove <worktree-path-1> && \
   git -C <root> worktree remove <worktree-path-2> && \
   git -C <root> branch -d "$BRANCH_1" && \
   git -C <root> branch -d "$BRANCH_2"
   ```
   *(Intermediate branch deletions succeed immediately because all commits in the stack are reachable from the new merge commit on `main`).*

---

## Output Format

Return a merge completion report using this exact structure:

```markdown
## Merge to Main Report

- **Merged Branch:** `<type>/<slug>` (or `<tip-branch>` for linear stacks)
- **Target Branch:** `main`
- **Merge Commit SHA:** `<sha>`
- **Verification Gate:** PASS | PASS (zero-delta fast-path; stamped tip `<sha>`) | FAIL

### Stack Branches Landed
- `<type>/<slug>` (or list of all constituent branches landed in linear stack)

### Clean-Up Summary
- **Worktree Removed:** `<worktree-path>` (REMOVED | RETAINED)
- **Branch Deleted:** `<type>/<slug>` (DELETED | RETAINED)
- **Root Checkout State:** Clean on `main` (`HEAD` at `<sha>`)

### Next Steps
- Run `skills/wrap-up/SKILL.md` when closing out the wave or session.
```
