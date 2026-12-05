#!/usr/bin/env node
// scripts/repository-audit.mjs
//
// Registry-driven governance audit (ADR-ECO-005 / plan section A3, ticket ECO-003 and OPS-001).
//
// Scope is no longer a hard-coded repository array. It is derived from the canonical ecosystem
// registry (agentic-sdlc-kit/ecosystem/registry.json, fetched at a configurable ref), and the
// report distinguishes registered-but-missing, inaccessible, adopted / partially-adopted /
// not-adopted / blocked / archived, coverage denominators, credential scope and drift:
//
//   Drift items (OPS-001):
//     - Kit-to-Mod provenance: the pinned Kit commit in agentic-mods/plugins/PROVENANCE.json
//       must be a real Kit commit.
//     - The npm-release delegation pin used by this repository's npm-release.yml must exist on
//       npm-release-kit (tag or SHA).
//     - Workflow `uses:` references in this repository must be pinned to full commit SHAs.
//     - Reusable workflow caller evidence: a code search for references to this repository's
//       workflows (reported, not a failure; absence of callers is expected pre-adoption).
//
// Fail-closed rules:
//   - AUDIT_TOKEN must be set (the default GITHUB_TOKEN only sees this repository).
//   - The registry must be fetchable and parseable.
//   - A registered, audit:true repository that is missing or inaccessible is a HARD failure:
//     the registry is the source of truth and it must not lie.
// Marker gaps (missing CODEOWNERS, dependabot, ...) are reported, not failures, as before.
//
// Usage (from the repository-audit workflow):
//   node scripts/repository-audit.mjs
// Env:
//   AUDIT_TOKEN     required — fine-grained PAT, read-only access to audited repositories
//   REGISTRY_REF     optional — ref of agentic-sdlc-kit to read ecosystem/registry.json from
//                    (default: main)

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const REGISTRY_REPO = 'shubhamtaywade82/agentic-sdlc-kit';
const REGISTRY_PATH = 'ecosystem/registry.json';
const KIT_REPO = 'shubhamtaywade82/agentic-sdlc-kit';
const MODS_REPO = 'shubhamtaywade82/agentic-mods';
const NPM_RELEASE_KIT_REPO = 'shubhamtaywade82/npm-release-kit';
const ACCOUNT = 'shubhamtaywade82';

const TOKEN = process.env.AUDIT_TOKEN;
const REGISTRY_REF = process.env.REGISTRY_REF || 'main';

if (!TOKEN) {
  console.error('::error::AUDIT_TOKEN is not set; the audit cannot read the registered repositories');
  process.exit(1);
}

function gh(...args) {
  const r = spawnSync('gh', ['api', ...args], {
    encoding: 'utf8',
    env: { ...process.env, GH_TOKEN: TOKEN },
  });
  let json = null;
  try {
    json = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    json = null;
  }
  return { ok: r.status === 0, json, raw: (r.stdout || '').trim() };
}

const summary = [];
const errors = [];
const emit = (line) => {
  summary.push(line);
  console.log(line);
};

// ---------------------------------------------------------------------------
// 1. Fetch the canonical registry (fail closed)
// ---------------------------------------------------------------------------
const registryResp = gh(`repos/${REGISTRY_REPO}/contents/${REGISTRY_PATH}?ref=${REGISTRY_REF}`);
if (!registryResp.ok || !registryResp.json || !registryResp.json.content) {
  console.error(`::error::cannot read ${REGISTRY_REPO}/${REGISTRY_PATH}@${REGISTRY_REF} — the audit scope source is unreachable`);
  process.exit(1);
}
let registry;
try {
  registry = JSON.parse(Buffer.from(registryResp.json.content, 'base64').toString('utf8'));
} catch (err) {
  console.error(`::error::registry does not parse as JSON: ${String(err)}`);
  process.exit(1);
}
if (!Array.isArray(registry.repositories) || registry.repositories.length === 0) {
  console.error('::error::registry has no repositories array; refusing to audit an empty scope');
  process.exit(1);
}

const registered = registry.repositories;
const audited = registered.filter((r) => r.audit === true);
const inv = registry.inventoryEvidence || {};

emit(`## Registry-driven repository governance audit`);
emit('');
emit(`- Registry: \`${REGISTRY_REPO}/${REGISTRY_PATH}@${REGISTRY_REF}\``);
emit(`- Registered: **${registered.length}**; in audit scope (\`audit: true\`): **${audited.length}**`);
emit(`- Credential: AUDIT_TOKEN (fine-grained, read-only). The default GITHUB_TOKEN only sees this repository, so the audit refuses to run without it.`);
emit(`- Coverage statement from the registry inventory: ${inv.coverage || '(none recorded)'}`);
emit(`- Registry confidence: **${inv.confidence || 'unknown'}** (scan date ${(inv.scanDate || 'unknown')})`);
emit('');

// ---------------------------------------------------------------------------
// 2. Per-repository governance table (registered + audited)
// ---------------------------------------------------------------------------
const exists = (slug, path) => gh(`repos/${slug}/contents/${path}`).ok;

const rows = [];
const missing = [];
let reachable = 0;

for (const repo of registered) {
  const slug = repo.repository;
  const meta = gh(`repos/${slug}`);
  if (!meta.ok || !meta.json) {
    missing.push(slug);
    rows.push(`| ${repo.name} | ${slug} | MISSING/INACCESSIBLE | ${repo.adoptionStatus} | ${repo.confidence} | | | | | | |`);
    continue;
  }
  if (repo.audit !== true) {
    // Reachable but out of audit scope: recorded, not audited (adjacent/unverified entries).
    rows.push(`| ${repo.name} | ${slug} | out of scope (registry \`audit: false\`) | ${repo.adoptionStatus} | ${repo.confidence} | | | | | | |`);
    continue;
  }
  reachable += 1;
  const m = meta.json;
  const branch = m.default_branch || '-';
  const isArchived = m.archived === true;

  const rulesets = gh(`repos/${slug}/rulesets`);
  const rulesetCount = Array.isArray(rulesets.json) ? rulesets.json.length : '?';
  let classic = 'none';
  if (gh(`repos/${slug}/branches/${encodeURIComponent(branch)}/protection`).ok) classic = 'classic';

  const dependabot = exists(slug, '.github/dependabot.yml') ? 'yes' : 'no';
  const codeowners =
    exists(slug, '.github/CODEOWNERS') || exists(slug, 'CODEOWNERS') || exists(slug, 'docs/CODEOWNERS')
      ? 'yes'
      : 'no';
  const securityMd = exists(slug, 'SECURITY.md') || exists(slug, '.github/SECURITY.md') ? 'yes' : 'no';
  const codeql = exists(slug, '.github/workflows/codeql.yml') ? 'yes' : 'no';

  const releaseResp = gh(`repos/${slug}/releases/latest`);
  const release = releaseResp.ok && releaseResp.json && releaseResp.json.tag_name ? releaseResp.json.tag_name : 'none';

  const sa = m.security_and_analysis || {};
  const secretScanning = sa.secret_scanning ? sa.secret_scanning.status : 'n/a';
  const depSecurity = sa.dependabot_security_updates ? sa.dependabot_security_updates.status : 'n/a';

  rows.push(
    `| ${repo.name} | ${slug} | ${isArchived ? 'ARCHIVED' : `reachable, protection: ${classic}+${rulesetCount} rulesets`} | ${repo.adoptionStatus} | ${repo.confidence} | ${dependabot} | ${codeowners} | ${securityMd} | ${codeql} | ${secretScanning}/${depSecurity} | ${release} |`,
  );
}

emit(`| repository | slug | reachability | adoption status | confidence | dependabot | CODEOWNERS | SECURITY.md | CodeQL | secret scanning/dependabot sec | latest release |`);
emit(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
for (const row of rows) emit(row);
emit('');

if (missing.length > 0) {
  for (const slug of missing) errors.push(`registered repository missing or inaccessible: ${slug}`);
  emit(`**Missing/inaccessible registered repositories (hard failure):** ${missing.join(', ')}`);
  emit('');
}

// ---------------------------------------------------------------------------
// 3. Distribution-path checks per repository class (from the registry itself)
// ---------------------------------------------------------------------------
emit(`### Distribution paths (per repository class, from the registry)`);
emit('');
emit(`| repository | distribution | path | exists |`);
emit(`| --- | --- | --- | --- |`);
const distributionIssues = [];
for (const repo of registered) {
  for (const dist of repo.distributions || []) {
    if (!dist.path) continue;
    const ok = exists(repo.repository, dist.path.replace(/\/+$/, ''));
    if (!ok) distributionIssues.push(`${repo.name}: ${dist.type} path ${dist.path} not found`);
    emit(`| ${repo.name} | ${dist.type} | ${dist.path} | ${ok ? 'yes' : 'NO'} |`);
  }
}
emit('');
if (distributionIssues.length > 0) {
  for (const issue of distributionIssues) errors.push(`distribution path missing: ${issue}`);
  emit(`**Distribution path failures (hard failure):** ${distributionIssues.join('; ')}`);
  emit('');
}

// ---------------------------------------------------------------------------
// 4. Active repositories missing from the registry (when the token can see them)
// ---------------------------------------------------------------------------
emit(`### Active ${ACCOUNT} repositories not present in the registry`);
emit('');
const registeredSlugs = new Set(registered.map((r) => r.repository));
const unregistered = [];
for (let page = 1; page <= 5; page += 1) {
  const listResp = gh(`users/${ACCOUNT}/repos?per_page=100&page=${page}&type=owner&sort=pushed`);
  if (!listResp.ok || !Array.isArray(listResp.json)) break;
  for (const item of listResp.json) {
    if (item.fork || item.archived) continue;
    const slug = item.full_name;
    if (!registeredSlugs.has(slug)) unregistered.push(slug);
  }
  if (!listResp.json.length || listResp.json.length < 100) break;
}
if (unregistered.length === 0) {
  emit(`None visible to this token. (The registry intentionally records only the evidence-linked subset; \`zai-ci-bridge\` is adjacent/unverified and excluded from audit scope.)`);
} else {
  emit(`Reported for reconciliation only — the registry records the evidence-linked subset by design; these are visible-and-active but unregistered:`);
  emit('');
  for (const slug of unregistered.slice(0, 40)) emit(`- ${slug}`);
  if (unregistered.length > 40) emit(`- … and ${unregistered.length - 40} more`);
}
emit('');
emit(`**Coverage denominator:** ${registered.length} registered / ${audited.length} in audit scope / ${reachable} reachable and audited this run. Partial visibility is never presented as a complete inventory.`);
emit('');

// ---------------------------------------------------------------------------
// 5. Drift checks (OPS-001)
// ---------------------------------------------------------------------------
emit(`### Ecosystem drift checks`);
emit('');
const drift = [];
const driftOk = (msg) => emit(`- ✅ ${msg}`);
const driftWarn = (msg) => {
  drift.push(msg);
  emit(`- ⚠️ ${msg}`);
};

// 5a. Kit-to-Mod provenance pin.
const provenanceResp = gh(`repos/${MODS_REPO}/contents/plugins/PROVENANCE.json`);
if (!provenanceResp.ok) {
  driftWarn(`cannot read ${MODS_REPO}/plugins/PROVENANCE.json`);
} else {
  try {
    const provenance = JSON.parse(Buffer.from(provenanceResp.json.content, 'base64').toString('utf8'));
    const commit = provenance.commit;
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) {
      driftWarn(`PROVENANCE.json commit "${String(commit)}" is not a 40-hex SHA`);
    } else if (gh(`repos/${KIT_REPO}/commits/${commit}`).ok) {
      driftOk(`Mods vendored-plugin provenance pin ${commit.slice(0, 10)} is a real Kit commit`);
    } else {
      driftWarn(`Mods provenance pin ${commit.slice(0, 10)} is NOT a Kit commit (stale pin)`);
    }
  } catch (err) {
    driftWarn(`cannot parse PROVENANCE.json: ${String(err)}`);
  }
}

// 5b. The npm-release delegation pin used by this repository must exist.
const npmReleaseYml = readFileSync('.github/workflows/npm-release.yml', 'utf8');
const pinMatch = /uses:\s*shubhamtaywade82\/npm-release-kit\/\.github\/workflows\/npm-publish\.yml@([^\s]+)/.exec(
  npmReleaseYml,
);
if (!pinMatch) {
  driftWarn('npm-release.yml does not delegate to npm-release-kit (ADR-ECO-004 violated)');
} else {
  const pin = pinMatch[1];
  if (/^[0-9a-f]{40}$/.test(pin)) {
    if (gh(`repos/${NPM_RELEASE_KIT_REPO}/commits/${pin}`).ok) driftOk(`npm-release delegation pin ${pin.slice(0, 10)} exists on npm-release-kit`);
    else driftWarn(`npm-release delegation pin ${pin.slice(0, 10)} does not exist on npm-release-kit`);
  } else {
    const tag = gh(`repos/${NPM_RELEASE_KIT_REPO}/git/ref/tags/${pin}`);
    if (tag.ok) driftOk(`npm-release delegation tag ${pin} exists on npm-release-kit`);
    else driftWarn(`npm-release delegation tag ${pin} does not exist on npm-release-kit`);
  }
}

// 5c. Workflow action pins in this repository must be full SHAs.
let unpinned = 0;
for (const file of readdirSync('.github/workflows')) {
  if (!file.endsWith('.yml') && !file.endsWith('.yaml')) continue;
  for (const line of readFileSync(`.github/workflows/${file}`, 'utf8').split('\n')) {
    const m = /^\s*uses:\s*(\S+)\s*$/.exec(line);
    if (!m) continue;
    const ref = m[1];
    if (ref.startsWith('./') || ref.startsWith('docker://')) continue;
    const pin = ref.split('@')[1] || '';
    if (/^[0-9a-f]{40}$/.test(pin)) continue;
    driftWarn(`unpinned action reference in ${file}: ${ref} (pin to a full commit SHA)`);
    unpinned += 1;
  }
}
if (unpinned === 0) driftOk('all workflow action references in this repository are SHA-pinned');

// 5d. Reusable workflow caller evidence (reported, not a failure).
const search = gh(
  `search/code?q=${encodeURIComponent(`"${ACCOUNT}/engineering-workflows/.github/workflows" user:${ACCOUNT}`)}`,
);
if (search.ok && search.json && typeof search.json.total_count === 'number') {
  if (search.json.total_count > 0) driftOk(`code search finds ${search.json.total_count} reference(s) to these reusable workflows`);
  else driftWarn('no caller references these reusable workflows yet (engineering-workflows is not-adopted; adoption waves G4 pending)');
} else {
  emit('- ℹ️ reusable-workflow caller search unavailable this run (code search quota/visibility)');
}
emit('');

// ---------------------------------------------------------------------------
// 6. Result
// ---------------------------------------------------------------------------
if (errors.length > 0) {
  for (const e of errors) console.error(`::error::${e}`);
  emit(`**Audit verdict: FAIL — ${errors.length} hard error(s).**`);
} else {
  emit(`**Audit verdict: PASS.** ${audited.length} registered repositories in scope, ${reachable} audited, ${drift.length} drift warning(s).`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
}
process.exit(errors.length > 0 ? 1 : 0);
