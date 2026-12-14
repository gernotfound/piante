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
  assert.doesNotMatch(deployment, /--force|secrets-file|migrations apply/);
  assert.doesNotMatch(sections[0], /PIANTEE_CLOUDFLARE_API_TOKEN/);
});


test("Manutenzione: dispatch esplicito, stesso gate, archivio distinto e divieto di override",()=>{
  assert.match(ci,/options: \[publish, maintenance-enter, maintenance-exit\]/);
  assert.match(ci,/default: publish/);
  assert.match(ci,/node scripts\/verify-maintenance-packages\.mjs/);
  assert.match(ci,/sha256sum -c piantee-maintenance\.sha256/);
  const deploy=ci.split(/  deploy:\r?\n/)[1];
  assert.match(deploy,/publish\|maintenance-exit\) archive=piantee-output\.tgz/);
  assert.match(deploy,/maintenance-enter\) archive=piantee-maintenance\.tgz/);
  assert.match(deploy,/test "\$GITHUB_EVENT_NAME" = workflow_dispatch/);
  assert.match(deploy,/node scripts\/verify-live-release\.mjs maintenance-preflight/);
  assert.match(deploy,/node scripts\/verify-live-release\.mjs maintenance-postdeploy/);
  assert.ok(deploy.indexOf('!= "$verified_migrations_tree"')<deploy.indexOf("maintenance-preflight"));
  assert.match(deploy,/test -z "\$EXPECTED_VERSION\$MAINTENANCE_CONFIRMATION"/);
  assert.match(deploy,/buildContext\?\.mode.*= production/);
  assert.doesNotMatch(deploy,/--force|secrets-file|migrations apply/);
});

test("Preparazione WebKit distinta, limitata e obbligatoria", () => {
  const browser = ci.split(/  browser-e2e:\r?\n/)[1].split(/  cloudflare-native:\r?\n/)[0];
  assert.match(browser, /name: Installa dipendenze di sistema WebKit\s+timeout-minutes: 5[\s\S]*?playwright install-deps webkit/);
  assert.match(browser, /name: Installa WebKit dalla versione Playwright fissata\s+timeout-minutes: 3[\s\S]*?playwright install webkit/);
  assert.match(browser, /Acquire::Retries "2";/);
  assert.match(browser, /PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: '30000'/);
  assert.match(browser, /run: npm run test:browser/);
  assert.doesNotMatch(browser, /continue-on-error|\|\|\s*true/);
});
