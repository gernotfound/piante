import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const ci = read("../../.github/workflows/ci.yml");
const pkg = JSON.parse(read("../../package.json"));
const depends = read("../../.github/dependabot.yml");
test("Solo toolchain, configurazioni e workflow autorizzati", () => {
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ["@cloudflare/vite-plugin", "cf", "playwright", "vite"]);
  for (const key of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    assert.deepEqual(Object.keys(pkg[key] ?? {}), [], "Dipendenza runtime non prevista: " + key);
  }
  assert.deepEqual(readdirSync(new URL("../../.github/workflows/", import.meta.url)).sort(), ["ci.yml"]);
  const configFiles = readdirSync(new URL("../../", import.meta.url), { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(?:jsonc?|ya?ml|toml|rules|[cm]?js|ts)$/.test(entry.name)
      && entry.name !== "package-lock.json")
    .map(entry => entry.name).sort();
  assert.deepEqual(configFiles, ["cloudflare.config.ts", "package.json", "vite.config.mjs"]);
  assert.doesNotMatch(ci, /service[_-]?account/i);
});
test("CI Cloudflare richiede unit, browser, D1, packaging e CodeQL", () => {
  assert.match(ci, /name: Canonical Verification/);
  assert.match(ci, /needs: \[check, browser-e2e, cloudflare-native, cloudflare-package, codeql\]/);
  for(const key of ["CHECK_RESULT","BROWSER_RESULT","NATIVE_RESULT","PACKAGE_RESULT","CODEQL_RESULT"]) {
    assert.match(ci, new RegExp(key + ":"));
    assert.match(ci, new RegExp('\\$' + key.replace(/./g, x=>x) + '"'));
  }
  assert.match(ci, /name: Security \/ CodeQL/);
  assert.match(ci, /queries: security-extended/);
  assert.match(ci, /permissions:\s*\n\s+contents: read/);
  for(const action of [...ci.matchAll(/uses:\s*([^\s#]+)/g)].map(x=>x[1])) {
    assert.match(action, /@[0-9a-f]{40}$/, "Azione non fissata a SHA: " + action);
  }
  assert.match(ci, /persist-credentials: false/);
});
test("Dipendenze aggiornate settimanalmente", () => {
  assert.match(depends, /package-ecosystem: npm/);
  assert.match(depends, /package-ecosystem: github-actions/);
  assert.equal((depends.match(/interval: weekly/g) || []).length, 2);
});

test("Il rilascio usa solo main verificato e lo stesso pacchetto, senza credenziali nelle PR", () => {
  const sections = ci.split(/  deploy:\r?\n/);
  assert.equal(sections.length, 2, "Il job di pubblicazione deve comparire una volta");
  const deployment = sections[1];
  assert.match(deployment, /needs: \[canonical, cloudflare-package\]/);
  assert.match(deployment, /github\.ref == 'refs\/heads\/main'/);
  assert.match(deployment, /github\.event_name != 'pull_request'/);
  assert.match(deployment, /needs\.canonical\.result == 'success'/);
  assert.match(deployment, /environment: piantee-production/);
  assert.match(deployment, /sha256sum -c piantee-output\.sha256/);
  assert.match(deployment, /deploy --prebuilt --no-provision/);
  assert.match(deployment, /verify-live-release\.mjs preflight/);
  assert.match(deployment, /verify-live-release\.mjs postdeploy/);
  assert.match(deployment, /verified_migrations_tree="[0-9a-f]{40}"/);
  assert.match(deployment, /git rev-parse --verify "\$\{GITHUB_SHA\}:cloudflare\/migrations"/);
  assert.ok(deployment.indexOf('!= "$verified_migrations_tree"')<deployment.indexOf("verify-live-release.mjs preflight"));
  assert.match(deployment, /GITHUB_SHA="\$previous" node scripts\/verify-live-release\.mjs postdeploy\s+echo "::notice::La versione applicativa live è invariata e gli asset sono verificati/);
  // Sole, owner-authorized recovery exception, pinned to the exact rehearsal.
  // Remove this exception and restore the unconditional assertion after adoption.
  const adoption = [
    '          # Owner-authorized, single-use adoption of the exact CF-08 rehearsal versions.',
    '          if [[ "$previous" == "53c75f93cfa351562281708a010e9f984db91a92" ]]; then',
    '            node scripts/verify-cf08-adoption.mjs',
    '            args+=(--force)',
    '          fi'
  ].join("\n");
  assert.equal(deployment.split(adoption).length, 2, "Eccezione CF-08 esatta e unica");
  assert.ok(deployment.indexOf(adoption) > deployment.indexOf("verify-live-release.mjs preflight"));
  assert.ok(deployment.indexOf(adoption) < deployment.indexOf('./node_modules/.bin/cf "${args[@]}"'));
  assert.doesNotMatch(deployment.replace(adoption,""), /--force|secrets-file|migrations apply/);
  assert.doesNotMatch(sections[0], /PIANTEE_CLOUDFLARE_API_TOKEN/);
});
