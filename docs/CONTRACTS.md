# Shared workflow contracts

This repository holds reusable workflows for the repositories in the GitHub ecosystem. Each contract states the
inputs, secrets, permissions, artifacts and failure behaviour of one workflow. A caller relies on these, so a
change to one is a breaking change: bump the caller's pinned ref, and do not edit a contract in place.

Status: version 1, unreleased. Nothing has been run from a real caller yet. Section F lists what is not verified.

Ownership context (ADR-ECO-001 / ADR-ECO-004 / ADR-ECO-005, ecosystem plan): this repository owns generic
reusable Node/Ruby CI, security and governance workflows. npm publication is owned by `npm-release-kit` and is
only delegated to here. The governance audit derives its scope from the canonical ecosystem registry
(`agentic-sdlc-kit/ecosystem/registry.json`).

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
6. **Pinning.** A caller pins this repository by commit SHA. Every third-party action used here is pinned to a
   full commit SHA resolved from its major tag on 2026-12-05 (see Section F for the list and the update process).
   Delegation to npm-release-kit is pinned to the reviewed immutable commit
   `171d8cedb0e2c9786e96f83288db61cb5d79785e` (tag `v0.2.2`).
7. **Repository policy stays in the repository.** A reusable workflow supplies common jobs. It does not decide
   branch protection, release approval or merge policy for the caller.

## A. `node-ci.yml`: Node.js CI

Caller owns: triggers, concurrency group, path filters.

| Input | Default | Meaning |
|---|---|---|
| `node-versions` | `["22","24"]` | JSON array, one matrix leg each |
| `package-manager` | `npm` | `npm`, `pnpm`, or `bun` |
| `pnpm-version` | `""` | Required when `package-manager` is `pnpm` |
| `bun-version` | `latest` | Bun version when `package-manager` is `bun` |
| `install-command` | `""` | Empty uses `npm ci`, or `pnpm`/`bun install --frozen-lockfile` |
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

## B. `npm-release.yml`: npm release (delegates to npm-release-kit)

**This repository no longer contains an npm publication implementation** (ADR-ECO-004; plan tickets B2/G2/REL-003).
The workflow is a thin delegating wrapper that maps its inputs onto the pinned npm-release-kit contract
(`shubhamtaywade82/npm-release-kit/.github/workflows/npm-publish.yml@171d8cedb0e2c9786e96f83288db61cb5d79785e`,
the reviewed immutable commit behind tag `v0.2.2`). The previous verify/publish/release-assets implementation
extracted from the Kit's `publish.yml` was removed by REL-003.

| Input | Default | Meaning |
|---|---|---|
| `ref` | `''` | Git tag/branch/commit to publish; empty publishes the triggering commit |
| `dist-tag` | `latest` | npm dist-tag; cannot be a semantic version |
| `package-directory` | `.` | Directory with the publishable package.json |
| `install-directory` | `.` | Directory with the lockfile/workspace root |
| `package-manager` | `npm` | `npm` or `pnpm` |
| `node-version` | `24` | Node for verification and publication (22.14+ or 24) |
| `verify-script` | required | **package.json script name** run as the release gate (a script name, never a shell string) |
| `build-script` | `''` | Optional package.json build script name |
| `expected-package-name` | `''` | Optional exact package name assertion (monorepos) |
| `trusted-workflow-file` | required | Top-level caller workflow filename configured as the npm Trusted Publisher |
| `kit-ref` | the reviewed pin | npm-release-kit ref used for its validators |

- **Secrets:** `NPM_READ_TOKEN`, optional and read-only, for installing private dependencies. It is never used to
  publish. **Permissions:** the wrapper declares `contents: read`; the called workflow's publish job requires
  `id-token: write` — GitHub derives it from the caller's job context, and the caller must run the wrapper from a
  workflow whose repository allows OIDC token generation.
- **Caller prerequisites:** configure the npm Trusted Publisher for each package, naming the caller's top-level
  workflow file as `trusted-workflow-file`.
- **Migration from the removed implementation:** `tag` → `ref`; `verify-command` (a shell string) → `verify-script`
  (a package.json script name); `pack-command` / `install-command` / `preflight-command` are gone (npm-release-kit
  validates and packs the exact artifact itself); `environment-name` / `resume` are gone (npm-release-kit has no
  GitHub environment gate and republish-skipping is handled by its own registry verification).

**Open question, blocking production adoption (plan REL-001).** The publish job ultimately runs inside
npm-release-kit's reusable workflow, which this wrapper calls. Confirm the npm trusted-publisher setting accepts
that nested arrangement and that it names the top-level caller workflow file. Prove it with a disposable package
(`npm-release-kit/canary` is the vehicle) before any production package adopts this path.

Caller example:

```yaml
jobs:
  release:
    uses: shubhamtaywade82/engineering-workflows/.github/workflows/npm-release.yml@<pinned-sha>
    with:
      dist-tag: latest
      verify-script: verify:release
      trusted-workflow-file: release.yml
    secrets: inherit   # forwards the optional NPM_READ_TOKEN only
```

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

## E. `repository-audit.yml`: governance audit (registry-driven)

Not reusable. It runs on a Monday schedule in this repository and on `workflow_dispatch`, and writes a governance
report to the job summary. It changes nothing.

- **Scope:** derived from the canonical ecosystem registry, `agentic-sdlc-kit/ecosystem/registry.json`, read at the
  `registry-ref` input ref (default `main`). Audit scope is the set of registry entries with `audit: true`.
  There is no hard-coded repository array any more (plan A3 / ECO-003).
- **Credential:** `AUDIT_TOKEN`, a fine-grained personal access token with read-only access to the registered
  repositories (Metadata, Contents, Administration: read, secret-scanning alerts where present). The job refuses to
  run without it: the default token sees only this repository, and partial visibility must never be presented as a
  complete inventory.
- **Input:** `registry-ref`, the ref of `agentic-sdlc-kit` to read the registry from. Point it at a feature branch
  to preview that branch's proposed registry.
- **Permissions:** `contents: read`.
- **Hard failures:** missing `AUDIT_TOKEN`; unreachable/unparseable registry; a registered `audit: true`
  repository that is missing or inaccessible; a registered distribution path that does not exist.
- **Reported, not failures:** marker gaps (dependabot.yml, CODEOWNERS, SECURITY.md, CodeQL file, branch protection,
  latest release), adoption status per the registry (`adopted` / `dogfood` / `partially-adopted` / `not-adopted` /
  `blocked` / `archived` / `not-applicable`), confidence per entry, the registry's coverage statement, the coverage
  denominator (registered / in-scope / reachable-and-audited), active account repositories missing from the
  registry (for reconciliation; the registry records only the evidence-linked subset by design), and ecosystem
  drift items (OPS-001):
  - the Kit-to-Mod provenance pin (`agentic-mods/plugins/PROVENANCE.json` commit) must be a real Kit commit;
  - the npm-release delegation pin used by this repository must exist on npm-release-kit;
  - workflow `uses:` references in this repository must be pinned to full commit SHAs;
  - reusable-workflow caller evidence from a code search (no callers yet is expected pre-adoption, and is reported
    as drift, not as failure).

## F. Not verified

- **Action pins (G3).** All third-party actions are pinned to full commit SHAs resolved from their major tags on
  2026-12-05: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` (v7),
  `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` (v7),
  `actions/setup-python@ece7cb06caefa5fff74198d8649806c4678c61a1` (v6),
  `ruby/setup-ruby@7eaac3fe3108dfb746bef3a3c1a21344d57923c7` (v1.348.0),
  `github/codeql-action@915412ff23e8b7659517e607487dbeae018f2934` (v4) and
  `actions/dependency-review-action@2031cfc080254a8a887f58cffee85186f0e49e48` (v4.9.0). The pins have not been
  checked against a real run; re-verify them at every release. An automated Dependabot-style update process for
  these pins is future work (plan G3).
- **npm trusted publishing through a called workflow** (Section B), including the nested (wrapper → npm-release-kit)
  arrangement added by REL-003.
- **Environments.** No in-scope repository uses a GitHub environment in a release workflow today. Create the
  environment before the first call. It is not verified that GitHub creates a missing environment automatically.
- **CodeQL default setup coexistence** (Section D).
- **Any run.** No caller has invoked these workflows yet. The validator checks structure only.

## Validation

`python3 scripts/validate-workflows.py` checks the rules in Global rules 1 to 3 and warns about rules 5 and 6. It runs in
`.github/workflows/validate.yml` on every pull request.
