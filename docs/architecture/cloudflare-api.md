> **Stato operativo verificato al 30/11/2026 (ricontrollare dopo ogni modifica).** Le PR [#54](https://github.com/gernotfound/piante/pull/54) e [#55](https://github.com/gernotfound/piante/pull/55) sono integrate, il Worker `piantee` v7 è stato distribuito e il login Kinde owner è stato verificato tramite browser. Il codice su `main` espone catalogo pubblico, sessione owner e API private per taxa, cultivar, esemplari, lotti, diario e pubblicazione. Il logout reale è stato verificato nel Chrome collegato (sessione owner, pulsante «Esci», ritorno al catalogo, accesso admin e API privata successivamente negati). **Non** sono dimostrati un nuovo login dopo il logout, CRUD sul D1 di produzione, cancellazione esemplari o restore. L'autenticazione scelta è **Kinde**, non Cloudflare Access; le sezioni cronologiche sottostanti descrivono candidate storiche. Per il contratto attuale leggere `cloudflare/worker/`, `cloudflare/site/`, i test e [CF-03 #36](https://github.com/gernotfound/piante/issues/36), [CF-05 #38](https://github.com/gernotfound/piante/issues/38), [CF-09 #42](https://github.com/gernotfound/piante/issues/42).

## Cronologia tecnica precedente — archivio, non stato operativo corrente

Le note sotto riportano tappe di sviluppo del 13–18/11/2026: riferimenti a PR draft, a Cloudflare Access o all'assenza di Worker sono storici e non autorizzano nuove implementazioni o riconfigurazioni.

---

## CF-05 — lotti e diario (candidato PR #55, 18/11/2026)

- API private solo owner Kinde: lotti di semina `GET/POST /api/v1/admin/seed-lots`, `GET/PATCH /api/v1/admin/seed-lots/:id` con controlli di versione/CAS; diario `GET/POST /api/v1/admin/specimens/:id/journal`, eventi append-only con origine server `manual`. Entrambe le letture paginabili e accessibili esclusivamente all'owner. `seed_lot_id` di un esemplare deve riferirsi alla stessa specie (FK composita).
- UI privata: creazione/modifica lotto, scelta del lotto nella nuova scheda della pianta, consultazione e aggiunta eventi nel diario; controlli su input e preservazione dei dati non salvati in caso di errore. Non pubblicare nel catalogo pubblico provenienza, note o eventi.
- Il D1 produttivo `piantee-db` usa schema v1+v2, compatibile senza nuove migration. Test e CI sullo SHA finale della PR sono obbligatori: questo testo non equivale a deploy Cloudflare o collaudo live.
- Restano: miglioramenti UX, cancellazione controllata piante/lotti (non introdurre eliminazioni che perdano diario), backup/recovery, login Kinde reale, Worker e smoke su `workers.dev`. Nessun Worker Piantee o account Kinde reale creato in questa PR.


## CF-05 gestione dati — candidato PR #54, 18/11/2026

- API owner Kinde: creazione e modifica **taxa**, cultivar ed esemplari; lettura cultivar per specie; pubblicazione e ritiro da catalogo. Solo JSON con validazione, same-origin e sessione owner Kinde. Conflitti con versioni rilevati con compare-and-swap (CAS); i codici esemplare sono prenotati atomicamente con il record tramite D1 batch.
- Nuova migration `0002_publication_version.sql`: trigger D1 incrementano versione dell'esemplare insieme alla pubblicazione/ritiro. **Al 18/11/2026 lo schema live D1 è v1; migration v2 non applicata.** Il codice candidato richiede v2 prima di essere pubblicato.
- UI `admin.html` Mobile First: moduli di aggiunta specie, cultivar, piante, modifica di scheda, pubblicazione e ritiro; i campi non compilati non sono inferiti, la modifica concorrente restituisce conflitto senza cancellare i campi compilati.
- Restano da fare lotto/diario CRUD, ricerca botanica avanzata, UI e dati reali, backup/ripristino, test provider Kinde e Worker. Nessuna registrazione pubblica né utenti D1. Nessun Worker Piantee creato, nessuna credenziale Kinde live disponibile in questa sessione.
- Evidenza: [PR #54](https://github.com/gernotfound/piante/pull/54) in draft, verifiche CI sullo SHA candidato da controllare prima di un eventuale merge. Nessun dato esemplare caricato nel D1 produttivo.



**Kinde ID token, compatibilità verificata 17/11/2026:** la [documentazione ufficiale](https://docs.kinde.com/build/tokens/about-id-tokens/) presenta `aud` come array contenente il dominio issuer e `azp` come client ID. La verifica del Worker impone `iss`/`aud`/`azp`/`sub`/`nonce`, firma RSA e scadenza; rifiuta `email_verified: false` se presente, ma non lo richiede quando Kinde lo omette. La verifica effettiva dell'email resta un requisito da applicare nel tenant Kinde, da collaudare in ambiente reale; nessuna sessione deve essere concessa a subject diversi dall'owner previsto. Le prove usano un ID token sintetico con audience/azp conformi alla documentazione Kinde, non un token reale.

## Aggiornamento 17/11/2026 — Kinde e isolamento

Decisione owner: Piantee usa Kinde per email/password dedicate, un solo amministratore con subject Kinde verificato sul Worker; niente Cloudflare Access, signup pubblico o Firebase Auth. Stesso account Cloudflare di TheLogBook, ma Worker `piantee`, D1 `piantee-db`, tenant/app Kinde, credenziali e sessioni **separati**; quote gratuite Cloudflare condivise. Il candidato CF-03 implementa Code+PKCE, state/nonce, verifica JWT RS256, cookie di sessione firmato host-only, logout Kinde. Le scritture CRUD restano bloccate e il login non è ancora collaudato su provider live. Configurazione necessaria: `KINDE_ISSUER`, `KINDE_SITE_ORIGIN`, `KINDE_CLIENT_ID`, `KINDE_CLIENT_SECRET`, `KINDE_OWNER_SUB`, `KINDE_SESSION_KEY` (chiave random base64url 32 byte). Callback da registrare su Kinde: `https://piantee.califano-ger.workers.dev/api/auth/callback`; logout redirect: `https://piantee.califano-ger.workers.dev/`. Disabilitare self-sign-up nel tenant Piantee e scegliere email+password. Non riutilizzare segreti, utenti o tenant di TheLogBook.

# Piantee — API Workers candidata (CF-02 su schema CF-01)

**Stato storico 14/11/2026 (sostituito dalle decisioni del 18/11):** catalogo e packaging cf/Vite sono nel repository; la guardia JWT owner è nella PR #50. In Cloudflare non esistono ancora Worker/D1 Piantee e Access ha risposto `access.api.error.not_enabled`: nessun login live. La produzione precedente rimane Firebase. Lo stato di merge della PR va riletto su GitHub. Riferimenti: [EPIC #32](https://github.com/gernotfound/piante/issues/32), [CF-01 #34](https://github.com/gernotfound/piante/issues/34), [CF-02 #35](https://github.com/gernotfound/piante/issues/35), [CF-03 #36](https://github.com/gernotfound/piante/issues/36), [CF-04 #37](https://github.com/gernotfound/piante/issues/37).

## Contratto implementato

| Endpoint | Comportamento |
| --- | --- |
| `GET /api/v1/catalog` | Solo righe della vista SQL `public_catalog`; ritorna `{items: [...], nextCursor: string|null}`, ordinate per `published_at DESC, id DESC` |
| `GET /api/v1/catalog/categories` | Elenco ordinato delle categorie distinte **solo dalle piante già pubblicate**, fino a 200; un errore D1 o elenco troppo grande non è spacciato per elenco vuoto |
| `GET /api/v1/catalog/:id` | Solo record pubblicato, altrimenti HTTP 404; ID ASCII `A-Za-z0-9_-`, max 96 |
| `GET /api/v1/admin/session` | Dopo firma JWT RS256 e nuova identità owner verificate: `200 {"authenticated":true}` e `Cache-Control: no-store`. Altrimenti `403`. Nessun dato privato restituito. |
| `GET /api/v1/admin/specimens` | Solo owner verificato: lista **privata** di esemplari, 20 per pagina (max 40), `cursor` keyset; per ogni riga solo metadati gestionali selezionati, senza note interne. |
| `GET /api/v1/admin/specimens/:id` | Solo owner: dettaglio privato, incluse note, provenienza, posizione e lotto; ID ASCII di massimo 96 caratteri. 404 se inesistente. |
| `GET /api/v1/admin/taxa` | Solo owner: lista privata di specie/ibridi/profili non verificati, paginata; include i profili mai pubblicati. |
| `GET /api/v1/admin/taxa/:id` | Solo owner: dettaglio profilo completo, inclusi attributi e note documentali registrate. |
| Altri `/api/v1/admin` e `/api/v1/admin/*` | Sempre `403`, anche per owner autenticato: scritture, diario e altre API non sono aperte. |
| Altre route `/api/*` | HTTP 404, mai una pagina SPA/asset restituito con HTTP 200 |
| Metodi diversi da `GET` sulle route catalogo | HTTP 405 e `Allow: GET` |

Il parametro `limit` è un intero da 1 a 40 (default 20). Il `cursor` è codificato Base64URL, non firmato né usato come credenziale: autorizza **solo** a proseguire una lista pubblica, senza informazioni segrete. I parametri facoltativi della lista sono `q` (ricerca, massimo 80 caratteri) e `category` (filtro di categoria esatta, massimo 120 caratteri). Valori vuoti, caratteri di controllo, parametri duplicati o sconosciuti restituiscono 400.

`q` cerca nei soli campi pubblici `taxon_name`, `scientific_name`, `cultivar_name` e `code`. Il prefisso `#` limita la ricerca al solo codice dell'esemplare, senza cercare nei nomi. `LIKE` è sempre parametrizzato; `%`, `_` e `!` sono caratteri **letterali**, non wildcard. Il filtro `category` usa uguaglianza con `COLLATE NOCASE` SQLite (insensibile al caso per ASCII, non una ricerca Unicode avanzata). Combinazioni e cursore sono applicati alla medesima query pubblica. `GET /api/v1/catalog/categories` legge la stessa vista SQL, senza mai elencare profili collegati solo a piante private. Le categorie che differiscono soltanto per maiuscole ASCII sono presentate come un'unica opzione, in coerenza con il filtro case-insensitive. L'ordinamento e la paginazione restano quelli del catalogo pubblico.

## Privacy, consistenza e fallimenti

- I dati sono letti **solo** da `public_catalog` tramite `DB.prepare(...).bind(...)`; le colonne selezionate costituiscono una prima allowlist e **ogni risposta JSON viene ricostruita campo per campo** tramite una seconda allowlist. Un campo privato restituito inaspettatamente da un adattatore D1 non viene inviato al client. Il client non riceve note interne, provenienza, diari, lotti, posizione privata, identificativi di account o query SQL arbitrarie.
- `Cache-Control: no-store, max-age=0` evita che una scheda ritirata dal catalogo continui a essere servita dalla cache applicativa; per un caching più aggressivo occorrono invalidazione e test specifici. Non sono presenti intestazioni CORS permissive.
- Il DB assente, una query fallita o un risultato fuori contratto producono `503 service_unavailable`, **non** un catalogo artificiosamente vuoto. Dettagli SQL e dati interni non compaiono nella risposta.
- La paginazione keyset è deterministica su dataset invariato; inserimenti o ritiri durante la navigazione possono variare le pagine. Il futuro backend di pubblicazione dovrà scrivere `published_at` in formato UTC ISO uniforme (es. `new Date().toISOString()`) per conservare l'ordinamento testuale atteso.
- **Nessuna scrittura è possibile:** header Access falsificati e cookie non sbloccano l'admin. La PR #50 aggiunge solo un controllo JWT su `/admin/session`; login effettivo, logout, recupero, CSRF, verifica URL alternativi e CRUD rimangono pendenti.
- `cloudflare/worker/index.js` è codice server. La directory non viene inclusa nel build legacy `dist/`; la [PR #43 integrata](https://github.com/gernotfound/piante/pull/43) rafforza l'allowlist dei moduli pubblici.
- `cloudflare.config.ts` già definisce **Worker-first per `/api` e `/api/*`**; gli asset restano fuori dalle invocazioni Worker quando possibile. `cf`/Vite è verificato in CI, ma non esiste binding D1 remoto, deployment o file Wrangler.

## Frontend pubblico indipendente da Firebase (candidato CF-04)

Il nuovo frontend è in `cloudflare/site/index.html`, `cloudflare/site/styles.css` e `cloudflare/site/app.js`. Non importa Firebase SDK, non implementa login e non visualizza dati di prova: richiede soltanto le API pubbliche `GET /api/v1/catalog`, `GET /api/v1/catalog/:id` e `GET /api/v1/catalog/categories`. Mostra un catalogo davvero vuoto quando la risposta è vuota, un errore con comando **Riprova** quando API/D1 falliscono, pagine successive senza duplicati e dettagli in dialog accessibile. Ricerca e categoria si applicano **solo** con il pulsante del form, non durante la digitazione; i filtri applicati restano nell'URL (con ritorno/avanti browser), mentre le selezioni non applicate non vengono sovrascritte dalle risposte asincrone. Il cambio filtro interrompe la richiesta precedente e azzera il cursore. Le categorie vengono caricate da un endpoint pubblico separato, e un errore dei suggerimenti non blocca la ricerca per nome. Le foto compaiono solo tramite URL HTTPS presenti nei dati; in assenza o errore viene mostrata una dicitura testuale, senza immagini finte. Testo botanico nel DOM tramite `textContent`, mai `innerHTML`. La navigazione amministrativa è volutamente assente finché CF-03 non è realizzato.

`scripts/build-cloudflare-site.mjs` crea **esclusivamente** `cloudflare/dist/` (quattro file: `index.html`, `app.js`, `styles.css`, `favicon.svg` originale). L'output è ignorato da Git. Il precedente comando `npm run build` conserva il suo significato Firebase: il comando aggiunto è `npm run build:cloudflare`. Il build non include `cloudflare/worker/`, migrazioni SQL, file `src/` o documenti interni. Anche test e script operativi restano esclusi.

L'attuale sito HTML Firebase **non può essere copiato** direttamente nel nuovo hosting: importerebbe autenticazione e riferimenti a dati vecchi. Questa nuova pagina è volutamente minimale e Mobile First: ricerca e categoria sono presenti, mentre restano da realizzare l'interfaccia gestionale autenticata, l'accessibilità su dispositivi fisici e gli approfondimenti SEO. L'hostname `piantee.califano-ger.workers.dev` è confermato, **non ancora creato o live**.

### Test del frontend (candidato)

- `tests/contracts/cloudflare-site.test.js`: allowlist del build, nessun file segreto, risorse referenziate, regressione contro asset extra, layout/marcatura minima senza import Firebase.
- `tests/e2e/cloudflare-site.test.js`: browser Chromium con server e API sintetiche **solo locali**, larghezze 320/360/390/430/768/1024/1440 CSS px, lista, dettagli, paginazione, ricerca, categorie, deep-link, indietro/avanti, risposte in ritardo, errore/recupero e iniezione di markup. Il file è incluso nello script `npm run test:browser` insieme agli E2E Firebase.
- Questi controlli non provano URL cloudflare, Access, D1 reale o SEO/SSR. La CLI `cf` è ancora in beta e la configurazione con binding D1 definitivo verrà validata solo dopo il provisioning autorizzato di un D1 di Piantee, separato da TheLogBook. **Nessun binding D1 remoto è stato inventato.**

## Verifiche e limiti

La suite `tests/contracts/cloudflare-public-api.test.js` usa il vero motore SQLite in memoria con soli dati sintetici, caricando `cloudflare/migrations/0001_initial.sql` dalla PR CF-01; un adattatore minimo simula `prepare/bind/all/first` di D1. Copre catalogo vuoto, dati privati, pubblicazione/ritiro, paginazione con timestamp uguali, limiti e cursor malevoli, accessi amministrativi negati, metodi HTTP, risposte 503, fallback SPA e parametrizzazione SQL.

**Questo test non equivale al runtime Workers/D1**: restano da collaudare la migration in D1 locale, il binding reale, la giurisdizione EU, le quote Free, i dati sintetici nell'ambiente isolato, la futura autenticazione e il browser sul nuovo frontend. Nessun Worker, D1, sito o account Cloudflare è stato creato da questo incremento.

Fonti tecniche: [D1 prepared statements](https://developers.cloudflare.com/d1/worker-api/prepared-statements/), [D1 return objects](https://developers.cloudflare.com/d1/worker-api/return-object/), [Workers Static Assets routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/).


## Candidato CF-02: Worker + D1 con runtime locale workerd (13/11/2026)

Il test isolato `tests/native/cloudflare-runtime.test.js` esegue il **modulo Worker reale** e la migration SQL di `0001_initial.sql` mediante Miniflare/workerd e il binding D1 **interamente locale**. Copre il catalogo vuoto, query SQL, filtro categoria, ricerca prefissata per codice, esclusione delle note, accesso amministrativo negato, ritiro della pubblicazione e il fallimento senza binding. La CI della PR decide se questo candidato è confermato; i vecchi test con `node:sqlite` restano complementari.

La nuova verifica è un gate aggiuntivo di Canonical Verification. In CI viene installata una versione **esplicitamente fissata** di Miniflare nell'ambiente del job (senza modificare il lockfile del progetto). I test non creano né contattano D1 remoti, e non richiedono credenziali Cloudflare. La verifica del router Workers Static Assets effettivo, della configurazione `cf`, delle quote D1 e del provider live resta separata. L'emulatore non sostituisce il collaudo su Cloudflare.

L'emulatore stabile fissato (`miniflare@4.20260730.0`) supporta una compatibility date fino al `2026-08-06`: il test locale usa **quella data supportata**, senza simulare falsamente la runtime date del novembre 2026. L'eventuale data di compatibilità di rilascio andrà verificata con la toolchain finale e il provider.


## Candidato CF-02: packaging cf/Vite senza deploy (13/11/2026)

Il passo successivo a workerd/D1 locale configura la CLI Cloudflare `cf` (beta) con `cloudflare.config.ts`: Worker previsto `piantee`, DB binding `DB` per il futuro database **nuovo** `piantee-db`. Vite riceve soltanto i quattro asset creati dall'allowlist `scripts/build-cloudflare-site.mjs`. L'icona originale è copiata in una directory pubblica generata e isolata. `/api` e `/api/*` passano per il Worker prima degli asset, senza fallback SPA sulle API.

`npm run build:cloudflare:cf` prepara gli asset espliciti, esegue **Vite**, riallinea il Build Output generato dalla root isolata nella directory canonica `.cloudflare/output/v1` (toolchain Cloudflare `rc.4`, aggiornamento del 30/11/2026), verifica la presenza del Worker server e l’allowlist degli asset client e avvia il controllo locale `cf workers check --prebuilt`. Nessuna autenticazione, creazione di risorse o deploy. La CI contiene un job autonomo di packaging, necessario a Canonical Verification: l’esito va verificato sullo SHA candidato esatto. Non confondere un binding dichiarato per nome con un D1 creato, un collegamento live o il rispetto della giurisdizione UE.


## CF-03: verifica JWT Cloudflare Access per l'unico proprietario (candidato 14/11/2026)

La nuova guardia `cloudflare/worker/access-auth.js` esamina solo l'asserzione `Cf-Access-Jwt-Assertion`: **non** riconosce cookie, email dichiarate dal client, header non firmati o UID Firebase. Il Worker verifica la firma **RS256** con WebCrypto, recuperando le chiavi pubbliche dall'endpoint di Cloudflare Access della **team domain fidata**, e richiede `kid`, `iss`, `aud`, `type=app`, `sub` dell'unico owner, tempi `iat/nbf/exp`. Il JWKS viene letto per ogni verifica: niente chiavi hardcoded né caching non verificato. I fallimenti e l'assenza di configurazione impediscono sempre l'accesso. Non si restituiscono email, subject o dettagli degli errori al client.

Nuovo endpoint **solamente preparatorio**: `GET /api/v1/admin/session` può restituire `{"authenticated":true}` **solo** dopo JWT verificato, con `Cache-Control: no-store`. Tutte le altre API admin continuano a negare l'accesso anche all'owner: **nessuna operazione privata/CRUD è sbloccata** e non esiste ancora pagina login.

**Configurazione richiesta al futuro deployment** (non inserire valori reali nel repository pubblico):

- `ACCESS_TEAM_DOMAIN`: origin HTTPS esatto `https://<team>.cloudflareaccess.com`, senza percorsi, porte o query. Non prendere questo URL da JWT, query o header HTTP.
- `ACCESS_AUD`: application audience tag esatto dell'app Access **solo amministrazione**, 64 caratteri esadecimali.
- `ACCESS_OWNER_SUB`: subject Cloudflare Access del **nuovo** proprietario, identificato con prova autenticata sul provider; non ricavare da UID Firebase o da email dell'account precedente.

**Ingress Cloudflare:** configurare applicazione Access self-hosted soltanto sulle route amministrative della destinazione `piantee.califano-ger.workers.dev`, mantenendo pubblico `GET /api/v1/catalog*`. Non attivare protezione dell'intero Worker/account: renderebbe privato il catalogo e potrebbe influenzare TheLogBook. Per ogni hostname di produzione, preview/version o route alternativa verificare separatamente che lo stesso controllo server-side si applichi; nessuna protezione di path sostituisce la validazione JWT nel Worker.

**Limiti del candidato:** l'applicazione Access, nuova identità owner, registrazione/recupero, logout, sessione reale, protezione delle API write e D1 EU restano **PENDING**. Test RSA con identità fittizie e workerd locale non dimostrano login/accesso su Cloudflare. Un JWT valido può rimanere utilizzabile fino alla scadenza anche dopo un logout esterno: protezione del provider, durata breve, revoca e QA di recupero vanno testati prima dell'attivazione CRUD.

Fonti di progettazione: [Cloudflare Access per Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), [JWT e keys](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/), [application token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/).

## CF-05 — Prima lettura privata del gestionale (candidato 14/11/2026)

**Vincolo di prodotto irrevocabile nel perimetro attuale:** Piantee avrà **un unico account**, il proprietario amministratore. Il catalogo non registra utenti né richiede login; non esistono tabelle `users`, ruoli, registrazioni, inviti o profili per visitatori in D1. Sessioni su più dispositivi appartengono allo stesso account. Il subject di Access è definito dal binding server-side `ACCESS_OWNER_SUB`; un nuovo proprietario dopo recovery richiede sostituzione amministrativa e revoca sicura, non registrazione aperta.

Il modulo `cloudflare/worker/admin-inventory.js` legge da D1 **soltanto dopo** il controllo JWT/owner della guardia `access-auth.js` nel router `index.js`. Implementa i quattro endpoint GET indicati sopra, senza scritture. Le liste usano SQL parametrizzato, ordinamento `updated_at DESC, id DESC`, cursore Base64URL **non firmato e non utilizzabile come credenziale**, limite 20–40 e allowlist esplicite di colonne in SQL e JSON. I dettagli includono i soli campi privati previsti dal contratto del nuovo DB. Le liste degli esemplari espongono il timestamp di pubblicazione soltanto al proprietario e **non** fanno riapparire record privati nel catalogo anonimo. Nessuna query arbitraria o `SELECT *`.

In assenza di JWT valido o identità autorizzata, anche le nuove route negano con 403 **prima di qualsiasi query D1**. Mancanza di binding D1, SQL fallito o record inatteso generano 503 opaco; ID sconosciuti 404, parametri invalidi o ripetuti 400, metodi non GET 405 dopo autenticazione. Tutte le risposte restano `Cache-Control: no-store, max-age=0`, nessun CORS permissivo. Chiunque non sia owner non può leggere neppure le liste di specie non pubblicate.

**Verifiche:** `tests/unit/cloudflare-owner-inventory.test.js` usa schema SQL reale in memoria, JWT **RSA firmati sinteticamente** con chiavi JWKS di test, più fixture di esemplari privati e pubblici; testa paginazione, note private, owner differente, input malevoli, errori e assenza di account D1. `tests/native/cloudflare-runtime.test.js` usa workerd/D1 locale e prova il rifiuto delle route senza identità; **non** prova un login Access reale. CF-05 rimane **in corso**: mancano scritture atomiche, CRUD completo, diario, lotti, UI admin e test live. Cloudflare Access, il nuovo database EU e il Worker Piantee non sono ancora risorse pubblicate.
