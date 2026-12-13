# Piantee

Catalogo botanico pubblico e gestionale personale con una sola identità amministrativa, senza e-commerce. Fresh Start su Cloudflare Workers, Static Assets, D1 (SQL) e Kinde.

## Architettura

- `cloudflare/site/`: sito pubblico e area privata Mobile First (320 px). Catalogo anonimo tramite API pubblica; gestione owner di profili botanici, esemplari, pubblicazioni, lotti, diario, misurazioni, collocazioni, interventi e operazioni multiple.
- `cloudflare/worker/`: API isolate con controlli di sessione Kinde su tutte le route private.
- `cloudflare/migrations/`: sequenza SQL completa dello schema D1, da applicare in ordine; per relazioni e invarianti vedere il [modello dati](docs/architecture/cloudflare-data-model.md). Nessuna importazione di dati preesistenti.
- `cloudflare.config.ts`: Worker `piantee`, D1 `piantee-db`, configurazione Kinde separata da TheLogBook.
- `tests/`: unit/contratti, browser E2E, Worker+D1 nativi con workerd. `scripts/`: build Cloudflare con allowlist e controlli sugli asset privati.

Per i contratti e le istruzioni operative consultare l'[indice della documentazione](docs/README.md).

## Comandi

`npm run check`, `npm run build`, `npm test`, `npm run test:browser`, `npm run build:cloudflare:cf`, `npm run test:cloudflare`.

Per i test browser locali installare i motori di Playwright con `npx playwright install chromium webkit` (su Linux, se necessario, aggiungere `--with-deps`). La CI usa Chrome preinstallato e WebKit dalla versione Playwright fissata.

La build locale Cloudflare non pubblica risorse. Su GitHub, il workflow su `main` pubblica il solo Worker `piantee` **dopo** Canonical Verification, oppure salta il deploy se il rilascio live è verificato e invariato; non esegue migrazioni D1. Nessun sito di sviluppo pubblico. Per lo stato live e le limitazioni dei collaudi consultare il [registro servizi](docs/operations/external-services-register.md); codice, CI e deployment non provano da soli il funzionamento autenticato.

L'accesso amministrativo usa Kinde, email/password e **un solo account** creato manualmente. Il prodotto **non prevede** registrazioni pubbliche: self-signup da mantenere disabilitato nel tenant, il cui stato corrente va ricontrollato dal provider. Campi botanici sconosciuti non vengono inventati, note private non entrano nella vista pubblica e le fotografie devono corrispondere alla pianta reale.
