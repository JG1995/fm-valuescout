# Contributing

FM ValueScout uses a small, repository-owned development workflow. Keep changes coherent and validate through `./scripts/dev`.

## Develop from source

Follow [README — Develop from source](README.md#develop-from-source) for dependency and platform setup. Building or installing the FM27 BepInEx plugin is separate from the Linux gate; see [bridge/README.md](bridge/README.md).

Run formatting before staging and the full gate before every commit:

```bash
./scripts/dev format
./scripts/dev check-fast
./scripts/dev check
```

`format` applies Biome fixes and `cargo fmt`. `check-fast` is the Husky pre-commit path: full-tree Biome and TypeScript, staged secretlint, and conditional Rust validation when `src-tauri/` changes are staged. `check` is the full local gate. It selects Biome, TypeScript, secretlint, Rust format, Clippy, and tests through one stable command.

CI selects frontend, browser, Rust, bridge, and CI jobs from changed paths. The required `check` does not validate release metadata or package a Windows installer. Only an explicit release-preparation change on `main` starts the Release workflow, which waits for that exact `check` before it publishes.

Install Chromium once after `pnpm install`:

```bash
pnpm exec playwright install chromium
```

Then use `./scripts/dev smoke` for the Playwright product suite.

## Use Claude Code

[CLAUDE.md](CLAUDE.md) owns standing repository rules. The globally installed miniclaude Claude Code plugin supplies the spec skill and the architecture and spec checker agents those rules call for. Repository-owned agent resources are:

- `.claude/settings.json`, which links the wiki into new worktrees, denies the Read tool access to the root `.env` files, and turns off commit and PR attribution;
- `.claude/skills/create-release/SKILL.md`, which owns release preparation and verification; and
- `.claude/skills/ui-inspection/SKILL.md`, which owns populated Chromium captures for UI work.

The maintainer's project wiki, `.wiki/`, is ignored by Git and exists only in the maintainer's checkout. Evidence under `.work/` and worktrees under `.claude/worktrees/` are ignored too.

### Feature work

1. Run `/miniclaude:spec <feature>` to write the feature's spec to `.wiki/features/`.
2. Build the feature on its own branch, preferably in a fresh session, following the spec.
3. Before opening the pull request, run `/code-review` on the branch and have the `miniclaude:architecture-checker` and `miniclaude:spec-checker` agents check it.

A focused documentation edit or small fix needs no spec.

## Commit and pull-request conventions

Every commit and pull-request title follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/):

- use `type(scope): imperative description`;
- keep the subject under 72 characters with no trailing period;
- keep one coherent, revertible outcome per commit; and
- do not amend, rebase, force-push, or otherwise rewrite history.

Stage exact paths or hunks. Never use `git add .` or `git commit -a`. Inspect the complete staged diff and run `git diff --cached --check` before committing.

Every pull request completes [.github/pull_request_template.md](.github/pull_request_template.md) and is squash-merged once its review findings are handled and its CI passes, so its title and body become the commit on `main`. A pull request that fixes a mistake ends its body with a `Mistake:` trailer naming the kind of mistake. Ordinary pull requests do not prepare a release; [.claude/skills/create-release/SKILL.md](.claude/skills/create-release/SKILL.md) does that when the maintainer asks for one.

## When to ask

How the code is built is the implementer's call, including refactors and architecture changes, recorded in `.wiki/ARCHITECTURE.md` and the commit that needed them. Ask the maintainer only when a feature cannot be built cleanly as specified, or when building it would change existing core functionality or behaviour.
