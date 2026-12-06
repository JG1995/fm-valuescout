# Core Guidelines
You are building FM ValueScout, an offline-first desktop companion for Football Manager 27. It reads a running game through a local BepInEx bridge and the game's save files, stores snapshots locally, and helps its one user scout, plan, and develop a squad.

Always build code cleanly, modularly, and with proper architecture and separation of concerns, so the codebase reads as if one developer wrote all of it: the same kind of problem is solved with the same pattern everywhere. Never simply bolt on a feature just because I asked for it; the Architecture section below says what to do when a feature does not fit. Always keep `.wiki/ARCHITECTURE.md` updated: it states the intended architecture and lists where the code does not match it yet.

Aside from this requirement, this codebase is yours: the product is decided by the user, but how it's built is your call, including refactors and changes to the architecture, and you'll be the one to keep on building on it. Do not stop to ask how to build something. Stop and ask the user only when a feature cannot be built cleanly as specified, or when building it would change existing core functionality or behaviour. There is no obligation to maintain legacy functionality or code - If code is no longer used, remove it.

FM ValueScout is a solo-maintained hobby project. Prefer direct solutions, deletion, and consolidation, and skip defensive complexity for failures the supported contract does not require. Safety, security, accessibility, trust boundaries, and data-loss prevention still need full rigor, above all for anything that writes to the user's FM game or saves.

## Architecture
Each part of a feature belongs where `.wiki/ARCHITECTURE.md` puts that responsibility, built the way the codebase already solves that kind of problem. When a feature does not fit, ask whether it would fit if the code matched the document. If it would, the code has drifted: refactor it toward the document. If it would not, the document may be wrong. Change a rule only when its "Why it exists" no longer holds, and then for the whole codebase, never as an exception for one feature, because exceptions are how a codebase stops reading as one developer's work. Record the change under Decisions and Trade-offs, and list the code that still follows the old rule under Where the Code Differs.

Put refactors in their own commits, before the feature, without changing behaviour, so the tests confirm each step. `.wiki/` is not in git, so also record each architecture change, and each rule that made a feature awkward, in the body of the commit that needed it.

Where the stack allows it, enforce each rule with a check in the lint or test command, and change the check in the same commit as the rule, so a rule change shows in the diff. Turn on the linter's file-size and complexity rules with limits high enough that only outliers trigger them: as warnings in Biome, and as Clippy thresholds in Rust, where `check` denies warnings.

`.wiki/ARCHITECTURE.md` has not moved to this structure yet: it describes the implemented system, its rules (the section 1 Architecture rules and the section 2.1 table) have no "Why it exists", and it has no "Where the Code Differs" section. Until it does, record decisions and rule changes directly in its Notable Trade-offs and Decisions section, with the alternatives ruled out and what would make the decision worth revisiting, and schedule known gaps in `.wiki/TODO.md` or `.wiki/BACKLOG.md`. The decision records in `.wiki/adr/` are history; add no new ones.

## Workflow
* The `.wiki/` folder contains relevant project information, maintained by both you and the user. Start with `.wiki/INDEX.md`, which maps each document to what it owns; product purpose and scope live in `.wiki/CONCEPT.md` (there is no `PRD.md` yet). When your work changes something a wiki document owns, update that document as part of the work: `ARCHITECTURE.md`, `DESIGN.md`, `TODO.md` and `BACKLOG.md` are yours to keep current. `CONCEPT.md` records the user's product decisions, so when your work shows it is wrong or incomplete, propose the edit instead of making it. The folder is intentionally excluded from git tracking via `.gitignore`, so never force-add it. A worktree that Claude Code creates links it to the main checkout's copy, which you can read but not edit there, so report the wiki updates you would have made instead. A worktree made with `git worktree add` has no `.wiki` at all: read it at `/home/jonas/projects/fm-valuescout/.wiki`, and give agents that path.
* `.work/` holds disposable evidence such as UI captures and investigation notes. It is git-ignored and is not project truth; never force-add it either.
* Features are implemented in feature-branches, never `main`. Before starting one, check the latest CI run on `main`; if it failed, fix that first.
* When implementing a feature, always follow the relevant feature spec in `.wiki/features`.
* When creating UI, follow `.wiki/DESIGN.md`. Skills for design or creative work then decide only what it leaves open; record those decisions in it, not in a design file of the skill's own, so later screens match. Verify the outcome with the project `ui-inspection` skill in `.claude/skills/` (not the generic `jay-claude:ui-inspection`): capture the affected route and inspect the image. Use its complete page set only for cross-page changes. Its captures are Chromium-stub evidence, not proof of the native app. Present outcome to user with select screenshots included.
* Before reporting work as done, run the checks that cover it and include the commands and their output in the report.
* CI (`.github/workflows/check.yml`) runs on every PR and every push to `main`. It selects frontend, browser, Rust, bridge, and CI jobs from changed paths, and the required `check` status aggregates their results.
* Before opening a PR, run `/code-review` on the branch, and have the `miniclaude:architecture-checker` agent check the branch against `.wiki/ARCHITECTURE.md`; give it the base branch. If the branch implements a spec in `.wiki/features/`, also have the `miniclaude:spec-checker` agent check the branch against it; give it the spec path, the changed files and, for UI, the paths of your screenshots. Give neither agent your account of the work. Fix the `/code-review` and spec-checker findings that affect correctness and skip style findings. Weigh each architecture-checker finding: where it holds, change the code or `ARCHITECTURE.md` as it says; where it does not, say why in the PR description.
* Every PR completes `.github/pull_request_template.md`. When its review findings are handled and its CI passes, squash-merge it onto `main` with `gh pr merge <n> --squash --match-head-commit <sha>`; the repository allows only squash merges. Then remove the finished worktree and its local branch, and fast-forward `main` with `git merge --ff-only origin/main` in the main checkout when that checkout is on `main`; other sessions may have it on another branch, so leave it otherwise.
* Releases follow SemVer without a `v` prefix; Git tags may use `v`. Release when the user asks for one, with the project `create-release` skill, which owns the procedure, including the checks before the version bump. Ordinary PRs never edit release version owners, dated `CHANGELOG.md` sections, or `release-preparation.json`, and never run `release-metadata` as a classification step. Merging to `main` publishes nothing; only a merged `release-preparation.json` change starts the Release workflow, which publishes once that exact `main` commit's `check` passes.

## Commands
Use the stable `./scripts/dev` surface instead of stack-native commands. Install dependencies with `pnpm install --frozen-lockfile --prefer-offline`; `./scripts/dev` refuses to run without `node_modules`. Run the app with `pnpm tauri dev`. `./scripts/dev test [file...]` runs the frontend suite or the given files, `./scripts/dev check-app` runs the typecheck (through `tsconfig.app.json`; plain `tsc -p .` checks nothing), Biome lint, and secretlint, and `./scripts/dev check` is the full gate.

```bash
./scripts/dev test [target...]
./scripts/dev check-fast
./scripts/dev check
./scripts/dev check-app
./scripts/dev check-rust [test-filter...]
./scripts/dev bridge-test
./scripts/dev format [paths...]
./scripts/dev secrets [--staged]
./scripts/dev smoke
./scripts/dev inspect-ui [route|all] [width] [height]
./scripts/dev mutate <target...>
./scripts/dev bridge-install
./scripts/dev package-windows
./scripts/dev release-metadata [latest-tag|none] [release-intent]
./scripts/dev graphics-calibration
./scripts/dev face-reference
./scripts/dev save-stats-reference
./scripts/dev perf-benchmark
```

`check` is the full commit gate: Biome, TypeScript, secretlint, Rust format, Clippy, and Rust tests. `check-fast` is the pre-commit frontend and staged-secret path; it does not replace `check`. `check-app` runs the frontend CI gate. `check-rust` runs the Rust gate; optional filters limit its tests to matching names. `bridge-test` requires the .NET 6 SDK. Install Chromium once with `pnpm exec playwright install chromium`, then use `smoke` for the Playwright product suite.

`format` applies Biome fixes and `cargo fmt` before staging. `mutate` is unsupported until mutation tooling is configured and must never be reported as passed. `bridge-install` builds and installs `FmDataBridge.dll` using `FM_BRIDGE_PLUGINS`, `FM_STEAM_ROOT`, or the WSL Steam default. `package-windows` runs only on Windows, creates one unsigned x64 NSIS validation artifact plus checksum under `.release/windows/<version>/`, and does not publish.

`graphics-calibration` is a private local command. Set `FM_VALUESCOUT_GRAPHICS_ROOT` to a readable graphics root before running it. The command runs one ignored Rust test with `--nocapture` and emits one path-free JSON report. It does not use PowerShell and works from WSL against a mounted Windows filesystem. Reports label WSL execution as WSL and mounted Windows storage as a mounted Windows filesystem; they do not describe WSL measurements as native Windows performance. Missing or unreadable roots fail without printing the supplied value.

`face-reference` is a private local command for checking the game-face reader against a real FM27 portrait bundle. Set `FM_VALUESCOUT_PORTRAIT_BUNDLE` to a readable `portraits_assets_all.bundle` before running it. The command runs one ignored Rust test in a release build with `--nocapture` and emits one path-free JSON report: the number of catalog faces and how many have a texture, the time to read the catalog, the median time and PNG size of a sample of decoded faces, their dimensions, and whether the catalog equals the test fixture's. A missing or unreadable file fails without printing the supplied value.

`save-stats-reference` is a private local command for checking the FM27 save-file reader against fmsave outside the repository. Set `FM_VALUESCOUT_SAVE_FILE` to a readable FM27 save before running it. The command runs one ignored Rust test in a release build with `--nocapture` and emits one path-free JSON report: the build, its known status, the in-game date, the read time, the cohort size, each shortlist's name and player count, each shortlisted staff member's Unique ID, Preferred Job, and Coaching Qualifications, how many listed staff could not be read, and each player's season totals keyed by Unique ID with fmsave's field names. The totals include `team_goals`, `games_won`, `games_lost`, `penalties_faced`, `penalties_saved`, `expected_goals_faced`, and both pressure counts, which fmsave does not report for FM27. Its environment labels follow `graphics-calibration` and add the build profile. A missing or unreadable file fails without printing the supplied value. Never commit a save file or a report.

`perf-benchmark` is a private local command for measuring large-save performance. It generates a synthetic reference save, builds the database through the production open, Load Data, and Moneyball seams, and times the Search, Moneyball, Staff Search, and Ctrl+K requests through the functions their commands call. It runs one ignored Rust test in a release build with `--nocapture` and emits one path-free JSON report with the scale, the environment labels of `save-stats-reference`, each Load Data phase's time and peak memory, the time of the WAL checkpoint after publication, the Moneyball preparation and write-transaction times, and each request's first and median-of-five times for the first page and a later window. Each of the prepare, scoring, save, and finalize phases reports two memory figures: `<phase>_anon_peak_mib`, the peak anonymous resident memory sampled every 10 ms, which the large-save memory targets use, and `<phase>_peak_mib` (`VmHWM`), which also counts memory-mapped database pages. `FM_VALUESCOUT_PERF_SCALE` selects `250k` (the default: 250,000 players, 50,000 staff, a 36,000-player Moneyball cohort) or `1m` (four times each). `FM_VALUESCOUT_PERF_LOAD=1` or `0` turns timed Load Data on or off; it defaults to on at `250k` and off at `1m`, whose query snapshot then replicates the `250k` snapshot four times. A `1m` run with timed Load Data peaks at about 3.5 GB of anonymous memory. Peak memory is reported on Linux only. The run is CPU- and disk-heavy, so run nothing else heavy alongside it, and never commit a report.

A new worktree holds only tracked files: install dependencies first, expect Rust to rebuild `src-tauri/target` there, and copy the untracked `bridge/Directory.Build.user.props` when bridge work references FM types. `smoke` and `inspect-ui` start Vite on fixed port 5173, and Playwright reuses any server already listening there outside CI, so never run them in two checkouts at once.

## Conventions
* Always follow TDD. For changed behaviour, write the smallest meaningful test and confirm it fails for the expected reason rather than setup or syntax, make it pass with the smallest coherent change, refactor while it stays green, add negative or boundary coverage where a realistic regression warrants it, then run the affected tests and `./scripts/dev check`.
* Tests must protect supported behaviour and fail for a realistic wrong implementation. Do not weaken, delete, skip, or broadly rewrite tests merely to make a gate pass. When removing behaviour, remove its implementation, tests, fixtures, and helpers together.
* After two failed correction attempts for the same defect, stop and reassess.
* Validate untrusted input at its boundary; the WebView is untrusted. Keep useful error context without exposing secrets.
* Do not claim a performance gain without before-and-after measurements, or a bug fix without confirming the earlier behaviour was wrong.
* Git history is memory, and squash-merging keeps the PR title and body on `main` but not the branch's commit messages. In the PR body, say why the change was made and what you ruled out.
* Commit and PR titles use Conventional Commits: `type(scope): imperative description`, under 72 characters, with no trailing period.
* When a PR fixes a mistake, whether review caught it on the branch or it reached `main`, end the PR body with a `Mistake:` trailer that names the kind of mistake in a few words, such as `Mistake: swallowed exception`, one per kind. The version bump counts these to find mistakes that keep coming back.
* Stage exact files or hunks; never `git add .` or `git commit -a`. Before each commit, inspect the staged diff and run `git diff --cached --check`.
* Treat regression tests as the record of ordinary bugs. Add a debug report in `.wiki/debugging/` only for a confirmed, reusable failure pattern or diagnostic procedure that code and tests do not explain.
* Follow KISS, DRY, YAGNI - Don't overengineer a simple change.
* When you deliberately accept a meaningful shortcut, record its limit and measurable upgrade trigger:

  ```text
  # ponytail: <what was skipped or simplified>
  # Upgrade to <what to build instead> if <measurable trigger condition>
  ```

  A ponytail is not a TODO or permission for a defect.
* When the developer attaches a screenshot or image, use its mounted `/mnt/...` path. Translate a supplied Windows drive path to its WSL mount when possible, for example `C:\path\image.png` to `/mnt/c/path/image.png`. If no mounted path is available, ask for the file again.

## Security

Claude Code, its plugins, and their tools execute with the user's operating-system privileges. Project trust and role prompts are controls, not an operating-system sandbox.

Do not read or print secret values, private keys, production dumps, local authentication stores, or unrelated personal data. Keep credentials out of repository files, the wiki, prompts, and logs.
