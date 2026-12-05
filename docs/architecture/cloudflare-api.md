# Piantee — contratto API Cloudflare Workers

**Architettura adottata al 30/11/2026:** un Worker `piantee`, Static Assets, D1 `piantee-db`, unico proprietario autenticato con Kinde. Nessun Firebase Auth, Cloudflare Access o Vercel nel runtime. Questo documento è una mappa dei contratti: la fonte determinante rimane `cloudflare/worker/` con i test, mentre il [registro provider](../operations/external-services-register.md) distingue il codice dal deployment effettivo.

## Letture pubbliche

| Metodo e percorso | Contratto |
| --- | --- |
| `GET /api/v1/catalog` | Lista solo dalla vista SQL `public_catalog`: `{items, nextCursor}`; ordinamento `published_at DESC, id DESC`, pagina standard 20, massimo 40 |
| `GET /api/v1/catalog/categories` | Categorie distinte dei soli esemplari pubblicati, massimo 200 |
| `GET /api/v1/catalog/:id` | Dettaglio di un esemplare pubblicato; 404 per un ID non visibile o inesistente |

La lista accetta solo `limit`, `cursor`, `q` (max 80 caratteri) e `category` (max 120). `q` ricerca nome botanico, nome scientifico, cultivar e codice; `#` limita al codice. Caratteri `%`, `_` e `!` sono trattati letteralmente, non come wildcard. `category` usa `COLLATE NOCASE` SQLite (ASCII). I filtri sono applicati al medesimo cursore di paginazione; parametri ignoti, duplicati o invalidi causano 400. Nessuna ricerca nelle tabelle private.

Il Worker seleziona solo colonne pubbliche della vista e ricostruisce ogni JSON mediante allowlist esplicita. Non pubblica note interne, provenienza privata, lotti, posizione o diario. Risposte JSON con `Cache-Control: no-store, max-age=0` e `X-Content-Type-Options: nosniff`; database assente, binding errato o query non conforme producono **503**, mai un falso catalogo vuoto. Gli endpoint `/api/*` non cadono nel fallback di Static Assets.

## Identità e accesso amministrativo

- `GET /api/auth/login`: avvio del login Kinde per l'owner, Authorization Code + PKCE, cookie di flow host-only e verifica di `state`.
- `GET /api/auth/callback`: scambio del codice, verifica ID token RS256, issuer, audience, `azp`, nonce, tempi e `sub` dell'unico proprietario; crea sessione firmata HTTP-only solo dopo tutte le verifiche. Le richieste token e JWKS usano `redirect: "manual"` con rifiuto esplicito dei 3xx e timeout di 10 s per richiesta (anche durante la lettura del body). Il Worker limita in streaming le risposte decodificate a 32.000 byte per token e 64.000 per JWKS, annulla la lettura eccedente e fallisce chiuso senza retry del codice OAuth. Non registrare dati OAuth né dettagli personali.
- `POST /api/auth/logout`: controllo di origine/same-origin, scadenza dei cookie Piantee e ritorno al logout Kinde; una copia preesistente di una sessione firmata non è per questo revocata server-side.
- `GET /api/v1/admin/session`: `{authenticated:true}` solo con sessione owner valida. Le altre API private applicano la stessa verifica **prima** di accedere al D1; 403 se anonimo o non owner. Nessuna policy Cloudflare Access né UID Firebase sblocca l'amministrazione.

## Gestione privata

| Area | Operazioni disponibili nel Worker |
| --- | --- |
| Taxa e cultivar | Elenco/dettaglio di taxa; creazione e modifica con validazione. Elenco, creazione e modifica cultivar associate a un taxon. La lista privata cultivar comprende nome, note del frutto, impollinazione, temperatura minima, note sul freddo, URL della fonte e versione CAS: i campi sono gestiti solo dopo verifica Kinde owner |
| Esemplari | Elenco/dettaglio privati, creazione e modifica, prenotazione atomica del codice, pubblicazione e ritiro dalla vista pubblica |
| Lotti di semina | Elenco/dettaglio, creazione e modifica con controllo versione/CAS, collegamento a taxon coerente |
| Diario | Elenco paginato e aggiunta eventi manuali append-only per esemplare; nessuna cancellazione del diario tramite API |

Le scritture richiedono JSON valido e controlli `Origin`/`Sec-Fetch-Site`, con errori distinti per input invalido, conflitto e indisponibilità del D1. `version`/CAS protegge aggiornamenti concorrenti, i codici sono riservati con vincoli SQL, la publication version richiede `0002_publication_version.sql`. Pubblicazione e ritiro eseguono mutazione CAS e lettura della versione/visibilità nello stesso `DB.batch()` transazionale: la ricevuta descrive l'operazione appena eseguita, anche se una modifica successiva interviene prima della risposta HTTP. Un ritiro già effettuato (anche con versione corrente) restituisce 409, un esemplare inesistente 404; non incrementare versioni se non cambia la pubblicazione. Nel ritiro il Worker corregge inoltre nello stesso batch la data `specimens.updated_at` sovrascritta dal trigger SQL già installato, così l'ordinamento e i cursori dell'inventario non retrocedono. Nessuna migration dello schema è necessaria. La verifica della ricevuta non prova l'assenza di un commit quando la risposta va persa. Non introdurre cancellazioni distruttive senza rivedere i vincoli del diario. Le ricevute attese sono `{id,version:1}` per le creazioni (anche `code` per l'esemplare), `{id,version}` per PATCH, `{id,published,version}` per la pubblicazione/ritiro e `{id,specimen_id,origin,kind,event_on}` per il diario. Il frontend verifica il contratto e conserva i campi quando l'esito non è confermato; una risposta mancante o un 503 dopo commit non dimostrano che la scrittura non sia avvenuta. Nel codice di questa revisione, le cinque API di creazione (`taxa`, `cultivars`, `specimens`, `seed-lots`, `journal`) accettano un `id` UUID v4 opzionale generato dal client: ripetendo lo stesso POST con identico ID e contenuto si ottiene la stessa ricevuta 201, senza duplicare righe o prenotare nuovi codici. Se il contenuto è cambiato o la scheda è stata successivamente modificata, la ripetizione restituisce 409, non una conferma ambigua. Il frontend conserva lo stesso UUID finché il modulo non riceve una ricevuta valida, anche dopo una risposta HTTP persa. I client precedenti che omettono `id` conservano il comportamento originario senza garanzia di idempotenza: non sono previsti retry automatici. Un modulo distrutto o una pagina ricaricata non conservano necessariamente la stessa operazione pendente; prima di ricreare verificare se i dati siano già stati salvati. Nessuna migration SQL è richiesta. L'UI reale è in `cloudflare/site/admin.js`; non dedurre dalla presenza del codice l'avvenuta esecuzione di un CRUD produttivo.

## Verifiche e limiti

Le PR [#54](https://github.com/gernotfound/piante/pull/54), [#55](https://github.com/gernotfound/piante/pull/55), [#69](https://github.com/gernotfound/piante/pull/69) sono integrate; sulla v7 del solo Worker `piantee` sono stati osservati login Kinde owner, sessione autenticata e logout browser (prove separate del 30/11). **Non sono stati provati** CRUD su D1 reale, recovery, revoca server-side di cookie copiati, più dispositivi o la stessa procedura dopo un nuovo deployment. [CF-09 #42](https://github.com/gernotfound/piante/issues/42) resta aperta.

I test `tests/contracts/`, `tests/native/cloudflare-runtime.test.js` e `tests/e2e/cloudflare-site.test.js` usano dati sintetici, SQLite/workerd locale e Chrome isolato. Non costituiscono prove di login reale o di configurazione provider. Per un nuovo rilascio servono gate CodeQL/Canonical Verification sull'esatto SHA, squash merge con autorizzazione specifica, CI post-merge, deployment automatico sul solo Worker Piantee dopo i gate e smoke runtime distinti. Il proprietario ha autorizzato il deploy automatico degli aggiornamenti applicativi, non nuove migrazioni D1 o operazioni sui dati reali.

La build attuale con `npm run build:cloudflare:cf` crea l'output Cloudflare `.cloudflare/output/v1` (toolchain Cloudflare `rc.7` e Vite `8.4.0`, aggiornate su `main` il 05/12/2026) ed esegue `cf workers check --prebuilt`; non pubblica risorse. Il packaging va verificato con le dipendenze dell'esatto `main` candidato, non usando un vecchio `v0` presente in checkpoint precedenti.

Lo **storico delle scelte non più adottate** (Cloudflare Access, vecchie candidate Firebase e checkpoint con Worker non ancora pubblicato) è rintracciabile nel [file prima della pulizia](https://github.com/gernotfound/piante/blob/d00f83dea953865c44f24c6882b17e556e45cb6f/docs/architecture/cloudflare-api.md) e nelle issue/PR collegate, non è un contratto operativo corrente.
