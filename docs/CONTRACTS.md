# Shared workflow contracts

This repository holds reusable workflows for the repositories in the GitHub ecosystem. Each contract states the
inputs, secrets, permissions, artifacts and failure behaviour of one workflow. A caller relies on these, so a
change to one is a breaking change: bump the caller's pinned ref, and do not edit a contract in place.

Status: version 1, unreleased. Nothing has been run from a real caller yet. Section F lists what is not verified.

## Global rules

1. **Explicit permissions.** Every workflow declares a top-level `permissions:` block. The only top-level grant is
   `contents: read`. A job that needs more declares it on that job, and the grant is listed in its section here.
2. **No `pull_request_target`.** Any workflow that checks out or runs pull-request code runs with `pull_request`
   semantics, so it has no secrets and no write token.
3. **Reusable files declare only `workflow_call`.** `scripts/validate-workflows.py` enforces this and the other rules
   below. The validator runs on every pull request to this repository.
4. **Fail closed.** No input skips a test, lint or typecheck. A step that cannot prove its claim exits non-zero.
5. **Callers pass trusted input only.** Inputs are interpolated into `run:` steps, so a caller must never pass pull
   request titles, bodies, branch names or comments into an input.
6. **Pinning.** A caller pins this repository by commit SHA. Actions are pinned by SHA where the SHA is known (see
   Section F). Other actions use a major tag until each is pinned.
7. **Repository policy stays in the repository.** A reusable workflow supplies common jobs. It does not decide
   branch protection, release approval or merge policy for the caller.

## A. `node-ci.yml`: Node.js CI

Caller owns: triggers, concurrency group, path filters.

| Input | Default | Meaning |
|---|---|---|
| `node-versions` | `["22","24"]` | JSON array, one matrix leg each |
| `package-manager` | `npm` | `npm` or `pnpm` |
| `pnpm-version` | `""` | Required when `package-manager` is `pnpm` |
| `install-command` | `""` | Empty uses `npm ci`, or `pnpm install --frozen-lockfile` |
| `verify-command` | `npm test` | The one command that proves the change. Chain lint and typecheck with `&&` |
| `working-directory` | `.` | Directory holding `package.json` |

- **Secrets:** none. **Permissions:** `contents: read`.
- **Artifacts:** none. The job summary lists each leg's outcome.
- **Failure:** `fail-fast` is off, so every matrix leg runs. Any failing step fails its leg.

Caller example:

```yaml
jobs:
  ci:
    uses: shubhamtaywade82/engineering-workflows/.github/workflows/node-ci.yml@<pinned-sha>
    with:
      verify-command: npm run lint && npm run typecheck && npm test
```

## B. `npm-release.yml`: npm release

Extracted from `agentic-sdlc-kit`'s `publish.yml`, which already separates verify, publish and release-assets.

| Input | Default | Meaning |
|---|---|---|
| `tag` | required | Release tag, `vMAJOR.MINOR.PATCH` |
| `resume` | `false` | Skip package versions already on npm, to finish a half-finished publish |
| `environment-name` | `npm-release` | GitHub environment the publish job runs in |
| `node-version` | `22` | Node.js version |
| `pnpm-version` | `""` | Empty for npm-only repositories |
| `npm-version` | `^11.21.0` | npm pinned for trusted publishing |
| `install-command` | `pnpm install --frozen-lockfile` | Dependency install |
| `preflight-command` | `""` | Optional release gate. It must fail closed on a tag and version mismatch |
| `verify-command` | `pnpm run verify` | Full verification before packing |
| `pack-command` | required | Writes the tarballs into `./release-tarballs` |

Jobs:
- **`verify`:** `contents: read` only, with no `id-token`. Checks out the tag, runs the preflight and verification,
  packs, writes `SHA256SUMS`, and uploads `npm-release-packages` for one day.
- **`publish`:** `id-token: write` and `contents: read`, in the named environment. Downloads the artifact, checks the
  checksums, and runs `npm publish --provenance --access public --ignore-scripts` for each tarball. It checks out
  nothing and installs nothing.
- **`release-assets`:** `contents: write`. Attaches the same tarballs and `SHA256SUMS` to the GitHub release, so a
  failed npm publish still leaves installable files.

- **Secrets:** none. Publishing uses npm trusted publishing (OIDC). There is no npm token in this workflow.
- **Caller prerequisites:** create the environment named by `environment-name`, and configure the npm trusted
  publisher for each package.

**Open question, blocking adoption.** The publish job runs inside a called workflow. Confirm that npm's trusted-
publisher setting accepts that job before any package moves to this contract. `agentic-sdlc-kit`'s `publish.yml` says
it is called only by `release-please.yml`, so the setting may name that caller and not this file. Check with a dry run
on a throwaway package.

## C. `ruby-ci.yml`: Ruby CI

Generalised from `ruby-agent-skills`' `reusable-ruby-ci.yml`. The specific smoke tests and governance scripts in that
file stay in `ruby-agent-skills`.

| Input | Default | Meaning |
|---|---|---|
| `ruby-version` | `3.3` | Ruby version |
| `working-directory` | `.` | Directory holding the `Gemfile` |
| `lint-command` | `bundle exec rubocop` | Empty skips linting |
| `test-command` | `bundle exec rake test` | Empty skips tests |
| `bundler-audit` | `true` | Run `bundle-audit check --update` |

- **Secrets:** none. **Permissions:** `contents: read`.
- **Failure:** the job refuses to pass when both `lint-command` and `test-command` are empty.

## D. `security.yml`: security checks

| Input | Default | Meaning |
|---|---|---|
| `codeql-languages` | `javascript-typescript` | CodeQL language. Empty skips CodeQL |
| `codeql-build-mode` | `none` | Use `none` for interpreted languages |
| `dependency-review` | `true` | Dependency review on pull requests only |

- **`codeql` job:** `actions: read`, `contents: read`, `security-events: write`.
- **`dependency-review` job:** `contents: read` and `pull-requests: read`. It runs only when the caller's event is
  `pull_request`.
- **Failure:** CodeQL findings are reported by CodeQL, and this workflow does not decide whether they block a merge.
  That is a branch-protection choice for the caller.

**Adoption caveat.** A repository with CodeQL *default setup* enabled cannot also run this advanced configuration.
GitHub rejects the upload. Disable default setup first, or do not call this section from that repository.

## E. `repository-audit.yml`: governance audit

Not reusable. It runs on a Monday schedule in this repository and on `workflow_dispatch`, and writes a table to the job
summary. It changes nothing.

- **Credential:** `AUDIT_TOKEN`, a fine-grained personal access token with read-only access to the listed repositories.
  The job refuses to run without it. The default token sees only this repository, so a run without it would show a
  partial picture.
- **Input:** `repos`, a JSON array of `owner/name`. The default is the 15 repositories in scope for this rollout.
- **Permissions:** `contents: read`.

## F. Not verified

- **Action tags.** Every action outside the kit's own workflows is pinned by a major tag, and the validator warns about
  it. `actions/dependency-review-action@v4` and `ruby/setup-ruby@v1` have not been checked against a real run. The
  kit's own `checkout`, `setup-node` and `pnpm/action-setup` pins are SHAs from `agentic-sdlc-kit`.
- **npm trusted publishing through a called workflow** (Section B).
- **Environments.** No in-scope repository uses a GitHub environment in a release workflow today. Create the
  environment before the first call. It is not verified that GitHub creates a missing environment automatically.
- **CodeQL default setup coexistence** (Section D).
- **Any run.** No caller has invoked these workflows yet. The validator checks structure only.

## Validation

`python3 scripts/validate-workflows.py` checks the rules in Global rules 1 to 3 and warns about rules 5 and 6. It runs in
`.github/workflows/validate.yml` on every pull request.
