# Changelog

All notable changes to this project are documented here. Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versioning follows [SemVer](https://semver.org/).

## [Unreleased]

### Added
- `gh-stack` skill (`@erikaax/gh-stack`, in the `workflow` plugin): GitHub's skill for stacked PRs with the `gh stack` CLI extension, vendored unmodified from github/gh-stack under its MIT license.
- Claude Code plugin marketplace (`.claude-plugin/marketplace.json`): the skills install as six plugins — `frontend`, `backend`, `workflow`, `docs`, `orchestration`, `spec-kit` — with `/plugin install <plugin> --marketplace ErikaAX08/erikas-skills`. `pnpm run validate` checks that every skill is in exactly one plugin.
- `pr-review` covers the full tech-lead review:
  - Every response is one report, written as the body of a GitHub review and posted with the review event of its verdict, so the body never tells anyone to approve or request changes. It states each fact once and names the PR author by GitHub login (`@login`), so GitHub notifies them: a bold decision line, a bullet only for each role that must act, a short summary with how to roll back, each actionable finding in at most four visible lines with its evidence folded under it, what is still open, and the checklist. "What was reviewed" (commits, CI, tests, ruled-out suspicions) is folded in `<details>`, and the machine record (verdict label, `event`, owner, outcome map, risks, rollback, SHAs, method, coverage) is an HTML comment GitHub does not render; checklist tags and anchors sit in inline comments. `check-report.mjs` rejects a missing record or an `event` that contradicts the verdict, a body that names the GitHub action, a finding that runs long, a ruled-out suspicion left visible, a `[prerequisite]` folded away, or a reader addressed as `you`.
  - The report is written for people, following [humanizer](https://github.com/blader/humanizer): the point first, the technical detail kept, every label translated, no filler, and no em or en dash in prose (`check-report.mjs` S03).
  - Non-gating work goes to a `[recommended]` checklist group: an `APPROVE` never lists a `[before-merge]` item other than a required approval.
  - Every report opens with what the PR changes and its main risks, and every finding carries a severity (`Critical`, `High`, `Medium`) derived from its category and impact, plus a concrete recommendation.
  - Findings supplied by another reviewer or tool are verified like any other candidate and each one is accounted for: confirmed, discarded with a reason, or out of scope.
  - Build and typecheck run alongside the tests, and environment configuration, containers, CI/CD pipelines, infrastructure as code, cloud permissions, external consumers, and missing kill switches are reviewed with evidence.
  - Reports end with a rollback statement, required approvals from `CODEOWNERS` and branch protection, a checklist anchored to findings (before merge, before deploy, after deploy), and a written post-deploy verification plan that the skill never executes. A green CI run never refutes a deploy-order, configuration, real-data, or rollout risk on its own.
  - Style, formatting, and naming stay out of scope (linters own them).

### Changed
- `pr-review` prints one verdict vocabulary everywhere — `APPROVE`, `APPROVE WITH SUGGESTIONS`, `REQUEST CHANGES`, `BLOCKED – PENDING VALIDATION`, `BLOCKED – PENDING DECISION` — in the report, the trace, and the evals, replacing the lowercase keys (`ready to merge`, `changes required`, `verification required`, `decision required`). `spec-kit-execute-tasks` routes on the new labels; reports in the old vocabulary are still parsed by the eval harness.
- `pre-pr-review` is renamed `pr-review` (`@erikaax/pr-review`), since it reviews any PR, not only the author's own before opening one. The trace variables are now `PR_REVIEW_TRACE` and `PR_REVIEW_TRACE_DIR`, and traces go to `~/.local/state/pr-review/`.
- Releases publish with npm trusted publishing (OIDC) instead of an `NPM_TOKEN` secret, after running the full test suite and checking that the tag matches the version; versions already on npm are skipped.
- The CLI moved from `bin/` to `cli/`, because Claude Code puts a plugin's `bin/` on the shell `PATH` and claude.ai refuses plugins that have one. The `erikas-skills` command is unchanged.

### Fixed
- `brand-guidelines` is now a real skill (`SKILL.md` + `@erikaax/brand-guidelines`) — before, its content lived in `README.md`, so assistants never discovered it and the CLI could not install it.
- The installer no longer copies repo-only files into users' projects: `package.json`, a skill's own `README.md`, `evals/` (with fixture `package.json` and `*.test.js` files a host test runner could pick up), and `test/` folders.
- The CI smoke test now runs the local CLI instead of the npm-published package, and steps fail on errors hidden behind a pipe.
- Spec Kit commands run shared scripts as `node <skills-root>/spec-kit-shared/scripts/…` — before, `node spec-kit-shared/scripts/…` ran against the user's project, where the installed kit does not live, and failed with "Cannot find module". `pnpm run validate` now rejects the bare form.

## [0.1.0] - 2026-08-30

### Added
- `pnpm` monorepo with 14 `@erikaax/*` packages (13 standalone skills + atomic `@erikaax/spec-kit` bundle).
- `erikas-skills` CLI (`bin/cli.mjs`): `install`, `list`, `validate` with targets `claude | opencode | cursor | windsurf | codex | all | dir` and `--global` support.
- Scripts `install.mjs`, `validate.mjs`, `sync-versions.mjs`.
- Skills: `frontend-architecture`, `frontend-design`, `backend-api-standards`, `verify-before-implement`, `pre-pr-review`, `code-architecture-explainer`, `code-documentation`, `git-commits`, `create-pull-request`, `latex-academic-reports`, `project-setup`, `brain-orchestrator`, `project-intelligence` + Spec Kit suite (7 skills + `spec-kit-shared`).
- `brand-guidelines` as a shared resource.
