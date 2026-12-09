# Piantee — contratto API Cloudflare Workers

**Contratto implementato:** un Worker `piantee`, Static Assets, D1 `piantee-db`, unico proprietario autenticato con Kinde. Questo documento è una mappa dei contratti: la fonte determinante rimane `cloudflare/worker/` con i test, mentre il [registro provider](../operations/external-services-register.md) distingue il codice dal deployment effettivo.

## Letture pubbliche

| Metodo e percorso | Contratto |
| --- | --- |
| `GET /api/v1/catalog` | Lista solo dalla vista SQL `public_catalog`: `{items, nextCursor}`; ordinamento `published_at DESC, id DESC`, pagina standard 20, massimo 40 |
| `GET /api/v1/catalog/categories` | Categorie distinte dei soli esemplari pubblicati, massimo 200 |
| `GET /api/v1/catalog/:id` | Dettaglio di un esemplare pubblicato; 404 per un ID non visibile o inesistente |

La lista accetta solo `limit`, `cursor`, `q` (max 80 caratteri), `category` (max 120), `pollination` (`autofertile` oppure `incrociata`) e `cold_at_c` (temperatura °C da -90 a 70, fino a due cifre decimali). La ricerca per impollinazione considera **solo le stringhe esatte dichiarate** `Autofertile` o `Impollinazione incrociata` nelle note pubbliche esistenti: quando un esemplare è associato a una cultivar, non eredita automaticamente il testo della specie. Valori mancanti, non canonici o descrittivi non producono corrispondenze. Il filtro `cold_at_c=-5` include solo piante con una soglia numerica dichiarata ≤ -5 °C: se è associata una cultivar, prevale il valore di questa **anche quando è NULL**; senza cultivar si usa il taxon. Zero è un valore valido, NULL è ignoto. Nessuna deduzione automatica da nomi botanici e nessuna modifica allo schema D1. `q` ricerca nome botanico, nome scientifico, cultivar e codice; `#` limita al codice. Caratteri `%`, `_` e `!` sono trattati letteralmente, non come wildcard. `category` usa `COLLATE NOCASE` SQLite (ASCII). I filtri sono applicati al medesimo cursore di paginazione; parametri ignoti, duplicati o invalidi causano 400. Nessuna ricerca nelle tabelle private.

Il Worker seleziona solo colonne pubbliche della vista e ricostruisce ogni JSON mediante allowlist esplicita. Non pubblica note interne, provenienza privata, lotti, posizione o diario. Risposte JSON con `Cache-Control: no-store, max-age=0` e `X-Content-Type-Options: nosniff`; database assente, binding errato o query non conforme producono **503**, mai un falso catalogo vuoto. Gli endpoint `/api/*` non cadono nel fallback di Static Assets.

## Identità e accesso amministrativo

- `GET /api/auth/login`: avvio del login Kinde per l'owner, Authorization Code + PKCE, cookie di flow host-only e verifica di `state`.
- `GET /api/auth/callback`: scambio del codice, verifica ID token RS256, issuer, audience, `azp`, nonce, tempi e `sub` dell'unico proprietario; crea sessione firmata HTTP-only solo dopo tutte le verifiche. Le richieste token e JWKS usano `redirect: "manual"` con rifiuto esplicito dei 3xx e timeout di 10 s per richiesta (anche durante la lettura del body). Il Worker limita in streaming le risposte decodificate a 32.000 byte per token e 64.000 per JWKS, annulla la lettura eccedente e fallisce chiuso senza retry del codice OAuth. Non registrare dati OAuth né dettagli personali.
- `POST /api/auth/logout`: controllo di origine/same-origin, scadenza dei cookie Piantee e ritorno al logout Kinde; una copia preesistente di una sessione firmata non è per questo revocata server-side.
- `GET /api/v1/admin/session`: `{authenticated:true}` solo con sessione owner valida. Le altre API private applicano la stessa verifica **prima** di accedere al D1; 403 se anonimo o non owner. Solo la sessione Kinde valida per il subject owner sblocca l'amministrazione.

### Recovery dell'accesso

- **Callback OAuth fallito:** se il browser richiede HTML, il Worker risponde con 303 verso `/admin.html?auth=failed` (URL fisso, senza `code`/`state` e senza creare sessione); client non HTML ricevono ancora 403 JSON. Il login successivo ricrea PKCE, `state` e `nonce`: non ritentare automaticamente un codice OAuth monouso. Un callback obsoleto con `state` diverso non cancella il cookie del flow più recente.
- **Sessione scaduta durante un'operazione:** dopo un 403 amministrativo il client ricontrolla la sessione prima di attribuire l'errore alla scadenza (anche un controllo CSRF può restituire 403). Solo quando il read-back non conferma più l'owner l'interfaccia sospende l'area riservata mantenendo i moduli in memoria. L'owner può accedere in **un'altra scheda**, tornare a quella originale e verificare manualmente `GET /api/v1/admin/session`, senza ricaricarla. Nessuna mutazione viene ripetuta automaticamente; un eventuale POST conserva l'UUID del tentativo pendente. Se la scheda viene chiusa o ricaricata, i campi privati non sono recuperabili automaticamente: nessuna bozza privata viene salvata in storage.
- **Logout:** dopo il successo della POST il browser considera subito terminata la propria sessione Piantee, prima di aprire il logout Kinde. Se la risposta è persa, una lettura indipendente di `admin/session` verifica l'eventuale cancellazione; in caso di rete indisponibile l'esito resta incerto e l'interfaccia non espone il gestionale. Il completamento del logout presso Kinde richiede comunque la navigazione al provider.

### Recupero dell'identità owner e revoca d'emergenza

- Il tenant Kinde deve mantenere **self-signup disabilitato**, MFA e codici di recupero configurati secondo la policy effettivamente verificata, e gli URL di callback e logout consentiti strettamente limitati all'origine di produzione.
- Il recupero ordinario della password o dell'MFA deve conservare l'**identico subject Kinde**. Non eliminare/ricreare l'owner e non sostituire `KINDE_OWNER_SUB` senza verifica esplicita dell'identità e mandato: una modifica non controllata può impedire l'accesso.
- Il logout ordinario elimina il cookie locale, **non revoca copie sottratte** di sessioni HMAC firmate valide fino a un'ora. Solo per compromissione accertata, una rotazione **autorizzata** di `KINDE_SESSION_KEY` del Worker Piantee invalida tutte le sessioni e tutti i flow firmati con la vecchia chiave. È un intervento globale e richiede piano di ripristino, verifica isolata, pubblicazione controllata e conferma del nuovo login. Non ruotare chiavi funzionanti durante i collaudi e non usare chiavi o valori segreti in documentazione/log.
- MFA, self-signup, password recovery, perdita del secondo fattore e riaccesso browser sono **prove del provider reale**, non attestabili dai test con JWT sintetici.

## Gestione privata

| Area | Operazioni disponibili nel Worker |
| --- | --- |
| Taxa e cultivar | Elenco/dettaglio di taxa; creazione e modifica con validazione. Elenco, creazione e modifica cultivar associate a un taxon. La lista privata cultivar comprende nome, note del frutto, impollinazione, temperatura minima, note sul freddo, URL della fonte e versione CAS: i campi sono gestiti solo dopo verifica Kinde owner |
| Esemplari | Elenco/dettaglio privati, creazione e modifica, prenotazione atomica del codice, pubblicazione e ritiro dalla vista pubblica |
| Lotti di semina | Elenco/dettaglio, creazione e modifica con controllo versione/CAS, collegamento a taxon coerente |
| Diario | Elenco paginato e aggiunta eventi manuali append-only per esemplare; nessuna cancellazione del diario tramite API |
| Misurazioni | GET/POST `/api/v1/admin/specimens/:id/measurements` con sessione owner; storico paginato per data e ID, UUID v4 obbligatorio per creazione idempotente. Data valida e almeno una misura numerica tra altezza cm, diametro fusto mm e larghezza chioma cm; valori assenti NULL, zero valido. Risposta 201 con ID, esemplare, data, misure confermate e versione 1; PATCH `/api/v1/admin/specimens/:id/measurements/:measurementId` corregge una registrazione con CAS, richiede tutti i campi e restituisce la versione incrementata. Nessuna esposizione pubblica. |

### Scritture, concorrenza e ricevute

- **Autorizzazione e validazione:** JSON, `Origin`/`Sec-Fetch-Site`, input e legami botanici validati; errori distinti per richiesta errata, conflitto e indisponibilità D1. Non eludere i controlli in caso di guasto.
- **CAS e pubblicazione:** le mutazioni usano `version` e verificano l'esito. Pubblicazione/ritiro compiono scrittura CAS e read-back nello stesso `DB.batch()` transazionale; 404 se l'esemplare manca, 409 per ritiro già avvenuto o conflitto. Non incrementare la versione se non cambia la pubblicazione. Nel ritiro il Worker ripristina nello stesso batch `specimens.updated_at` sovrascritto dal trigger SQL, evitando retrocessioni nell'inventario. Conservare il vincolo del diario prima di introdurre cancellazioni.
- **Ricevute:** creazioni `{id,version:1}` (anche `code` per esemplare), PATCH `{id,version}`, pubblicazione/ritiro `{id,published,version}`, diario `{id,specimen_id,origin,kind,event_on}`. Una ricevuta transazionale descrive l'operazione conclusa, non esclude modifiche successive.
- **Ubicazioni e contenitori:** GET/POST su `/api/v1/admin/locations` e `/api/v1/admin/containers`; GET/PATCH su `/:id`. Il genitore di un'ubicazione si sceglie alla creazione e non si cambia via PATCH. GET/POST su `/api/v1/admin/specimens/:id/placements` e `/api/v1/admin/containers/:id/placements` conservano le collocazioni datate. Una pianta in vaso riferisce un contenitore; una in piena terra può riferire un'ubicazione; non si salvano due associazioni concorrenti. Gli spostamenti non modificano le schede pubbliche. Le misurazioni, le nuove anagrafiche e gli spostamenti richiedono UUID v4 di creazione e rispettano i retry idempotenti.
- **Retry idempotente:** i cinque POST di creazione (`taxa`, `cultivars`, `specimens`, `seed-lots`, `journal`) accettano un UUID v4 opzionale `id`. A ID e payload identici corrisponde la stessa ricevuta 201, senza duplicati; payload diverso o record già modificato porta a 409. Senza ID non c'è garanzia di idempotenza né retry automatico.
- **Esiti ambigui:** 503 o risposta persa possono seguire un commit riuscito. L'UI conserva input e UUID fino a ricevuta valida. Un UUID POST pendente sopravvive al reload nella stessa scheda mediante `sessionStorage` (solo identificativo, **mai** contenuti privati): prima del primo retry dopo il reload è richiesta la conferma esplicita di voler ripetere **la stessa** creazione, poiché un nuovo record con dati identici potrebbe ricevere la vecchia ricevuta 201. Per avviare un'operazione distinta o dopo un conflitto, il proprietario può scartare l'UUID soltanto confermando di aver controllato i dati registrati. Il browser può disabilitare lo storage e il recupero non opera fra schede/dispositivi: controllare inventario/diario prima di ricreare. I casi da approfondire per PATCH e pubblicazione/ritiro sono in [#38](https://github.com/gernotfound/piante/issues/38). Le prove isolate non dimostrano CRUD autenticato in Production.

## Verifiche e limiti

I test in `tests/contracts/`, `tests/native/` e `tests/e2e/` esercitano contratti e comportamenti con dati sintetici. Non dimostrano login owner o CRUD in Production. Le verifiche di codice, CI, provider e browser sono distinte: fare riferimento al [registro dei servizi](../operations/external-services-register.md) per le evidenze datate e a [CF-09 #42](https://github.com/gernotfound/piante/issues/42) per i collaudi mancanti.

Build e deploy non applicano migration D1 automaticamente: consultare la [procedura di rilascio](../operations/automatic-deploy.md).
