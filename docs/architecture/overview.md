# Architettura Piantee — Cloudflare Fresh Start

**Sistema adottato:** Cloudflare Worker `piantee` + Static Assets + database D1 `piantee-db` (UE), con Kinde come unico provider d'identità. Nessuna dipendenza runtime da Firebase, Vercel o Cloudflare Access. `main`, CI e deployment live devono essere verificati separatamente; vedere il [registro provider](../operations/external-services-register.md).

- `cloudflare/site/`: catalogo pubblico (API `GET /api/v1/catalog`, categorie e dettaglio) e gestionale Mobile First per l'amministratore (`admin.html`, `admin.js`).
- `cloudflare/worker/index.js`: router delle API; la vista D1 `public_catalog` è l'unica fonte di dati pubblici. Tutte le route amministrative richiedono una sessione valida dell'unico proprietario Kinde.
- `cloudflare/worker/kinde-auth.js`: Authorization Code con PKCE, `state` e `nonce`, verifica ID token RS256 e subject owner, sessione HTTP-only firmata; Kinde gestisce le password, che non sono conservate nel Worker o in D1.
- `cloudflare/worker/admin-inventory.js`, `admin-writes.js`, `admin-cultivation.js`: letture private, creazione/modifica di taxa, cultivar, esemplari, pubblicazione/ritiro, lotti con CAS e diario append-only. Non esporre note private nelle API pubbliche.
- `cloudflare/migrations/0001_initial.sql` e `0002_publication_version.sql`: schema relazionale, vincoli, prenotazioni dei codici e versione della pubblicazione. Le migrazioni configurano lo **schema**, non importano record.
- `cloudflare.config.ts`, `vite.config.mjs`, `scripts/build-cloudflare-site.mjs`, `scripts/assemble-cloudflare-output.mjs`: build verificata con allowlist degli asset, senza includere codice server o secret nella distribuzione statica.
- `.github/workflows/ci.yml`: unità/contratti, Chrome E2E isolato, workerd+D1 locale, packaging, CodeQL e Canonical Verification. Le PR non pubblicano il Worker; su `main` il job Publish autorizzato distribuisce automaticamente il Build Output verificato, senza migrazioni D1.

**Verifiche e limiti:** lo schema D1 v1/v2, le route e le protezioni principali sono coperti dai test. In Production sono stati osservati in passato login e logout owner; gli smoke automatici verificano asset/API anonime, non un nuovo login autenticato o CRUD reale. Non inferire da questi test la revoca server-side di cookie copiati, il restore o la UX su dispositivi fisici. Per deployment, binding, dati e prove provider correnti consultare il [registro servizi](../operations/external-services-register.md) e le issue [CF-09 #42](https://github.com/gernotfound/piante/issues/42), [CF-05 #38](https://github.com/gernotfound/piante/issues/38) e [CF-08 #41](https://github.com/gernotfound/piante/issues/41).

**Legacy:** Firebase, Vercel e Cloudflare Access non fanno parte del runtime; lo stato della cancellazione Firebase è una prova esterna datata, non una proprietà del repository. Le risorse TheLogBook restano distinte e fuori perimetro.

Per i contratti effettivi consultare [API](cloudflare-api.md), [schema](cloudflare-data-model.md), codice e test.
