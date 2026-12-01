ENGINEERING WORKFLOW

Reusable GitHub Actions workflows for the repositories in this ecosystem. A repository calls them with `uses:`, and
keeps its own triggers, branch protection, release approval and merge policy.

| File | Purpose | Contract |
|---|---|---|
| `.github/workflows/node-ci.yml` | Node.js test matrix, with the verify command supplied by the caller | `docs/CONTRACTS.md` A |
| `.github/workflows/npm-release.yml` | Verify, publish with npm trusted publishing and provenance, and attach to the release | B |
| `.github/workflows/ruby-ci.yml` | Ruby lint, tests and bundler-audit | C |
| `.github/workflows/security.yml` | CodeQL and dependency review | D |
| `.github/workflows/repository-audit.yml` | Read-only governance audit across the ecosystem, written to the job summary | E |
| `.github/workflows/validate.yml` | Checks the shared workflows against the contracts on every pull request | Global rules |

Read `docs/CONTRACTS.md` before calling any workflow. It lists the inputs, the permissions, the failure behaviour, and
what has not been verified yet.

Validate locally:

```bash
python3 -m pip install pyyaml==6.0.2
python3 scripts/validate-workflows.py
```
