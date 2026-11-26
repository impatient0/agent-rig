---
description: Replace deep userland DLP, content sniffing, and CLI flag analyzers with ~200-line typo bump-stops and pure .gitignore-style .rig/deny globs while deferring real isolation to OS and cryptographic boundaries.
---

# ADR 0007: Thin Ergonomic Bump-Stops Over Userland DLP and Security Theater

## Status

Accepted.

## Context

Implementing [`docs/adr/0006-configurable-deny-policy-and-secops-guards.md`](0006-configurable-deny-policy-and-secops-guards.md) expanded `hooks/` to over 5,300 lines of JavaScript—including 1,663 lines in `hooks/guard-secret-exposure.mjs`, 1,115 lines in `hooks/guard-remote-mutation.mjs`, 753 lines in `hooks/lib/shell-parser.mjs`, and 517 lines in `hooks/lib/deny-policy.mjs`—to parse multi-stage shell pipelines, CLI output format flags, 512 KiB PEM/SOPS content headers, shell anti-tamper mutations, and 16 `@content:*`, `@shell:*`, and `@remote:*` rule switches.

Evaluating the resulting system revealed three structural flaws:
1. **Wrong Enforcement Layer for Adversarial or Indirect Execution:**
   `PreToolUse` hooks inspect tool arguments statically before execution;
   any allowed build target (`Makefile`, `npm test`), language runtime (`node -e`, `python3 -c`), shell variable indirection, or verbose stack trace bypasses static Bash string parsing in a single line.
2. **Risk Compensation ("False Sense of Security"):**
   Presenting `agent-rig` with "SecOps" framing, content-header inspection, DLP pipeline rules, and shell anti-tamper locks resembles a security policy engine (such as AppArmor or OPA), encouraging users to run autonomous subagents inside the same OS account and filesystem namespace as unlocked production `age`, `ssh`, and cloud credentials.
   In credential and infrastructure security, fat-tailed leaks are irreversible once plaintext hits stdout and session transcripts.
3. **Disproportionate Parser Maintenance Burden:**
   Maintaining thousands of lines of custom CLI flag tables and pipeline AST logic violates the lean, workflow-focused stance established in [`docs/adr/0005-workflow-only-opinionatedness-and-unified-profiles.md`](0005-workflow-only-opinionatedness-and-unified-profiles.md), especially when harnesses already ship kernel sandboxes (`bwrap` in Antigravity, Landlock/Seatbelt in Codex) and native permission lists (`permissions.deny` / `permissions.ask` in Claude Code, `.cursorignore` in Cursor).

## Decision

Supersede [`docs/adr/0006-configurable-deny-policy-and-secops-guards.md`](0006-configurable-deny-policy-and-secops-guards.md) and slim the secret and IaC `PreToolUse` guards down to minimal, transparent **workflow mistake-catchers (bump-stops)** while removing all "SecOps" and DLP framing:

1. **Pure `.gitignore`-Style `.rig/deny` (`hooks/lib/deny-policy.mjs` + `templates/deny.default`):**
   - Remove all `@content:*`, `@shell:*`, and `@remote:*` rule switches (`isRuleEnabled`) and remove all 512 KiB local file-content header sniffing.
   - Keep `.rig/deny` strictly as a `.gitignore`-style path and directory glob list (top-to-bottom, last match wins) supporting `#` comments, `@defaults` (deletable for a blank slate; implicit when `.rig/deny` is absent), `~/` expansion, and `!pattern` negations across `<repoRoot>/.rig/deny` (`--stealth` compatible), worktree `.rig/deny`, and gitignored `.rig/deny.local`.
   - Include `*.pem` alongside `.env`, `.env.*`, `*.key`, `*.p12`, `*.pfx`, `*.agekey`, `*.tfstate`, `*.tfstate.*`, `*vault_pass*`, and host credential paths (`~/.ssh/id_*`, `~/.gnupg/**`, `~/.aws/credentials`, `~/.config/sops/age/**`, `~/.kube/config`, `~/.config/rclone/rclone.conf`, `~/.netrc`, `~/.npmrc`, `~/.pypirc`, `~/.docker/config.json`, `~/.config/gh/hosts.yml`) in `templates/deny.default`, followed by `!*.pub`, `!*.example`, `!*.sample`, `!*.template`, `!*.dist`, `!*.schema`, `!*.sops.*`, and `!*.enc.*`.
   - Retain the simple file-edit guard in `hooks/guard-main-checkout-edits.mjs` refusing `edit_file`/`write_file`/`Edit`/`Write` on `.rig/deny` and `.rig/deny.local` (just like managed `AGENTS.md` blocks), and drop all shell anti-tamper heuristics.
2. **Lean `hooks/lib/shell-parser.mjs`:**
   - Retain shared heredoc stripping, quote masking, tokenization, wrapper stripping, `cd` tracking, subshell/nested-shell extraction, and segment splitting without deep fd-redirection AST machinery, providing only a lightweight check for whether a command segment redirects or pipes stdout.
3. **Thin ~200-Line Bump-Stop in `hooks/guard-secret-exposure.mjs`:**
   - Gate on `isDirectoryInRiggedRepo(cwd) || (targetPath && isDirectoryInRiggedRepo(targetPath, cwd))` per [`docs/adr/0004-strict-unrigged-repository-isolation.md`](0004-strict-unrigged-repository-isolation.md).
   - **File-read and search tools (`read_file`, `view_file*`, `grep_search`, `Read`, `Grep`):**
     Deny reads on `isPathDenied` paths;
     allow repo-directory searches while denying searches whose target path is denied or whose glob matches `isSearchGlobDenied`.
   - **Shell tool (`run_command`, `Bash`) — cover only the three high-frequency non-adversarial LLM slips:**
     1. Direct file-printing commands (`cat`, `head`, `tail`, `less`, `more`, `bat`) passed an argument matching `isPathDenied`.
     2. Bare `sops -d` / `sops --decrypt` / `sops decrypt` writing directly to terminal stdout (not piped with `|` and not redirected with `>`), remediating to `sops exec-env` / `sops exec-file` in [`skills/secure-credential-handoff/SKILL.md`](../../skills/secure-credential-handoff/SKILL.md).
     3. Bare environment dumps (`env` when not wrapping a command, `printenv` with zero variable arguments, and `export -p`).
4. **Compact ~60-Line IaC Check in `hooks/guard-remote-mutation.mjs`:**
   - Preserve pre-existing `ssh`/`scp`/`sftp`/`rsync`, remote `docker`, `git push` (`main`/`--force`), `crontab`, `gh`, and `rig allow remote` (`hooks/lib/remote-allowlist.mjs`) behavior.
   - Replace the ~400-line `@remote:*` IaC analyzers with a single ~60-line offline-flag check gated on `isDirectoryInRiggedRepo(effectiveCwd)` (resolving `terraform`/`tofu` `-chdir`):
     prompt `decision: "ask"` on `ansible`/`ansible-playbook`, `terraform`/`tofu`/`terragrunt`, `kubectl`, `helm`, and remote-spec `rclone` (`<remote>:` or `:backend:`) unless purely local/offline flags (`--help`, `-h`, `version`/`--version`, `--syntax-check`, `--list-tasks`, `--list-tags`, `--list-hosts`, `validate`, `fmt`, `providers`, `init -backend=false`, `--dry-run=client`, `kubectl version --client`, `kubectl config current-context|get-contexts|get-clusters|view`, `helm lint|template|show|inspect|search|env|verify|create|package|--dry-run`, or `rclone listremotes|obscure`) are used.
5. **Honest Documentation and Real Isolation Guidance:**
   - Remove "SecOps" and "anti-tamper security lock" claims across [`README.md`](../../README.md), [`docs/field-notes.md`](../field-notes.md), and [`skills/secure-credential-handoff/SKILL.md`](../../skills/secure-credential-handoff/SKILL.md).
   - State explicitly that `PreToolUse` hooks are ergonomic linters against accidental LLM slips—never a security boundary—and document the recommended real isolation patterns for sensitive projects:
     OS mount/network sandboxes (`bwrap`, devcontainers, VMs), SOPS asymmetric authoring using only public `age1...` recipients in `.sops.yaml`, hardware/socket-confirmed SSH/age keys (`ssh-add -c` / YubiKey), and GitOps CI deployment.

## Consequences

- Shrinks the new secret, policy, parser, and IaC hook footprint by ~75% while preserving protection against the everyday accidental LLM mistakes (`Read(".env")`, `cat ~/.ssh/id_ed25519`, bare `sops -d`, bare `env`, and unprompted `terraform apply` / `kubectl delete` / `ansible-playbook`).
- Eliminates custom `@category:rule-id` syntax in `.rig/deny` and prevents users from mistaking `agent-rig` string hooks for OS-level credential isolation.
