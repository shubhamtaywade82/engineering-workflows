ENGINEERING WORKFLOW

Reusable GitHub Actions workflows for the repositories in this ecosystem. A repository calls them with `uses:`,
keeps its own triggers, branch protection, release approval and merge policy, and pins this repository to a
reviewed commit SHA.

| File | Purpose | Contract |
|---|---|---|
| `.github/workflows/node-ci.yml` | Node.js test matrix, with the verify command supplied by the caller | `docs/CONTRACTS.md` A |
| `.github/workflows/npm-release.yml` | Thin delegating wrapper: npm publication is delegated to the pinned `npm-release-kit` release workflow (the sole npm publication authority, ADR-ECO-004) | B |
| `.github/workflows/ruby-ci.yml` | Ruby lint, tests and bundler-audit | C |
| `.github/workflows/security.yml` | CodeQL and dependency review | D |
| `.github/workflows/repository-audit.yml` | Registry-driven governance audit across the ecosystem, written to the job summary: scope comes from `agentic-sdlc-kit/ecosystem/registry.json`, with coverage denominators, adoption status and drift checks | E |
| `.github/workflows/validate.yml` | Checks the shared workflows against the contracts on every pull request | Global rules |

Read `docs/CONTRACTS.md` before calling any workflow. It lists the inputs, the permissions, the failure behaviour, and
what has not been verified yet.

Validate locally:

```bash
python3 -m pip install pyyaml==6.0.2
python3 scripts/validate-workflows.py
```
