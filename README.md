# agent-rig

Subagent-first, platform-agnostic workflow rig for agentic software engineering:
multi-protocol `PreToolUse` guards, a **Tech Lead → Isolated Worker → Cold Verifier** dispatch pipeline, git worktree isolation locks, and documentation graph linters.
Extracted from production agentic sessions after measuring where human time and agent mistakes actually went — see [`docs/field-notes.md`](docs/field-notes.md) for the failure modes and post-mortems behind each mechanism.

## Design Stance: Audience of One & Workflow-Only Opinionatedness

This repository is built for its author first and published in case its mechanisms are useful to you.
If making a rule more universally appealing ever conflicts with keeping the author's own workflow sharp — such as requiring a cold read-only Verifier subagent in [`skills/dispatch/SKILL.md`](skills/dispatch/SKILL.md) or restricting the root git checkout to merge commits only — universal appeal loses every time.
At the same time, `agent-rig` follows a strict **principle of least opinionatedness outside workflow** ([`docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md`](docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md)):
it is heavily opinionated about **engineering workflow and epistemic invariants** (investigation first, worktree isolation, two-gear execution, `Executor != Verifier`, human-gated boundaries, and the directed documentation graph), and deliberately **unopinionated about specific models, subscription tiers, harnesses, or project toolchains**.
Nothing here is a speculative prompt template:
every hook, skill, and check was added only after a simpler written rule failed in a real session.
Where a default convention is too heavy for a small project, the CLI provides opt-out flags (`rig init --no-worktrees`) rather than watering down the defaults.

---

## Architecture: Global Rig vs. Three-Mode Repository Adoption

`agent-rig` separates **how you work across every project** from **what a specific project is about**:

1. **Global Layer (`rig install`):**
   Installs all 8 skills (`skills/`), the Worker and Verifier subagent definitions ([`agents/worker.md`](agents/worker.md), [`agents/verifier.md`](agents/verifier.md)), and the multi-protocol `PreToolUse` guards (`hooks/`) into your harnesses' global configuration directories (`~/.gemini/config/`, `~/.claude/`, `~/.codex/`, `~/.cursor/`).
   Prompts, skills, and agent definitions are statically hydrated with your active model profile from `~/.config/agent-rig/config.json` (layered over the unified preset and model catalog [`templates/profiles.json`](templates/profiles.json) and validated by [`templates/profiles.schema.json`](templates/profiles.schema.json)).
   Running `rig update` or `rig profile use` re-hydrates your harnesses immediately with any changes.
2. **Per-Project Layer (`rig init`) — Three Team & Solo Adoption Modes:**
   - **Attached Mode (`rig init`, default):**
     Commits `AGENTS.md` (with a profile-agnostic universal rules block and automated documentation index), [`docs/backlog.md`](docs/backlog.md), [`docs/adr/0001-record-architecture-decisions.md`](docs/adr/0001-record-architecture-decisions.md), `.rig/hooks/pre-commit`, `.rig/hooks/pre-merge-commit`, `.rig/deny`, and `.rig/rules/` to the repository.
     Every developer on the team shares the same repository workflow invariants while using their own global harness installation and personal model profile in `~/.config/agent-rig/config.json` without git conflicts.
   - **Self-Contained Mode (`rig init --self-contained`):**
     Vendors `.rig/bin/rig.mjs`, `.rig/templates/profiles.json`, `.rig/scripts/`, `.rig/hooks/`, and hydrated harness dot-directories (`.gemini/`, `.claude/`, `.codex/`, `.cursor/`) directly into the repository so teammates or CI environments without a global `agent-rig` install run with identical settings out of the box.
   - **Stealth Mode (`rig init --stealth`):**
     Scaffolds `AGENTS.md`, `docs/`, and `.rig/hooks/pre-commit` locally and excludes them via `.git/info/exclude`, keeping `git status` completely clean when working solo inside an unrigged team or open-source repository.

---

## Quick Start

### 1. Install Globally Into Your Harnesses (`rig install`)

Clone the repository, link the `rig` CLI, and run `rig install` to scan `$HOME` for installed harnesses (`~/.gemini` for Antigravity, `~/.claude` for Claude Code, `~/.codex` for Codex CLI, `~/.cursor` for Cursor) and interactively select where to install the rig:

```bash
git clone https://github.com/impatient0/agent-rig.git
cd agent-rig
npm link
rig install
```

Or run `rig install` non-interactively:

```bash
# Install into specific harnesses:
rig install --harnesses antigravity,claude
# Or install into all detected harnesses:
rig install --detected
```

What `rig install` configures:
- **CLI Binary (`~/.local/bin/rig`):**
  Installs an executable shell wrapper at `~/.local/bin/rig` with resolved Node runtime execution and fail-safe diagnostics advising `rig update` if Node is relocated.
- **Antigravity (`~/.gemini/config/` & `~/.gemini/antigravity/bin/`):**
  Registers `agent-rig` in `~/.gemini/config/plugins.json`, installs a `rig` CLI wrapper in `~/.gemini/antigravity/bin/rig` (plus `node`/`npm` symlinks when Node is not on system `PATH`), and stages a hydrated plugin in `~/.gemini/config/plugins/agent-rig` with all skills under `skills/`, subagents ([`agents/worker.md`](agents/worker.md), [`agents/verifier.md`](agents/verifier.md)), and `hooks.json` with dynamic Node runtime resolution and symlinked `hooks/` (all guards no-op in unrigged repositories per [`docs/adr/0004-strict-unrigged-repository-isolation.md`](docs/adr/0004-strict-unrigged-repository-isolation.md), while gate rules [`rules/ui-change-gate.md`](rules/ui-change-gate.md) and [`rules/contract-change-gate.md`](rules/contract-change-gate.md) are vendored per rigged repository under `.rig/rules/`).
- **Claude Code (`~/.claude/`):**
  Installs hydrated `skills/` into `~/.claude/skills/` and subagents ([`agents/worker.md`](agents/worker.md), [`agents/verifier.md`](agents/verifier.md)) into `~/.claude/agents/`, prunes global `~/.claude/rules/` so unrigged repositories are unaffected, symlinks `hooks/` into `~/.claude/hooks/`, and non-destructively merges dynamically resolved `PreToolUse` hooks into `~/.claude/settings.json`.
  (Alternatively, inside Claude Code you can run `/plugin marketplace add impatient0/agent-rig` and `/plugin install agent-rig@agent-rig`.)
- **Codex CLI (`~/.codex/`) & Cursor (`~/.cursor/`):**
  Installs hydrated skills into `~/.codex/skills/` and `~/.cursor/skills/`.

To pull updates in `agent-rig`, standard `git pull` works directly in the root checkout;
run `rig update` afterwards to sync newly added skills, subagents, or hook entries into your previously selected harnesses:

```bash
git pull
rig update
```

By default, `rig update` updates global harness files and checks initialized repositories, reporting pending repository updates as a notice rather than mutating disk.
To update repositories explicitly with pre-update git cleanliness validation:

```bash
# Update a specific initialized repository:
rig update --repo /path/to/your-project

# Or update all initialized repositories:
rig update --all
```

### 2. Configure Execution Tiers & Model Profiles (`rig profile`)

`agent-rig` organizes work across four canonical execution tiers:
- **`architect`** — Main session / Tech Lead (interactive milestone/backlog grounding, fresh-session handoff, triage, backlog/doc auditing, repo onboarding, session wrap-up, ADR authoring, and handling Worker stop triggers).
- **`worker`** — Isolated implementation subagents in [`agents/worker.md`](agents/worker.md) under [`skills/dispatch/SKILL.md`](skills/dispatch/SKILL.md).
- **`verifier`** — Cold audit subagent in [`agents/verifier.md`](agents/verifier.md).
- **`utility`** — Fast mechanical procedures ([`skills/merge-to-main/SKILL.md`](skills/merge-to-main/SKILL.md), [`skills/rig-update/SKILL.md`](skills/rig-update/SKILL.md), [`skills/secure-credential-handoff/SKILL.md`](skills/secure-credential-handoff/SKILL.md)) and targeted read-only research subagents.

View configured profiles and active assignments:

```bash
rig profile
```

Switch active profiles per harness (re-hydrates installed harness files immediately):

```bash
rig profile use antigravity-ultra
rig profile use claude-pro
```

Customize a specific role's model, subagent selector, or reasoning effort (automatically snapshots the active preset into a pinned custom configuration in `~/.config/agent-rig/config.json`):

```bash
rig profile set worker claude-opus-5-5 --effort high
rig profile set worker claude-opus-5-5 --subagent-model opus
```

Inspect resolved model parameters for any role:

```bash
rig model resolve worker
rig model resolve verifier --harness claude --json
```

#### Extending Profiles and Models (`~/.config/agent-rig/config.json`)

Built-in presets, model definitions, and default subagent selectors are cataloged in [`templates/profiles.json`](templates/profiles.json) and validated by [`templates/profiles.schema.json`](templates/profiles.schema.json).
You can define custom models and custom profile overrides in `~/.config/agent-rig/config.json` without modifying `agent-rig` code:

```json
{
  "models": {
    "my-custom-model": {
      "subagentSelector": {
        "antigravity": "flash",
        "claude": "sonnet"
      }
    }
  },
  "profiles": {
    "my-custom-profile": {
      "harness": "antigravity",
      "roles": {
        "architect": { "model": "gemini-4-neon", "effort": "high" },
        "worker": { "model": "my-custom-model", "effort": "medium" },
        "verifier": { "model": "gemini-4-hydrogen", "effort": "medium" },
        "utility": { "model": "gemini-4-hydrogen", "effort": "low" }
      }
    }
  }
}
```

### 3. Initialize a Project Repository (`rig init`)

When starting or onboarding a repository that should enforce worktree commit locks and track its own backlog and ADRs:

```bash
rig init /path/to/your-project
```

What `rig init` does by default:
1. In a repository with existing commits, creates a linked git worktree at `.worktrees/rig-init` on branch `chore/rig-init` (and symlinks `node_modules` if present) so scaffolding can be committed without violating the main-checkout commit lock;
   in an unborn repository, scaffolds directly in the root checkout.
2. Copies `.rig/hooks/pre-commit` and `.rig/hooks/pre-merge-commit`, configures `git config core.hooksPath .rig/hooks` (preserving any existing third-party hook manager unless `--force` is passed) and `branch.<branch>.mergeOptions --no-ff`, and normalizes `.gitignore` to ignore `.worktrees/` and symlinked `node_modules`.
3. Scaffolds and stages a demarcated `AGENTS.md` (combining universal engineering rules, an automated documentation index, and a project-context stub), [`docs/backlog.md`](docs/backlog.md), and [`docs/adr/0001-record-architecture-decisions.md`](docs/adr/0001-record-architecture-decisions.md) if they do not exist yet.
4. Leaves the root checkout attached to `main` as a merge-only trunk for code and registers the repository in `~/.config/agent-rig/state.json`.

Flags for `rig init`:
- `--stealth` — Initialize without tracking any files in git or modifying `.gitignore`.
  Configures `.git/info/exclude` to ignore `AGENTS.md`, `.rig/`, `.worktrees/`, [`docs/backlog.md`](docs/backlog.md), and [`docs/adr/0001-record-architecture-decisions.md`](docs/adr/0001-record-architecture-decisions.md), keeping `git status` completely clean for seamless work in shared team repositories.
- `--self-contained` — Hydrate `skills/`, `agents/`, and `rules/` into the repository's harness dot-directory (`.gemini/`, `.claude/`, `.codex/`, `.cursor/`, plus `.claude/hooks/` and `.claude/settings.json` for Claude) and vendor `bin/rig.mjs`, `templates/profiles.json`, `scripts/check-doc-links.mjs`, `scripts/reflow-docs.mjs`, and `hooks/` under `.rig/` (useful for team repos or CI).
- `--harness <id>` — Specify target harness(es) (`antigravity`, `claude`, `codex`, `cursor`) for `--self-contained` initialization.
- `--no-worktrees` — Skip git worktree hooks for single-checkout repos.
- `--ui` — Also copy `templates/docs/design/mockup-scaffold.html`.
- `--roadmap` — Also copy `templates/docs/roadmap.md` as a directional multi-milestone roadmap (excluded via `.git/info/exclude` when combined with `--stealth`).
- `--force` — Overwrite existing files and hook configurations.

### 4. Attach an Existing or Cloned Repository (`rig attach`)

When working in a cloned repository that is already rigged under `agent-rig` conventions, attach the repository without creating scaffolding worktrees:

```bash
rig attach /path/to/your-project
```

What `rig attach` does:
1. Configures `git config core.hooksPath .rig/hooks` unless a third-party hook manager is detected.
2. Ensures `.rig/hooks/pre-commit` and `.rig/hooks/pre-merge-commit` exist in the main checkout when `AGENTS.md` or `.rig/` is present.
3. Attaches `main` or `master` in the root checkout and configures `branch.<branch>.mergeOptions --no-ff` so bare `git merge` cannot fast-forward past the merge gate.
4. Registers the root checkout in global rig state (`~/.config/agent-rig/state.json`).

Note that `rig init` automatically detects already-rigged repositories and delegates to `rig attach`.
In addition, `hooks/guard-main-checkout-edits.mjs` automatically configures `core.hooksPath` on the first agent edit in a fresh clone.

### 5. Run Documentation Linters Anywhere (`rig check-docs` & `rig reflow-docs`)

Verify link graph integrity or normalize Markdown files to one sentence per line in any repository without copying scripts into that project:

```bash
rig check-docs /path/to/your-project
# Automatically refresh the managed documentation index in AGENTS.md:
rig check-docs /path/to/your-project --fix
rig reflow-docs /path/to/your-project --check
```

### 6. Inspect Repository Status (`rig status`)

Inspect an initialized project repository or worktree at a glance to check active hooks, skills, and documentation files:

```bash
rig status /path/to/your-project
```

### 7. Eject a Repository (`rig eject`)

When you want to remove `agent-rig` mechanical infrastructure from a repository:

```bash
rig eject /path/to/your-project
```

What `rig eject` does:
1. Unsets `git config core.hooksPath` in the repository if it points to `.rig/hooks` or legacy git hooks, and unsets `branch.main.mergeOptions` / `branch.master.mergeOptions` if set to `--no-ff`.
2. Deletes `.rig/` and legacy git hooks from the repository.
3. Removes the repository from global rig state (`~/.config/agent-rig/state.json`).
4. Preserves `AGENTS.md` and `docs/` as durable documentation while leaving the git repository in a standard un-rigged state.

---

## Demarcated Per-Project `AGENTS.md`

`rig init` provisions a three-part `AGENTS.md` in each rigged project:

1. **Managed Universal Rules (`<!-- AGENT-RIG:START --> ... <!-- AGENT-RIG:END -->`):**
   Placed at the top of the file, this block contains the universal engineering rules (investigation first, session-per-worktree isolation, triage & verification, commit trailers, doc graph rules).
   It is automatically updated by `rig update` and protected from manual edits or agent tampering by both `PreToolUse` hooks and git `pre-commit` hooks.
   Because universal rules are localized inside each rigged project's `AGENTS.md`, unrigged repositories remain completely untouched and free of context pollution.
2. **Managed Documentation Index (`<!-- AGENT-RIG:DOCS:START --> ... <!-- AGENT-RIG:DOCS:END -->`):**
   Located directly beneath the universal rules, this block provides a mechanically maintained documentation index of permanent documents under `docs/` (such as [`docs/backlog.md`](docs/backlog.md) and ADRs under `docs/adr/`) and renders Michael Nygard ADR statuses (e.g. `(Superseded by ADR XXXX)`, `(Deprecated)`, `(Proposed)`).
   It is automatically updated by `rig update` or `rig check-docs --fix` and protected from manual edits by both `PreToolUse` and git `pre-commit` hooks.
   Ephemeral artifacts (such as epic trackers under `docs/epics/`, design mockups, or documents marked with `ephemeral: true`) are excluded from this index block.
3. **Project Context (`# Project Context`):**
   Located below the managed documentation index block, this section is preserved across `rig update` calls and may be edited directly on `main`.
   Focus this section strictly on project-specific facts a cold session cannot infer quickly:
   - **One-paragraph purpose and stack summary.**
   - **Exact build, test, and verification commands** (`npm test`, `cargo test`, etc.).
   - **Non-obvious domain invariants or footguns** specific to that codebase.

---

## Core Workflows

### 1. Subagent-First Task Dispatch (`dispatch`)

[`skills/dispatch/SKILL.md`](skills/dispatch/SKILL.md) structures multi-task and backlog execution around a 2-layer **Tech Lead → Isolated Worker → Cold Verifier** topology:

1. **Triage (Bucket 1 vs. Bucket 2):**
   The main session (Tech Lead) grounds candidate tasks against the codebase and splits them into **Bucket 1 (Dispatch Now)** (passes Gate A human-gated boundaries and Gate B grounded specification) and **Bucket 2 (Ask User First)**.
2. **Parallel Isolated Workers:**
   Bucket 1 tasks (up to 3 per wave) are dispatched immediately to background Worker subagents in isolated git worktrees under five hard stop triggers and the `Unmandated-call:` commit trailer contract, while the Tech Lead asks you the concrete questions for Bucket 2.
3. **Cold Verifier (`Executor != Verifier`):**
   When a Worker finishes, the Tech Lead spawns a fresh Verifier subagent governed by [`agents/verifier.md`](agents/verifier.md) with command execution enabled to run tests live in the worktree, seeing only the task brief, commit trailers, and diff—never the Worker's chain of thought.

### 2. Session-Per-Worktree Isolation

1. **Root checkout stays attached to `main` as a merge-only trunk for code** and code files are never edited directly (`docs/`, `README.md`, and `AGENTS.md` project context may be edited and committed directly on `main`, guarded by automated doc linters).
2. **Every session or Worker subagent operates in a linked git worktree** on a `<type>/<slug>` branch.
   `hooks/guard-main-checkout-edits.mjs` blocks direct code edits in the root checkout, and `.rig/hooks/pre-commit` / `.rig/hooks/pre-merge-commit` (`rig hook pre-commit`) ensure only Cold-Verifier-stamped merge commits (`rig verify-stamp`), verified doc-only commits, or `.rig/` / vendored harness asset updates land on `main`.
3. **Shared dependency caching via symlinked `node_modules`:**
   If the repository has a `node_modules` directory at the root, symlink it into the worktree (`ln -s ../../node_modules node_modules`) unless the branch modifies dependencies (`hooks/guard-symlinked-node-modules.mjs` blocks package installs against a symlinked directory).
4. **Merging happens directly in the root checkout** via [`skills/merge-to-main/SKILL.md`](skills/merge-to-main/SKILL.md):
   the root checkout runs `git merge --no-commit --no-ff`, verifies the uncommitted merge state when `main` has diverged (skipping redundant re-runs on zero-delta merges of already-stamped tips), commits on `main`, and removes the worktree.

### 3. Pull Request Collaboration & CI Verification

In multi-developer teams or shared repositories, branches reach `main` through Pull Requests verified by automated CI:

1. **Worktree Development & Cold Verification:**
   Developers and subagents still develop every slice inside an isolated linked worktree (`<type>/<slug>`) and run the Cold Verifier ([`agents/verifier.md`](agents/verifier.md)).
2. **Push Branch & Open Pull Request:**
   Once verified locally and authorized by the user, the worktree branch is pushed to the remote to open a Pull Request.
3. **Automated CI Gate (`templates/ci/rig-verify.yml`):**
   Continuous integration runs platform-agnostic verification on every pull request and push to `main` or `master`:
   - Runs the repository test gate via `npm test`.
   - Runs documentation link graph validation (`rig check-docs` or `node scripts/check-doc-links.mjs`).
   - Runs documentation format checking (`rig reflow-docs --check` or `node scripts/reflow-docs.mjs --check`).
4. **Synchronize Main Checkout:**
   After the Pull Request merges on the remote, the attached root checkout pulls `main` (`git pull`) and removes the local worktree.

Copy the starter workflow template `templates/ci/rig-verify.yml` into your repository:

```bash
mkdir -p .github/workflows
cp templates/ci/rig-verify.yml .github/workflows/rig-verify.yml
```

---

## Ergonomic Bump-Stops & Real Credential Isolation (`.rig/deny`)

Governed by [`docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md`](docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md), `agent-rig` pairs a thin `.gitignore`-style `.rig/deny` path list with lightweight `PreToolUse` guards for accidental secret leaks and unprompted remote/IaC commands.

> **Boundary Warning:**
> `PreToolUse` hooks inspect tool arguments statically before execution.
> They are **ergonomic workflow bump-stops** against accidental non-adversarial LLM slips (like `git pre-commit`), **never** a security boundary against `Makefile`s, test scripts, `node`/`python` runtimes, or prompt injection.

### 1. Real Isolation for Sensitive Repositories

Because any allowed build target or language runtime can read files or print variables without matching static command heuristics, sensitive repositories must rely on real OS and cryptographic boundaries rather than hook scripts:

- **OS mount & network sandboxes:**
  Run agents inside `bwrap`, devcontainers, or VMs with `~/.config/sops/age`, `~/.ssh`, `~/.aws`, and `~/.kube` excluded from the agent filesystem namespace.
- **SOPS asymmetric authoring:**
  Configure `.sops.yaml` with only public `age1...` recipients and keep `AGE-SECRET-KEY` out of the agent environment so agents can encrypt fixtures or inspect key names without holding decryption keys.
- **Hardware or socket-confirmed keys:**
  Require explicit per-use human confirmation (`ssh-add -c`, `AddKeysToAgent confirm`, or YubiKey touch) on any host keys that remain reachable.
- **GitOps CI deployment:**
  Delegate live `terraform apply`, `kubectl apply`, and secret decryption to locked-down CI runners triggered by reviewed Pull Requests rather than local agent shells.

### 2. Pure `.gitignore`-Style `.rig/deny` Policy

`rig init` and `rig update --repo` seed `.rig/deny` (only when `.rig/deny` does not yet exist) with `@defaults`, inheriting built-in path and directory globs from `templates/deny.default` without duplicating boilerplate into every repository.
Rules are evaluated top-to-bottom where the **last matching rule wins** (`.gitignore` semantics):

- **Inherit defaults:**
  Include `@defaults` at the top of `.rig/deny` (or omit `.rig/deny` entirely) to inherit built-in host credential and repository secret globs.
- **Add custom sensitive globs:**
  Append path or directory globs such as `wg/*.conf`, `secrets/**`, `clusters/**/kubeconfig*`, or `~/...` paths below `@defaults`.
- **Exempt safe paths:**
  Add `!` negations after `@defaults` (such as `!tests/fixtures/**` or `!secrets/**/*.sops.yaml`) to permit non-sensitive fixtures or encrypted containers.
- **Blank-slate mode:**
  Delete `@defaults` from `.rig/deny` to start from an empty rule set and opt in only to explicit paths.
- **Untracked personal overrides (`.rig/deny.local`):**
  Place machine-local overrides in `.rig/deny.local` (automatically ignored by `rig init` `.gitignore` normalization and evaluated after `.rig/deny`).

```gitignore
@defaults

# Project-specific secret directories and files
wg/*.conf
secrets/**
clusters/**/kubeconfig*

# Exemptions
!tests/fixtures/**
!secrets/**/*.sops.yaml
```

- **Linked worktrees & `--stealth` mode:**
  `hooks/lib/deny-policy.mjs` resolves `<repoRoot>/.rig/deny` via `resolveGitRoots`, so an untracked `.rig/deny` in a `--stealth` repository applies uniformly across linked `.worktrees/*`, layered with worktree-local rules and `.rig/deny.local`.
- **Configuration file protection:**
  Humans can freely edit or delete any rule (including `@defaults`) in `.rig/deny` or `.rig/deny.local` in their editor or terminal, whereas `hooks/guard-main-checkout-edits.mjs` refuses agent file-edit tool calls (`edit_file`/`write_file`/`Edit`/`Write`) targeting `.rig/deny` or `.rig/deny.local` just like managed `AGENTS.md` blocks.

### 3. Secret-Exposure Bump-Stop (`hooks/guard-secret-exposure.mjs`)

Under [`docs/adr/0004-strict-unrigged-repository-isolation.md`](docs/adr/0004-strict-unrigged-repository-isolation.md), `hooks/guard-secret-exposure.mjs` (~235 lines) activates whenever `cwd` or the target path resides in a rigged repository, leaving unrigged repositories untouched while catching accidental transcript leaks:

- **File-read & search tools (`read_file`/`view_file`/`view_file_outline`/`view_code_item`/`Read`, `grep_search`/`Grep`):**
  Refuses (`deny`) reads of `.rig/deny`-matched paths—including `$HOME` credential stores in `templates/deny.default` (`~/.ssh/id_*`, `~/.gnupg/**`, `~/.aws/credentials`, `~/.config/sops/age/**`, `~/.kube/config`, `~/.config/rclone/rclone.conf`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`, `~/.config/gh/hosts.yml`) and repo secret globs (`.env`, `.env.*`, `*.key`, `*.pem`, `*.p12`, `*.pfx`, `*.agekey`, `*.tfstate`, `*.tfstate.*`, `*vault_pass*`)—and refuses searches targeting denied paths or secret-matching `glob`/`Includes` filters, while permitting directory-level searches on repository roots.
- **Three high-frequency shell slips (`run_command`, `Bash`):**
  1. Direct file-printing commands (`cat`, `head`, `tail`, `less`, `more`, `bat`) passed a `.rig/deny`-matched file path.
  2. Bare `sops -d`, `sops --decrypt`, or `sops decrypt` writing directly to terminal stdout (not piped with `|` and not redirected with `>`), remediating to `sops exec-env` or `sops exec-file` in [`skills/secure-credential-handoff/SKILL.md`](skills/secure-credential-handoff/SKILL.md) (or `>/dev/null` for decryption checks).
  3. Bare environment dumps (`env` when not wrapping a command, `printenv` with zero variable arguments, and `export -p`).

### 4. Remote & IaC Bump-Stop (`hooks/guard-remote-mutation.mjs`)

Alongside SSH/SCP/SFTP/rsync (`rig allow remote <host>` and `~/.ssh/config` `# agent-rig: allow`), remote `docker` (`DOCKER_HOST`, `-H`, `--host`, `--context`), `crontab`, `git push` to `main`/`master` or `--force`, mutating `gh` commands, and `rig allow` mutations, `hooks/guard-remote-mutation.mjs` includes a compact offline-flag IaC check inside rigged repositories (resolving `terraform`/`tofu`/`terragrunt` `-chdir`):

- **Ansible (`ansible`, `ansible-playbook`):**
  Prompts (`ask`) unless purely local flags (`--help`, `-h`, `--version`, `--syntax-check`, `--list-tasks`, `--list-tags`, `--list-hosts`) are passed.
- **Terraform, OpenTofu & Terragrunt (`terraform`, `tofu`, `terragrunt`):**
  Prompts (`ask`) unless offline flags or subcommands (`--help`, `-h`, `-help`, `--version`, `-version`, `-v`, `version`, `validate`, `fmt`, `hclfmt`, `providers`, `init -backend=false`, `terragrunt hcl fmt|validate`) are passed.
- **Kubernetes & Helm (`kubectl`, `helm`):**
  Prompts (`ask`) unless client-only or offline flags/subcommands (`--help`, `-h`, `kubectl help`, `--dry-run=client`, `kubectl version --client`, `kubectl config current-context|get-contexts|get-clusters|view`, `helm --dry-run`, `helm help|lint|template|show|inspect|search|version|env|verify|create|package`) are passed.
- **rclone (`rclone`):**
  Detects remote specs (`<remote>:` or `:backend:`, excluding Windows drive letters and local paths with `/` before `:`) and prompts (`ask`) unless local-only arguments or offline subcommands (`--help`, `-h`, `--version`, `-V`, `help`, `version`, `listremotes`, `obscure`) are passed.

---

## What's Inside

### Universal Engineering Rules (`rules/`)
- [`rules/AGENTS.md`](rules/AGENTS.md) — Universal agentic engineering rules (investigation first, session-per-worktree isolation, triage & verification, commit trailers, documentation graph invariants).
- [`rules/ui-change-gate.md`](rules/ui-change-gate.md) — Human-in-the-loop UI change gate (Gate A in `dispatch` triage: visual or interactive changes require a user-approved mockup before implementation).
- [`rules/contract-change-gate.md`](rules/contract-change-gate.md) — Human-in-the-loop domain & schema contract gate (Gate A in `dispatch` triage: public interfaces, persistence schemas, wire protocols, and state transitions require explicit prior human approval).

### Skills (`skills/`) & Subagents (`agents/`)
- [`ground`](skills/ground/SKILL.md) — Interactive 2–4 slice milestone and backlog grounding (`Open Decisions = 0`, anti-anchoring trade-off framing, structural Gear 1 vs. Gear 2 routing, and same-session vs. fresh-session handoff to [`dispatch`](skills/dispatch/SKILL.md)).
- [`handoff`](skills/handoff/SKILL.md) — Clean-trunk fresh-session handoff:
  verifies clean `main`, flushes unsettled decisions and rejected alternatives into `docs/adr/` and [`docs/backlog.md`](docs/backlog.md), and emits a lean copy-pasteable starter prompt for Gear 2 [`dispatch`](skills/dispatch/SKILL.md), Gear 1 interactive pairing, or an explicitly targeted sibling repository.
- [`dispatch`](skills/dispatch/SKILL.md) — Triage → Isolated Worker → Cold Verifier pipeline.
- [`agents/worker.md`](agents/worker.md) — Isolated Worker subagent prompt, line-level epistemic hygiene, and five hard stop triggers.
- [`agents/verifier.md`](agents/verifier.md) — Cold Verifier subagent prompt and `VERDICT: PASS | FAIL` checklist (runs tests live, strictly read-only for code).
- [`wrap-up`](skills/wrap-up/SKILL.md) — End-of-session checkpoint:
  verifies git/worktree cleanliness and test gates, routes undocumented decisions and deferred follow-ups directly on `main` to ADRs or actionability tiers in [`docs/backlog.md`](docs/backlog.md), re-tiers items for passive drift, and checks whether a cold-session [`doc-audit`](skills/doc-audit/SKILL.md) is due.
- [`doc-audit`](skills/doc-audit/SKILL.md) — Audits documentation and [`docs/backlog.md`](docs/backlog.md) for mixed lifecycles (stable decisions vs. chronological slice logs), duplicate prose, stale code claims, and ADR rejections, and updates the `last-doc-audit` tracking stamp.
- [`rig-onboard`](skills/rig-onboard/SKILL.md) — Onboards an existing repository with legacy agent files (CLAUDE.md), decision logs, or backlog into agent-rig conventions without dual-convention state.
- [`rig-update`](skills/rig-update/SKILL.md) — Global harness and clean-trunk repository asset update and verification procedure.
- [`merge-to-main`](skills/merge-to-main/SKILL.md) — Safe worktree-to-`main` merge procedure.
- [`secure-credential-handoff`](skills/secure-credential-handoff/SKILL.md) — Mode-`0600` env-file pattern so secrets never enter the chat transcript.

### Multi-Protocol Mechanical Guards (`hooks/` & `.rig/hooks/`)
- `hooks/lib/hook-io.mjs` — Documented `PreToolUse` JSON schema adapter supporting Antigravity (`toolCall.args` → `{ decision, reason }`), Claude Code (`tool_input` → `{ hookSpecificOutput }`), generic JSON runners, and explicit `--harness=<name>` flags.
- `hooks/lib/shell-parser.mjs` — Zero-dependency shell parser extracting command lists, pipeline stages, wrappers, subshells, nested shells, `cd` segments, and lightweight stdout redirection detection (`hasStdoutRedirect`).
- `hooks/lib/deny-policy.mjs` — Pure `.gitignore`-style `.rig/deny` policy engine supporting `@defaults` inheritance from `templates/deny.default`, last-match-wins path/directory globs, `!pattern` negations, `.rig/deny.local` overrides, and `--stealth` `repoRoot` resolution.
- `hooks/lib/remote-allowlist.mjs` — Repo-scoped expiring remote host allowlist (`<git-common-dir>/rig/allowed-remotes.json`, managed via `rig allow remote`, default `24h` TTL) plus `~/.ssh/config` `# agent-rig: allow` manual fallback parser.
- `hooks/guard-secret-exposure.mjs` — Thin (~235-line) ergonomic bump-stop refusing (`deny`) `Read`/`Grep` calls on `.rig/deny` paths and the three high-frequency shell slips governed by [`docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md`](docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md).
- `hooks/guard-remote-mutation.mjs` — Prompts (`ask`) before unallowlisted remote/shared-state commands (`ssh` family, remote `docker`, `crontab`, `git push` to `main`/`--force`, mutating `gh`/`rig allow` calls) and non-offline IaC invocations (`ansible`, `terraform`/`tofu`/`terragrunt`, `kubectl`, `helm`, remote `rclone`) governed by [`docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md`](docs/adr/0007-thin-ergonomic-bump-stops-over-userland-dlp.md).
- `hooks/guard-main-checkout-edits.mjs` — Refuses (`deny`) code file edits in the root checkout while permitting `README.md`, `AGENTS.md` project context, and `docs/` edits, refuses agent edits to `.rig/deny` and `.rig/deny.local` (just like managed `AGENTS.md` blocks), and auto-attaches `core.hooksPath` in fresh clones.
- `hooks/guard-symlinked-node-modules.mjs` — Refuses (`deny`) `npm`, `pnpm`, `yarn`, and `bun` installs when `node_modules` is a shared symlink (including `cd .worktrees/<slug> && npm install` chains).
- `.rig/hooks/pre-commit` — Invokes `rig hook pre-commit` (with POSIX shell fallback) to refuse direct code commits in the root checkout and direct commits on `main` in linked worktrees, while allowing Cold-Verifier-stamped merge commits (`rig verify-stamp`), linter-verified doc commits (`docs/`, `README.md`, `AGENTS.md`), and `.rig/` or vendored harness asset updates on `main`/`master`.
- `.rig/hooks/pre-merge-commit` — Invokes `rig hook pre-commit` (with POSIX shell fallback) on auto-committing merges onto `main`/`master` to enforce the Cold Verifier stamp gate (`<git-common-dir>/rig/verified/<head-sha>.json`, with automatic fallback to `${XDG_CACHE_HOME:-~/.cache}/agent-rig/verified/` when `.git` is mounted read-only).

### Documentation Graph Linters (`scripts/`)
- `scripts/check-doc-links.mjs` — Enforces resolved relative links and `#fragment` headings, bans wiki-style refs/globs/bare backticked doc paths, verifies reachability from entry points, checks cited repo paths on disk, and enforces ADR byte budgets.
- `scripts/reflow-docs.mjs` — Normalizes Markdown files to one sentence per line.

### CI Workflow Template (`templates/ci/`)
- `templates/ci/rig-verify.yml` — Self-contained GitHub Actions workflow template verifying test gates, doc link graph integrity, and one-sentence-per-line formatting on pull requests and pushes to `main`/`master`.

---

## Testing

```bash
npm test
```

`npm test` runs the full `node:test` suite (`tests/*.test.mjs`: `tests/buildAgensi.test.mjs`, `tests/checkDocLinks.test.mjs`, `tests/cli.test.mjs`, `tests/demarcated-stealth-integration.test.mjs`, `tests/denyPolicy.test.mjs`, `tests/docsIndexAndAdrStatus.test.mjs`, `tests/docsIndexCollectionsAndDescriptions.test.mjs`, `tests/gitHooks.test.mjs`, `tests/guard-main-checkout-edits.test.mjs`, `tests/guard-remote-mutation.test.mjs`, `tests/guard-secret-exposure.test.mjs`, `tests/guard-symlinked-node-modules.test.mjs`, `tests/hookIo.test.mjs`, `tests/reflowDocs.test.mjs`, `tests/shellParser.test.mjs`, and `tests/skills.test.mjs`), followed by `scripts/check-doc-links.mjs` and `scripts/reflow-docs.mjs --check`.
