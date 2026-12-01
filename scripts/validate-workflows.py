#!/usr/bin/env python3
"""Checks the shared workflows against the rules in docs/CONTRACTS.md.

Errors fail the check. Warnings are printed and do not.

Errors
  - a file that does not parse as YAML
  - no top-level permissions block, or a top-level grant other than contents: read
  - pull_request_target anywhere in a trigger
  - a reusable workflow (listed in REUSABLE) that declares any trigger other than workflow_call
  - a workflow without a name

Warnings
  - an action used by tag rather than by a full commit SHA
  - a workflow_call input without a description
  - a run step that interpolates a github.event field (untrusted text reaches the shell)
"""

from __future__ import annotations

import pathlib
import re
import sys

import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"

# Files that other repositories call. They may declare only workflow_call.
REUSABLE = {"node-ci.yml", "npm-release.yml", "ruby-ci.yml", "security.yml"}

SHA_PIN = re.compile(r"@[0-9a-f]{40}$")
EVENT_INTERPOLATION = re.compile(r"\$\{\{\s*github\.event\.")


def triggers_of(data: dict) -> dict:
    # PyYAML reads the bare key `on` as the boolean True.
    raw = data.get("on", data.get(True, {}))
    if isinstance(raw, str):
        return {raw: None}
    if isinstance(raw, list):
        return {name: None for name in raw}
    return raw or {}


def check_file(path: pathlib.Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    name = path.name

    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        return [f"{name}: does not parse as YAML: {exc}"], []
    if not isinstance(data, dict):
        return [f"{name}: top level is not a mapping"], []

    if not data.get("name"):
        errors.append(f"{name}: no name")

    triggers = triggers_of(data)
    if "pull_request_target" in triggers:
        errors.append(f"{name}: pull_request_target is not allowed")

    perms = data.get("permissions")
    if perms is None:
        errors.append(f"{name}: no top-level permissions block")
    elif perms != {"contents": "read"}:
        errors.append(f"{name}: top-level permissions must be exactly contents: read, found {perms}")

    if name in REUSABLE and set(triggers) != {"workflow_call"}:
        errors.append(f"{name}: a reusable workflow may declare only workflow_call, found {sorted(triggers)}")

    call = triggers.get("workflow_call") or {}
    for input_name, spec in (call.get("inputs") or {}).items():
        if not (spec or {}).get("description"):
            warnings.append(f"{name}: input '{input_name}' has no description")

    for job_name, job in (data.get("jobs") or {}).items():
        for step in job.get("steps") or []:
            uses = step.get("uses")
            if uses and not SHA_PIN.search(uses):
                warnings.append(f"{name}: {job_name} uses {uses} by tag, not a full commit SHA")
            run = step.get("run")
            if run and EVENT_INTERPOLATION.search(run):
                warnings.append(f"{name}: {job_name} interpolates a github.event field into a run step")

    return errors, warnings


def main() -> int:
    files = sorted(WORKFLOWS.glob("*.yml"))
    if not files:
        print(f"no workflows found in {WORKFLOWS}", file=sys.stderr)
        return 1

    missing = REUSABLE - {f.name for f in files}
    total_errors: list[str] = []
    total_warnings: list[str] = []
    for path in files:
        errors, warnings = check_file(path)
        total_errors += errors
        total_warnings += warnings

    for line in total_warnings:
        print(f"warning: {line}")
    for name in sorted(missing):
        total_errors.append(f"{name}: listed as reusable but not present")
    for line in total_errors:
        print(f"error: {line}")

    print(f"checked {len(files)} workflow(s): {len(total_errors)} error(s), {len(total_warnings)} warning(s)")
    return 1 if total_errors else 0


if __name__ == "__main__":
    sys.exit(main())
