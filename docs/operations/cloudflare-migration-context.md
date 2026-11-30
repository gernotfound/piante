## 30/11/2026 — Fresh Start verificato sul D1 live: piano di primo utilizzo (VERIFIED READ-ONLY)

- **Decisione prodotto confermata:** Piantee Cloudflare parte da zero; non ci sono record da trasferire dal sito legacy né dati iniziali da conservare. Il sito/gestionale esistente sul Worker resta la base del primo utilizzo, senza creare una seconda infrastruttura o riprogettare un percorso di migrazione dati inesistente. La dismissione di `piantee.web.app`/Firebase, se mai desiderata, è separata e non autorizzata da questa decisione.
- **Evidenza Cloudflare D1 `piantee-db` (30/11, sole query `SELECT COUNT(*)`):** 0 record in tutte le 10 tabelle applicative: `taxa`, `taxon_aliases`, `cultivars`, `taxon_harvest_months`, `cultivar_harvest_months`, `seed_lots`, `specimen_code_reservations`, `specimens`, `journal_entries`, `public_listings`. Risultato `changes=0`; nessun inserimento, cancellazione, export o restore. È una fotografia alla data della query, non una garanzia che il D1 rimanga vuoto.
- **Nuova sequenza:** CF-08 [#41](https://github.com/gernotfound/piante/issues/41) resta aperta come salvaguardia **condizionata ai dati futuri**, senza bloccare l'esplorazione di un D1 vuoto con un restore non necessario; CF-09 [#42](https://github.com/gernotfound/piante/issues/42) diventa il prossimo percorso operativo per primo inserimento e modifica di specie/cultivar, lotto, esemplare, diario e pubblicazione, più prove UX Mobile First e sicurezza. Qualunque prova con scrittura reale richiede ancora un mandato appropriato; i test sintetici vanno su D1 isolato. Prima che esistano dati non ricreabili, concordare e verificare protezione/recupero proporzionati al rischio, senza sostenere che restore, RPO o RTO siano stati testati.
- **Stato sorgenti separato dal runtime:** `main` verificato `2ca90f81329f5b4c86f51d25e6b752d4ef83d4ab`, [PR #71](https://github.com/gernotfound/piante/pull/71) già integrata, CI post-merge [#46456618746](https://github.com/gernotfound/piante/actions/runs/46456618746) 6/6; il Worker `piantee` rimane sulla v7 già verificata per login/logout. Questa riclassificazione è documentale, non un nuovo deploy, né una nuova prova di CRUD autenticato.

## 30/11/2026 — Post-merge #70 e logout live verificato in Chrome

- [PR #70](https://github.com/gernotfound/piante/pull/70) integrata su `main` `5a1cbc424f38e730e97e686e616dfc4c047de4e0` (solo test e documentazione). [CI candidata #46451413632](https://github.com/gernotfound/piante/actions/runs/46451413632) e [CI post-merge #46454320235](https://github.com/gernotfound/piante/actions/runs/46454320235) **success 6/6** sui rispettivi SHA. Nessun nuovo deployment Cloudflare; Worker `piantee` v7 invariato secondo l'ultimo read-back.
- **Prova runtime distinta dalla CI, Chrome proprietario 30/11:** prima del logout `/admin` mostrava «Accesso verificato» e pulsante «Esci». Dopo il click il browser è tornato al catalogo pubblico `/`; riaprendo `/admin` è comparso «Accedi con Kinde» e la richiesta a `/api/v1/admin/session` ha restituito il solo errore statico `forbidden`. Non sono stati raccolti codici OAuth, `state`, cookie, token o identificativi personali.
- **Residui:** un nuovo login successivo al logout, CRUD D1 produttivo, multi-device, restore e dismissione legacy non sono provati. Il logout browser non revoca una copia del cookie di sessione rubata prima della scadenza (massimo un'ora): rischio separato. La sezione seguente che descrive #70 draft è un checkpoint storico. [CF-03 #36](https://github.com/gernotfound/piante/issues/36) e [CF-09 #42](https://github.com/gernotfound/piante/issues/42) restano aperte.

## 30/11/2026 — Prossimo controllo CF-09: logout e recovery (CHECKPOINT STORICO, PRIMA DEL COLLAUDO LIVE)

- Base verificata: `main` `0cc376ad9b846310e54981f4678325fb58fc46ad`; login Kinde v7 già funzionante. La sessione del proprietario risultava ancora autenticata nel Chrome collegato; non è stato premuto «Esci» né inviato alcun POST reale al logout.
- Audit di Worker e frontend: esistono già cookie host-only sicuri, controllo Origin/Sec-Fetch-Site sul POST, rimozione dei due cookie e redirect verso il tenant Kinde. Nella [PR draft #70](https://github.com/gernotfound/piante/pull/70) sono presenti test browser isolati del percorso «Esci», errore/riprova e redirect, e test workerd della stessa origine e delle intestazioni di scadenza cookie. `check`, build, 51/51 unità/contratti e 5/5 workerd/D1 verdi localmente; E2E locale non eseguito per Chromium non disponibile. **Verificare nella PR esito CI e SHA esatto prima di qualunque merge**.
- Limiti: test live di logout e successivo login ancora mancanti; nessuna modifica a database o account reali. La cancellazione locale del cookie non prova la revoca di una sua copia eventualmente sottratta prima della scadenza (sessione massima un'ora). Questi residui restano tracciati nella [issue #42](https://github.com/gernotfound/piante/issues/42); non considerare CF-09 completata.

## 30/11/2026 — Accesso Kinde e sessione admin verificati nel Chrome reale (COMPLETATO PER AUTH)

- **Verifica browser live post-v7:** il proprietario ha completato l'accesso Kinde personalmente. La scheda `https://piantee.califano-ger.workers.dev/admin` visualizza `Accesso verificato.` e l'intero gestionale privato, compresi i moduli specie, cultivar, lotti ed esemplari. Un GET separato a `/api/v1/admin/session` nel medesimo Chrome restituisce `authenticated: true`, senza errore. Sono stati osservati solo percorso e segnali non identificanti; nessuna credenziale, query OAuth, token, cookie o identificativo personale è stata registrata. Questa prova con sessione reale conferma che la correzione della #69 ha risolto il callback 403 precedentemente riprodotto.
- **Baseline del rilascio applicativo verificato:** `main` `f9eddd1a5d9b9c6b5ed6b02c3d3ea6a6232c5837`, [CI post-merge #46419448833](https://github.com/gernotfound/piante/actions/runs/46419448833) **6/6 success**; solo Worker `piantee` v7 `de0b302e-6168-44d5-9eee-cf97640edadc`, deployment `556ed5e9-1e90-4f28-82b5-8decd057b8d5` attivo 100%, D1 e secret binding invariati. Il percorso Kinde fino alla sessione privata è ora **verificato**; non attribuire ai vecchi checkpoint `PENDING` lo stato corrente.
- **Residui fuori dalla prova auth:** logout reale, scritture amministrative sui dati live (non autorizzate per test), compatibilità multi-device/mobile e dismissione del vecchio stack non eseguiti. Per questo la [issue CF-09 #42](https://github.com/gernotfound/piante/issues/42) resta aperta. La [PR documentale #68](https://github.com/gernotfound/piante/pull/68) registra queste prove, senza modificare il Worker. Nessuna modifica a D1 reale, IAM, billing, Firebase o TheLogBook in questo collaudo.

## 30/11/2026 — Worker Piantee v7 online: fix JWKS pubblicato, login reale ancora pendente (STORICO)

- **GitHub:** [PR #69](https://github.com/gernotfound/piante/pull/69) integrata per squash sul `main` `f9eddd1a5d9b9c6b5ed6b02c3d3ea6a6232c5837`, [CI post-merge #46419448833](https://github.com/gernotfound/piante/actions/runs/46419448833) **success 6/6**; CI candidata #46418308549 pure **success 6/6**. Nessuna deroga ai gate.
- **Cloudflare API:** dal bundle buildato sullo SHA finale, hash `7d39ed3094250c6cc06a91233f8a0ce3752dfd3662ef6efdaec4236b5d199b8c`, è stata creata e verificata la versione **7** `de0b302e-6168-44d5-9eee-cf97640edadc`; deployment `556ed5e9-1e90-4f28-82b5-8decd057b8d5` **100%** sul solo Worker `piantee`. Read-back v6/v7: D1 `piantee-db`, sei binding Kinde secret_text, Static Assets, route worker-first `/api`, `/api/*`, data compatibilità e flags invariati. Il codice letto dalla versione pubblicata usa il fetch JWKS `redirect: "manual"` con rifiuto esplicito dei 3xx, eliminando l'incompatibilità che causava il 403. Nessun segreto o dato D1 consultato o modificato; Firebase, TheLogBook, IAM e billing non toccati.
- **Browser post-deploy, solo anonimo:** homepage/catalogo funzionanti, API pubblica vuota come previsto, API di sessione privata protetta, schermata admin pronta al login Kinde. La sessione dell'owner **non è ancora verificata**: occorre un nuovo login completo, senza riusare codici o `state` precedenti, e poi controllare l'accesso al gestionale. Se il callback fallisce, leggere soltanto i motivi statici nel Live tail Cloudflare senza URL o identificativi. [Issue #42](https://github.com/gernotfound/piante/issues/42) rimane aperta; [PR documentale #68](https://github.com/gernotfound/piante/pull/68) resta draft. Di seguito i checkpoint storici.

## 30/11/2026 — Callback reale v6 e root cause JWKS, PR #69 draft (STORICO)

- **Cloudflare Live tail, tentativo reale:** la prima callback Kinde dell'owner sulla v6 ha restituito 403 con motivo statico `id_token_verification`. Dopo il ricaricamento dello stesso callback il motivo è `flow_cookie`, evento secondario atteso perché il primo rifiuto ha invalidato il flow. Il primo tentativo ha superato cookie HMAC, scadenza, `state` e scambio del codice OAuth; la verifica del token ha generato un'eccezione. Non sono stati acquisiti o registrati codici, `state`, cookie, token, identificativi personali o secret.
- **Causa verificata:** il Worker `piantee` v6 `b4a4dde5-8705-4730-9bd7-9337d60c9b64` è tuttora al 100%; Cloudflare restituisce `compatibility_date=2026-08-06`, `compatibility_flags=[]`. Il codice effettua il GET delle chiavi pubbliche Kinde con `redirect: "error"`, opzione che [Cloudflare documenta come non supportata prima del 2026-12-22 senza il flag `fetch_redirect_error`](https://developers.cloudflare.com/workers/runtime-apis/request/): il fetch rifiuta **prima di contattare Kinde**, producendo l'eccezione generica osservata. Non è un problema del browser in incognito né del precedente `kid` con `:`.
- **Candidato:** [PR draft #69](https://github.com/gernotfound/piante/pull/69), SHA `5665b5163d7cc13b4220500786fd812d2bda51a8`, cambia soltanto il fetch JWKS a `redirect: "manual"` con rifiuto esplicito dei redirect 3xx; mantiene HMAC cookie/state, PKCE, RS256, issuer, audience, azp, nonce, scadenze e subject unico. Aggiunge diagnostica statica distinta per eccezioni JWKS/crypto senza esporre dati OAuth. Test locali sul candidato: sintassi, build, 51/51 unitari e contratti, 4/4 Miniflare+D1, packaging CF PASS; test browser locale bloccato dall'assenza di Chrome e dalla CDN, deve essere verificato nella CI GitHub.
- **PENDING:** gate 6/6 (inclusi E2E Chrome, CodeQL, Canonical Verification) sullo SHA, autorizzazione specifica a squash merge e deploy, successivo nuovo login reale e verifica in browser della sessione amministrativa. Non è stata eseguita alcuna scrittura su Worker, D1, IAM, billing, Firebase o TheLogBook in questa diagnosi. Issue #42 resta aperta; il codice live continua a mostrare il 403. Le sezioni sotto sono checkpoint storici.

## 30/11/2026 — Worker v6 su Piantee, prima della prova reale (STORICO)

- `main` dopo squash merge [#67](https://github.com/gernotfound/piante/pull/67) e [#66](https://github.com/gernotfound/piante/pull/66) è `87dc17744a71207454fd2486dab7c634e67b1eaa`; [CI post-merge #46412963519](https://github.com/gernotfound/piante/actions/runs/46412963519) **6/6 success**. La #66 ha richiesto allineamento al nuovo `main` e [CI #46412737208](https://github.com/gernotfound/piante/actions/runs/46412737208) **6/6** prima del merge perché GitHub non permetteva l'aggiramento del gate obbligatorio.
- Cloudflare read-back: il solo Worker `piantee` è ora **v6** `b4a4dde5-8705-4730-9bd7-9337d60c9b64`, deployment `e1e60b1d-8457-45fc-839b-857018be4ad8` attivo **100%**, con codice diagnostico nuovo e Static Assets, D1 `piantee-db`, sei binding Kinde, routing e compatibilità invariati. Bundle costruito dallo SHA finale (SHA-256 `05e36ab0474992fa540ba1142d55ecc4efb0533d92a2d5246eb6f829297b139a`). Nessun accesso ai valori secret, a dati D1 reali, IAM, billing, Firebase o TheLogBook.
- Nel browser Chrome la homepage e la pagina admin anonima funzionano. Un callback **sintetico senza parametri** riceve 403 generico e produce `flow_cookie` nel Live tail Cloudflare collegato: il canale diagnostico funziona, ma questo non è un tentativo reale del proprietario. **BLOCCATO** il collaudo finale finché un nuovo accesso Kinde non dimostri la creazione di sessione admin; se torna 403 va identificata la sottocausa statica del nuovo Worker senza acquisire codici, `state`, cookie, token o dati personali. [Issue #42](https://github.com/gernotfound/piante/issues/42) aperta, dettagli nel [registro](external-services-register.md). Le sezioni successive descrivono checkpoint precedenti.

## 30/11/2026 — Callback live: isolata la fase sulla v5 (STORICO)

- Un tentativo reale di login del proprietario, osservato nel **Cloudflare Live tail** del solo Worker `piantee` v5, ha prodotto HTTP 403 con `piantee_kinde_callback_rejected` / `token_exchange_or_session`. Il Worker ha quindi superato la validazione di cookie firmato, scadenza del flow, `state` e sintassi del codice OAuth. La versione pubblicata non distingue ancora un'eccezione HTTP in uscita, lettura/JSON del token o firma della sessione. Le verifiche JWT e i rifiuti HTTP del token endpoint hanno categorie distinte. Non sono stati registrati né ripetuti parametri OAuth o dati personali.
- [PR draft #67](https://github.com/gernotfound/piante/pull/67), candidato SHA `b54fa1a3b1ed13dfe43ceb9b57b78e9636b4971a`: separa queste eccezioni tramite motivi statici non identificanti; redirect del token endpoint mai seguito, risposta al browser sempre 403 generico in caso di errore, firma JWT e owner invariati. Test locali unit/contratti 50/50, workerd/D1 4/4, sintassi/build superati; [CI #46411135344](https://github.com/gernotfound/piante/actions/runs/46411135344) **success 6/6** sullo SHA candidato, inclusi browser E2E, CodeQL e Canonical Verification. La modifica **non è pubblicata** e non è considerata la soluzione definitiva.
- Restano obbligatori l'autorizzazione specifica per il merge/deploy della #67, una nuova osservazione del callback via Live dopo la pubblicazione e la verifica della sessione amministrativa nel browser; nessuna scrittura sui dati reali. Aggiornamenti formali nel [registro](external-services-register.md) e nella [issue #42](https://github.com/gernotfound/piante/issues/42). Le indicazioni storiche sottostanti sono checkpoint, non lo stato live.

## 30/11/2026 — PR #65 in produzione, test di login ancora pendente

- `main` ora `a5d0ab842b32eb6506f80a020757cb673e33feec`, squash merge della [PR #65](https://github.com/gernotfound/piante/pull/65); [CI post-merge #46406436922](https://github.com/gernotfound/piante/actions/runs/46406436922) **6/6 success** sullo SHA pubblicato.
- Il solo Worker `piantee` è sulla versione **5** `e68d569a-2514-4e18-85e7-79813b70d295`, deployment `11dd5188-6486-4696-8ce6-87111da7df03` **100%**. Confronto provider v4/v5: `piantee-db`, i sei secret binding Kinde, Static Assets e compatibilità invariati. Nessuna risorsa TheLogBook, Firebase o dati D1 modificati.
- Smoke live pubblico positivo per homepage/catalogo e redirect verso il login Kinde; l'accesso anonimo all'API privata è correttamente negato. Resta **non verificato** il completamento di un vero callback Kinde e una sessione admin. Il difetto di flow concorrenti è corretto nel codice ma non ancora attribuito al 403 storico; gli eventuali nuovi rifiuti vanno letti mediante i soli motivi statici lato Worker. [Issue #42](https://github.com/gernotfound/piante/issues/42) ancora aperta. Evidenze e limiti nel [registro dei servizi](external-services-register.md).
- Un successivo tentativo in Chrome **incognito** ha ancora prodotto HTTP 403 sul callback in produzione; i cookie preesistenti non spiegano da soli il sintomo. Workers Logs persistenti sono disabilitati, mentre il Live tail ha superato una prova con richiesta sintetica anonima e codice diagnostico statico. Manca ancora il motivo della callback reale, da catturare soltanto con Live attivo, senza token, state o codici OAuth.

## 30/11/2026 — Callback Kinde: audit e candidato diagnostico (IN CORSO)

- Baseline remota `main` `9a7095958b03ce8140e7b32bc2ac2eb6c331217f`, Worker `piantee` v4 ancora attivo 100%, D1 `piantee-db` invariato. L'issue #42 resta aperta; la correzione `kid` pubblicata non ha risolto il callback reale.
- Verifica diretta console Kinde: callback e altri URI corretti; email/password attivo; identità dell'unico utente finale verificata e quattro accessi registrati dal provider. Il vecchio checkpoint *unverified* non rappresenta più lo stato attuale. Nessuna verifica positiva di sessione admin Piantee.
- GET pubblico OIDC/JWKS Kinde coerente con il codice. Non sono stati letti secret o token. Mancano evidenze per distinguere cookie/scadenza/state, rifiuto dello scambio codice, validazione token o subject owner.
- Candidato software: diagnostica del callback con motivi *statici* solo lato server, verifiche JWT mantenute e controllo dei claim **dopo** firma valida. Il client continua a ricevere soltanto `authentication_failed` e HTTP 403. Nessun deploy della candidata. Ulteriori evidenze e sequenza di collaudo nel [registro servizi](external-services-register.md).
- Corretto nel candidato un difetto riproducibile con login concorrenti in due schede: un callback con `state` obsoleto non deve cancellare il cookie temporaneo di quello ancora valido. Test di regressione: il secondo login resta completabile. Questo non dimostra che fosse la causa del 403 segnalato sul sito live.

## 30/11/2026 — ripresa onboarding Kinde e verifica infrastruttura

- **Kinde, USER-REPORTED e READ-BACK CHROME:** il proprietario dichiara di aver verificato un'email con Kinde e di avere una password memorizzata. La console dell'**utente finale Piantee**, riletta anche dopo un aggiornamento della pagina il 30/11, mostra ancora identità primaria **`unverified`**, `Sign ins: 0`. Possibile verifica dell'account amministrativo Business distinto da quello applicativo; **non** trattare la verifica dell'utente finale come completata. Nessuna password è stata acquisita.
- **Kinde, VERIFIED UI:** la sola app Piantee ha Email/Password ON, Email/Code e Username OFF; la policy globale `Allow self-sign up` è OFF e gli inviti sono OFF. I quattro URI homepage/login/callback/logout salvati corrispondono al dominio `piantee.califano-ger.workers.dev` e alle route Worker. L'ambiente Production mostra `Not live`, indicatore che secondo la documentazione Kinde non modifica il comportamento dell'app; non equivale a un impedimento tecnico del login. Gravatar fallback risulta ON (aspetto opzionale da valutare separatamente).
- **GitHub, VERIFIED:** `main` `652599776c96eb057ee0eb294935241ab14f476b`; PR #54 e #55 integrate; PR #56 ancora draft. La CI della #56 allo SHA `8be9d45217fc46a4e508b21c1a9b6e7e30e2c6a2` ha 46/47 test unitari riusciti: un test di alterazione del cookie Kinde modifica l'ultimo carattere base64url, che può differire solo nei bit di padding senza cambiare la firma decodificata. La correzione candidata altera invece bit significativi della firma, senza modificare il Worker.
- **Cloudflare, VERIFIED READ-ONLY:** `piantee-db` esiste e contiene la view `public_catalog` e i trigger `public_listing_version_*` della migration v2. Nessun Worker `piantee` nell'account, che ospita anche Worker e D1 TheLogBook; nessuna risorsa dell'altro progetto è stata modificata.
- **PENDING:** verifica effettiva dell'identità email dell'utente finale tramite flusso Kinde, provisioning sicuro dei sei binding/secret del Worker, gate sul candidato, pubblicazione diretta del sito finale dopo autorizzazione specifica e prove reali login/catalogo/gestionale. Non confondere la verifica dell'account Business con quella dell'utente applicativo.

---

## Kinde Piantee — unico utente applicativo creato (18/11/2026)

**Evidenza:** screenshot del profilo utente nella console `piantee.kinde.com`, accompagnato dalla conferma del proprietario di aver creato e salvato l'account da `Users`. La schermata mostra un ID Kinde assegnato, un'identità email primaria contrassegnata **unverified**, `Sign ins: 0` e nessun accesso precedente. Si tratta di un **utente finale dell'app**, non di un membro del team Kinde. L'identificativo utente e l'email, essendo dati personali/identificativi, **non sono riportati in documentazione o issue pubbliche**; non usare l'email come prova sufficiente per autorizzare l'owner.

**Stato certo:** account creato, identità email non ancora verificata nell'ultima schermata, nessun login riuscito. Restano da completare la verifica tramite flusso Kinde e l'impostazione della password personale. Kinde documenta che anche con Email+Password attivo la verifica iniziale può richiedere **un codice email una tantum**: questo non equivale a riabilitare il metodo permanente Email+Code (https://docs.kinde.com/authenticate/authentication-methods/email-authentication/ e https://docs.kinde.com/authenticate/about-auth/authentication-methods/). Non impostare artificialmente l'email come verified né inserirne la password nei file.

**Passaggi ancora pendenti:** rileggere i quattro URI OAuth salvati, verificare che nell'ambiente Kinde siano presenti soltanto il singolo utente finale e il login Email+Password, completare verifica email/password con il provider e inserire il subject esatto di quell'utente nel secret binding `KINDE_OWNER_SUB` del solo Worker Piantee, insieme agli altri secret Kinde. Non condividere subject/email o secret con TheLogBook. Il sito Cloudflare non è stato collaudato in questa operazione.


---

## Kinde Piantee — policy di accesso salvate (18/11/2026, conferma proprietario)

**Confermato dall'owner:** nella Business dedicata `piantee.kinde.com` sono state eseguite e salvate entrambe le modifiche:
- Scheda applicazione **Authentication**: `Email → Code` disabilitato; `Email → Password` già attivo nell'ultimo screenshot e non indicato come modificato.
- **Settings → Environment → Policies**: `Allow self sign-up` disabilitato e salvato per l'ambiente.

Queste modifiche sono **conferme operative del proprietario**, non una lettura diretta successiva al salvataggio; non attestano da sole un login riuscito. L'assenza di self-sign-up non impedisce di creare manualmente utenti da `Users → Add user` (documentazione Kinde: https://docs.kinde.com/manage-users/add-and-edit/add-and-edit-users/). Il prossimo passaggio è creare **un solo utente finale** nella Business Piantee, evitando di usare `Settings → Team` per aggiungere amministratori Kinde. Dopo averlo creato, verificare l'email e acquisire in modo sicuro il subject Kinde, senza riportare email, password, secret o token in GitHub. Da verificare inoltre il read-back dei quattro URI OAuth, l'esistenza di eventuali connessioni social attive e il login live Cloudflare Worker. Nessuna modifica o condivisione con TheLogBook.

## Kinde Piantee — screenshot Authentication e conferma salvataggio Details (18/11/2026)

**Evidenza:** l'owner ha riferito di aver premuto **Save** sui campi Details e ha inviato screenshot della scheda **Authentication** dell'app Piantee nella Business `piantee.kinde.com`. Il salvataggio dei quattro URI è **riferito dall'owner, non ancora verificato tramite ricarica e lettura dei campi**.

**Stato visibile dei toggle prima di ulteriori modifiche:** `Email connections → Code = ON`, `Email connections → Password = ON`. Quindi entrambi possono apparire contemporaneamente abilitati nell'interfaccia attuale (la precedente affermazione di esclusività è smentita dallo screenshot). `Phone → Code = OFF` (opzione Paid), `Username → Code = OFF`, `Username → Password = OFF`. L'attivazione di connessioni social non è determinabile da questa schermata: il pulsante `Manage connections` non mostra lo stato delle singole connessioni.

**Istruzioni al proprietario, ancora da confermare come salvate:** disabilitare `Email → Code`, mantenere `Email → Password` ON, lasciare gli altri metodi OFF e premere **Save**. In `Settings → Environment → Policies` disattivare **Allow self sign-up** separatamente; nascondere `No account? Create one` nei Details non costituisce una regola di sicurezza. Verificare le impostazioni dopo il salvataggio, creare manualmente un solo utente finale e testare l'accesso reale. Non condividere password, Client Secret, OTP o token. TheLogBook rimane indipendente.


---

## Kinde Piantee — verifica applicazione Details (18/11/2026)

**Evidenza:** tre screenshot dell'owner, console `https://piantee.kinde.com/admin/`, applicazione denominata **Piantee**. Confermati **Type = Back-end web**, **Language/framework = Other back end**, issuer Kinde `https://piantee.kinde.com`; Client ID e Client Secret presenti, quest'ultimo mascherato. Nessun valore di credenziale è riprodotto nel repository. L'applicazione esiste quindi nella **Business corretta**: l'annotazione precedente che ne indicava l'esistenza come non verificata è superata.

**Valori osservati, non ancora salvati:**
- `Application homepage URI`: vuoto → impostare `https://piantee.califano-ger.workers.dev/`.
- `Application login URI`: vuoto → impostare `https://piantee.califano-ger.workers.dev/api/auth/login`. L'endpoint GET è già presente nel Worker.
- `Allowed callback URLs`: vuoto → impostare `https://piantee.califano-ger.workers.dev/api/auth/callback`.
- `Allowed logout redirect URLs`: vuoto → impostare `https://piantee.califano-ger.workers.dev/`.
- Opzioni `Authentication experience` osservate: **ON** `Show 'Already have an account? Sign in'`, **ON** `Show 'No account? Create one'`, **ON** `Use Gravatar fallback`; **OFF** schermi di accesso personalizzati, raccolta nome/cognome, consenso marketing, pulsante SSO, portale self-service e Device Authorization. Consigliato porre su **OFF** almeno link `No account? Create one` e fallback Gravatar; lasciare le altre disattivate. Questi interruttori sono preferenze UI, **non** sostituiscono il blocco self-sign-up.

**Azioni ancora pendenti:** l'owner deve inserire i quattro URI, controllare le opzioni e premere **Save**, poi rileggere i campi salvati. Successivamente verificare in `Authentication` **Email + password** invece di Email + code, e in `Settings → Environment → Policies` **Allow self sign-up = OFF** (documentazione: https://docs.kinde.com/authenticate/custom-configurations/disable-sign-up/). Creare manualmente **un solo utente** Kinde e verificare il suo subject senza includere identificativi personali o segreti nei file. Client secret e chiave sessione vanno configurati nei secret binding del Worker, non nel repository. Non sono stati verificati salvataggio URL, credenziali, autenticazione reale o deploy; non segnare l'integrazione Kinde completata. TheLogBook non modificato.


---

## Kinde Piantee — onboarding del proprietario (18/11/2026)

**Evidenza:** screenshot della console Kinde forniti dal proprietario e conferma testuale dell'azione. La schermata finale mostra `piantee.kinde.com/admin/...` e la dashboard di benvenuto: Business **Piantee** distinta da `thelogbook.kinde.com`, con selezione iniziale **Europe – Ireland**, `1–10` dipendenti. L'owner ha scelto **Use Kinde with my existing code base**, poi **Other back end**, ha indicato un accesso «solo con mail» nel wizard e ha chiuso il popup **Almost there** scegliendo di esplorare autonomamente. Non sono stati mostrati i dettagli persistiti di **Applications**, né un login effettivamente riuscito.

**Da verificare e configurare in Kinde (NON dichiarare completato):**
1. In `Settings → Applications → Customer identity` verificare che esista **un'unica applicazione Piantee** di tipo **Back-end web** nella Business `piantee.kinde.com`. Se manca, crearla lì, non in TheLogBook.
2. Nella scheda `Authentication` dell'app abilitare **Email + password**, disattivare **Email + code** per l'app e non abilitare connessioni social. Separatamente, in `Settings → Environment → Policies` disattivare **Allow self sign-up** (policy dell'intera Business Piantee), poi creare manualmente l'unico account. La selezione «solo mail» nel wizard **non prova** che sia attivo l'accesso con password: Email + code è il default delle nuove Business. Riferimenti Kinde: https://docs.kinde.com/authenticate/authentication-methods/set-up-user-authentication/ e https://docs.kinde.com/authenticate/authentication-methods/password-authentication/.
3. In `Details` registrare `Application homepage URI=https://piantee.califano-ger.workers.dev/`, `Allowed callback URLs=https://piantee.califano-ger.workers.dev/api/auth/callback`, `Allowed logout redirect URLs=https://piantee.califano-ger.workers.dev/`. Verificare prima dello stato live, senza inventare altri redirect.
4. Creare **un solo utente finale** Kinde, distinguendolo dai membri della Business, verificare l'indirizzo email e individuare il suo `sub` per il secret `KINDE_OWNER_SUB` del Worker. Password, client secret, session key, OTP e token **non devono essere inviati in chat, issue o GitHub**.
5. Uno screenshot precedente mostrava una possibile **app Piantee nella Business TheLogBook** su `thelogbook.kinde.com`. Presenza/uso attuali non verificati: non cancellare nulla prima di un controllo separato, né riutilizzare identificativi/secret fra le Business.

**Stato software:** GitHub `gernotfound/piante` `main` `652599776c96eb057ee0eb294935241ab14f476b`, CI post-merge del run `44274438225` completata con successo; API e UI D1, catalogo e diario integrate. Database `piantee-db` EU con schema v1+v2 e zero specie/piante/pubblicazioni all'ultima lettura provider; nessun deploy Worker Piantee o test login Kinde live dimostrato. Firebase legacy rimosso **dal repository**, non cancellato nei provider Google. Cloudflare e TheLogBook condividono solo l'account Cloudflare e le quote Free, non risorse applicative.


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


# Piantee — aggiornamento di migrazione 18/11/2026

- Autorizzato fresh start completo: la nuova applicazione non include più SDK, login, database, test o workflow di deploy Firebase. **La pulizia del repository non è cancellazione del database o degli utenti Firebase live.** Verificare i dati nel provider prima di eliminarli.
- [PR #52](https://github.com/gernotfound/piante/pull/52) integrata con squash su main `edfcf680f016eedfec26ed44519373c7adb21d64`; CI post-merge confermata verde.
- Cloudflare: creato `piantee-db` **EU**, UUID `f85671bc-a83c-4319-aa0f-503d0a81f042`, read replication disabilitata. D1 v1 applicata con 24 istruzioni e query di verifica su `taxa`, `specimens`, `public_listings`: tutte 0 righe.
- Stesso account Cloudflare di TheLogBook, ma nessun binding, Worker, database o secret condiviso. Le quote Free rimangono condivise.
- Kinde: un nuovo tenant/app Piantee con email/password owner e self-signup OFF è ancora da configurare nel provider. Kinde TheLogBook non va riutilizzato. Nessun Worker `piantee` pubblicato e nessun collaudo browser live effettuato.

---


## Aggiornamento 17/11/2026 — Kinde e isolamento

Decisione owner: Piantee usa Kinde per email/password dedicate, un solo amministratore con subject Kinde verificato sul Worker; niente Cloudflare Access, signup pubblico o Firebase Auth. Stesso account Cloudflare di TheLogBook, ma Worker `piantee`, D1 `piantee-db`, tenant/app Kinde, credenziali e sessioni **separati**; quote gratuite Cloudflare condivise. Il candidato CF-03 implementa Code+PKCE, state/nonce, verifica JWT RS256, cookie di sessione firmato host-only, logout Kinde. Le scritture CRUD restano bloccate e il login non è ancora collaudato su provider live. Configurazione necessaria: `KINDE_ISSUER`, `KINDE_SITE_ORIGIN`, `KINDE_CLIENT_ID`, `KINDE_CLIENT_SECRET`, `KINDE_OWNER_SUB`, `KINDE_SESSION_KEY` (chiave random base64url 32 byte). Callback da registrare su Kinde: `https://piantee.califano-ger.workers.dev/api/auth/callback`; logout redirect: `https://piantee.califano-ger.workers.dev/`. Disabilitare self-sign-up nel tenant Piantee e scegliere email+password. Non riutilizzare segreti, utenti o tenant di TheLogBook.

# Piantee → Cloudflare: contesto operativo e indirizzo gratuito

**Ultimo read-back provider: 17/11/2026.** Nell'account condiviso risultano solo Worker e D1 TheLogBook; nessuna risorsa Piantee. Cloudflare Access non abilitato e non più scelto per Piantee: login Kinde indipendente. Gli SHA e gli stati delle PR menzionati nei checkpoint precedenti sono storici, non sostituiscono nuove letture GitHub/provider.

## Decisione vincolante e avanzamento — 14/11/2026

- **Unico amministratore per tutta la vita del prodotto:** nessuna registrazione pubblica, nessun altro account, invito, ruolo o tabella utenti D1. Visitatori anonimi consultano soltanto il catalogo pubblicato. La verifica JWT firma/issuer/audience/subject dell'unico owner è sul Worker; più dispositivi del medesimo proprietario non implicano più utenti. Se occorre recuperare/sostituire l'identità, procedura controllata nel provider con revoca delle sessioni, non funzione di auto-registrazione.
- **CF-05 nuovo candidato su branch `cf-05-single-owner-private-read-20261114`:** da main `c2b9755fe314675f95009a989d40cd680baabded`, predisposte API GET private `/api/v1/admin/specimens` e `/api/v1/admin/taxa`, liste paginabili e dettagli, *solo* dopo JWT verificato. Tutte le scritture restano negate. Verifiche candidate/merge/CI vanno riletti su GitHub: qui non si anticipano risultati.
- **Cloudflare provider letto in sola lettura il 14/11:** solo Worker `thelogbook-frontend` e D1 `thelogbook-cf02-eu-isolated-20261113` (`eu`); assenti Worker e D1 Piantee. Access API `GET /access/apps` risponde `access.api.error.not_enabled`: servizio **non abilitato**. Nessuna creazione, attivazione o modifica di provider in questo incremento; evitare effetti collaterali su TheLogBook.
- **Blocchi di rilascio:** attivazione separata Cloudflare Access con policy limitate a tutte le route admin (anche ingress alternativi), nuovo proprietario e MFA/recovery, D1 UE vuoto, CRUD con transazioni/CAS, UI mobile, prove di backup, quote e browser live. I test isolati non certificano login né pubblicazione.

## Stato corrente e blocchi verificati — 14/11/2026

- **GitHub prima del merge PR #50:** `main` `f4eaf0ea8ea4554d35521899ae8f4e5d48bd6447`; [PR #49](https://github.com/gernotfound/piante/pull/49) **merged**, CI main [43450295236](https://github.com/gernotfound/piante/actions/runs/43450295236) **7/7 success**; Rules e Hosting successivi senza operazioni privilegiate. [PR #50](https://github.com/gernotfound/piante/pull/50) ha implementato la verifica JWT, CI [43584546968](https://github.com/gernotfound/piante/actions/runs/43584546968) **7/7 success** sul commit `ef3364776235e53122c4ca6034b5263632f2262e` (candidato storico). Verificare il merge e ogni commit successivo, non inferirli dalla CI precedente.
- **Cloudflare API sola lettura:** sottodominio account `califano-ger`, solo Worker `thelogbook-frontend` e D1 `thelogbook-cf02-eu-isolated-20261113` giurisdizione `eu`, entrambi di TheLogBook. Nessun Worker `piantee`, nessun D1 `piantee-db`, nessun binding live Piantee.
- **Access non abilitato:** `GET /accounts/{account_id}/access/apps` ha restituito HTTP 403 / `access.api.error.not_enabled`. L'implementazione di verifica JWT non attiva da sola un servizio di login. Devono essere configurati e verificati senza effetti su TheLogBook: Access per i soli percorsi admin, nuovo proprietario, audience, sessioni, recovery, URL alternativi e sostenibilità Free.
- **Destinazione:** Worker + Static Assets + D1 + Access per il nuovo Piantee, con GitHub per sorgenti/CI e fotografie HTTPS esterne quando disponibili. Firebase resta sistema separato fino a GO e dismissione autorizzata. **Fresh Start assoluto**, senza dati/account importati.

## Decisioni di prodotto vigenti

- **Fresh Start:** la nuova app Cloudflare nasce con D1 **nuovo e vuoto** e un nuovo account/identità amministrativa. Non importare, replicare, convertire né riutilizzare account, sessioni, dati botanici o record dell'attuale Firebase. Non creare adattamenti per schede legacy.
- **Hosting target:** Cloudflare Workers con Static Assets e API; D1 SQL da creare in giurisdizione EU quando autorizzato. Architettura e criteri nelle issue [EPIC #32](https://github.com/gernotfound/piante/issues/32), [CF-02 #35](https://github.com/gernotfound/piante/issues/35) e fasi collegate.
- **Indirizzo scelto dall'owner il 13/11/2026:** `https://piantee.califano-ger.workers.dev` per il nuovo Piantee su Cloudflare, senza acquistare un dominio. Il proprietario ha esplicitamente confermato il nome **dopo** aver visto il campo `Worker name` della console. Questa è una **decisione di prodotto** e **non** equivale a creazione/prenotazione del Worker o al GO per il sito in produzione. Il suffisso `califano-ger.workers.dev` è condiviso con TheLogBook e non va modificato. Un hostname `workers.dev` non è un dominio registrato con gestione DNS autonoma; le protezioni disponibili e le regole WAF sul dominio personalizzato non sono identiche.
- **Vecchia produzione separata:** `https://piantee.web.app` resta gestita da Firebase; nessun DNS, dato, account o servizio legacy viene modificato automaticamente. La chiusura del vecchio stack è una decisione distinta e potenzialmente distruttiva.

## Evidenze osservate sulla console Cloudflare

| Data e provenienza | Evidenza | Limite |
|---|---|---|
| 2026-11-13, **USER-REPORTED screenshot** Workers & Pages | Sottodominio account: `califano-ger.workers.dev` | Screenshot, non read-back API; valore modificabile dall'account |
| 2026-11-13, **USER-REPORTED screenshot** | Una sola applicazione elencata: `thelogbook-frontend`, URL `thelogbook-frontend.califano-ger.workers.dev` | Una pagina elenco non prova assenza di altre risorse su account differenti, né integrazioni backend |
| 2026-11-13, **USER-REPORTED screenshot** | Il pannello mostra quota Workers giornaliera di 100.000 richieste nel riepilogo Free | Quota riferita alla schermata, non impegno futuro né verifica del consumo effettivo; considerare TheLogBook nello stesso account |
| 2026-11-13, **VERIFIED-REPO GitHub** | `main` all'atto della rilevazione: `1b0e910327a648286f071a0d1e73c3af2d48b8af`; codice corrente Firebase, nessun file Cloudflare Worker nella tree `main` osservata | Ricontrollare SHA prima di ogni modifica; la pianificazione nelle issue non equivale a implementazione |

Non riportare nei documenti pubblici email di account, segreti, token, identificativi personali o dati Firebase esistenti. Il sottodominio account e gli hostname dei Worker sono pubblici e necessari a documentare il routing.


## Schermata di scelta del nome — 2026-11-13 (USER-REPORTED screenshot; NO DEPLOY)

- Il proprietario ha aperto **Create application → Start with Hello World! → Deploy Hello World** nella console Workers. La schermata mostra il campo **Worker name** con l'anteprima `piantee.califano-ger.workers.dev` e una spunta di validazione; il proprietario **non ha confermato il nome**, quindi l'anteprima non è una decisione né una prova di provisioning o di prenotazione.
- Il campo consente di modificare il prefisso (nome del Worker). Il suffisso account `califano-ger.workers.dev` è condiviso con TheLogBook e non va cambiato nell'ambito di questa configurazione senza analizzare le conseguenze.
- Sono visibili l'opzione **Protect with Cloudflare Access** con selettore apparentemente disattivato e il pulsante **Deploy**. Non è stata mostrata alcuna azione su questi controlli; la posizione visiva del toggle non prova che la futura app sarà o resterà non protetta.
- Questo flusso genera un **Worker Hello World**, non il codice Piantee. Non cliccare Deploy per creare un segnaposto prima di aver scelto nome e strategia di rilascio/Access; nessun hostname Piantee è attestato come live, né sono stati creati D1 o altri servizi.
- **Decisione successiva verificata:** nome approvato `piantee`; non fare deploy del Worker Hello World come surrogato del frontend. Preparare Worker reale tramite il percorso CF-02 e verificare URL/runtime solo dopo un rilascio autorizzato; mantenere PR draft e gate CF-02/CF-09 pendenti.


## Conferma URL e verifica diretta Cloudflare — 2026-11-13

- **USER-APPROVED:** il proprietario ha confermato espressamente `piantee.califano-ger.workers.dev` e chiesto di procedere; il nome del Worker destinato a Piantee sarà `piantee`.
- **VERIFIED-CLOUDFLARE-API, sola lettura:** endpoint `GET /accounts/{account_id}/workers/subdomain` restituisce `califano-ger`; `GET /accounts/{account_id}/workers/scripts` restituisce un solo Worker `thelogbook-frontend`. Nessun Worker denominato `piantee` compare nell'elenco al momento della verifica. Non prova disponibilità riservata, funzionamento TLS o hostname pubblicato.
- **PENDING:** nessun codice Piantee è stato deployato su Cloudflare; non esistono prova di D1, autenticazione, security gate o URL pubblicamente raggiungibile. Il pulsante `Deploy` della procedura Hello World non serve per pubblicare il prodotto vero e non va usato come scorciatoia.
- **Azione successiva:** lavorare sulla vera app con il nome `piantee`, mantenendo integrità dei gate CF-02/CF-09 e senza toccare TheLogBook, Firebase o dati attuali. Conservare hostname come decisione; leggere il provider dopo un eventuale provisioning autorizzato.

## Aggiornamento GitHub — integrazione seriale del 13/11/2026

Questo è un checkpoint storico basato su GitHub, da ricontrollare prima di ogni nuovo merge. Le verifiche sul provider Cloudflare descritte sopra mantengono la propria data e non vengono aggiornate implicitamente dai commit.

- La [PR #43](https://github.com/gernotfound/piante/pull/43) è stata integrata con squash merge nel commit `4b07f7ce75232a68de300828d83f588dfe0440bd`. [CI main 43420318487](https://github.com/gernotfound/piante/actions/runs/43420318487) **success**. Nel successivo [workflow Firestore Rules 43420595130](https://github.com/gernotfound/piante/actions/runs/43420595130) e [workflow Hosting 43420632354](https://github.com/gernotfound/piante/actions/runs/43420632354), la verifica del perimetro ha dato esito positivo, ma **tutti gli step privilegiati di riconciliazione e deploy Firebase sono risultati skipped**: nessuna pubblicazione legacy provocata dal commit CF-02
- La [PR #45](https://github.com/gernotfound/piante/pull/45) è stata integrata con squash merge nel commit `40f52303e6413a6dbaf89eeceb88eb2476af5ce6`. Sono entrati soltanto modello D1, test SQLite sintetici e documentazione; **nessuna migration applicata a un D1 remoto**. [CI post-merge 43420972635](https://github.com/gernotfound/piante/actions/runs/43420972635) **COMPLETED/SUCCESS** sullo SHA `40f52303e6413a6dbaf89eeceb88eb2476af5ce6` verificato direttamente in GitHub
- La [PR #46](https://github.com/gernotfound/piante/pull/46) è **MERGED** su `main` allo SHA `f716f34a931de43f9460415bb137dbd12772a656`; la [CI post-merge 43422068337](https://github.com/gernotfound/piante/actions/runs/43422068337) è **COMPLETED/SUCCESS** sullo stesso SHA. Include API e frontend pubblici Cloudflare, ma nessun deploy/provider Cloudflare.
- **Non confondere repository e provider:** la disponibilità dei sorgenti sul main non crea né rende raggiungibile il Worker `piantee`; D1 EU, binding, autenticazione proprietario, configurazione `cf`, verifica native runtime e rilascio sono ancora fasi distinte. Nessun dato/account Firebase deve essere importato

## Checkpoint incrementale CF-04 — 13 novembre 2026 (VERIFIED-REPO CANDIDATE, NO DEPLOY)

- Stato di partenza verificato: `main` `f716f34a931de43f9460415bb137dbd12772a656`, con le PR #43/#45/#46 integrate. Il codice pubblico Workers/D1 è nel repository, ma il runtime Cloudflare non è attivo.
- Lettura diretta Cloudflare in sola lettura, account con sottodominio `califano-ger`: un Worker (`thelogbook-frontend`) e un D1 (`thelogbook-cf02-eu-isolated-20261113`) che appartengono a un altro progetto. **Zero Worker `piantee`, zero D1 Piantee**. Nessuna modifica a quelle risorse.
- Nuovo candidato nella [PR draft #47](https://github.com/gernotfound/piante/pull/47), branch `cf-04-catalog-search-filters-20261113`: query `q` e `category` parametrizzate contro la sola vista pubblica, prefisso `#` limitato ai codici, categorie deduplicate senza distinzione fra maiuscole ASCII, UI mobile form con stato applicato distinto dalla bozza, URL condivisibili, reset, gestione richieste obsolete e test SQL/browser. Il risultato CI va associato allo SHA di HEAD effettivo della PR, non a un commit precedente. Contratti: [API Workers](../architecture/cloudflare-api.md), [D1](../architecture/cloudflare-data-model.md). Stato di CI, PR e SHA vanno riletti da GitHub prima di dichiararli verificati; qui non si anticipa l'esito.
- Nessuna risorsa nuova, migration remota, credenziale, DNS o deploy in questa fase. Per test nativi Worker+D1 è necessaria CLI `cf` installata/configurata in ambiente dedicato: non considerare SQLite `node:sqlite` un test D1. Autenticazione owner CF-03 e cutover ancora pendenti.

## Prossimi passi e gate

1. **Nome confermato:** `piantee`. Dal percorso `Create application → Start with Hello World!`, non fare `Deploy` del codice dimostrativo; per il vero rilascio è necessario predisporre codice, build, bindings e gate della nuova app, poi creare/pubblicare il Worker finale.
2. **Nessun deploy placeholder automatico.** La creazione di un Worker di esempio può renderlo accessibile pubblicamente: verificare con l'owner il passaggio conclusivo e il collegamento al futuro build reale. Non cambiare il Worker di TheLogBook né il sottodominio comune `califano-ger.workers.dev`.
3. Per infrastruttura futura: preparare test isolati, confini client/server, D1 EU nuovo, auth admin nuova, quote/sicurezza/API, controlli exact-SHA e rollback. Vietato popolare D1 di produzione con dati demo o Firebase.
4. Dopo la creazione/deploy autorizzati: controllare l'hostname effettivo da provider e via HTTPS, accesso guest/admin e URL alternativi, eventuali bypass, TLS, errori/quote; registrare esito e SHA. Separare CI verde, deployment e prova runtime.
5. Prima di modificare `main` o pubblicare Piantee Cloudflare: rispettare i gate in [CF-09 #42](https://github.com/gernotfound/piante/issues/42). Il presente aggiornamento documentale non autorizza merge, deploy, eliminazioni, migrazioni o cambi di billing.

## Tracciamento e handoff

- [CF-EPIC #32](https://github.com/gernotfound/piante/issues/32): indice e vincoli globali, scelta Fresh Start.
- [CF-00 #33](https://github.com/gernotfound/piante/issues/33): fattibilità Free e budget/quota account condivisa.
- [CF-02 #35](https://github.com/gernotfound/piante/issues/35): Worker/Static Assets/API e D1 EU isolato, provisioning e CI.
- [CF-07 #40](https://github.com/gernotfound/piante/issues/40): API security, URL alternativi, WAF/Access/Turnstile, rate limiting.
- [CF-09 #42](https://github.com/gernotfound/piante/issues/42): hostname, E2E, GO di rilascio, cutover e dismissione separata.

Per nuove chat: partire da questo file, issue di fase e **nuova lettura di HEAD/PR** e console; il solo screenshot conferma **sottodominio account già esistente**, non **hostname Piantee creato**.


## Aggiornamento 13 novembre 2026 — PR #47 integrata; prossimo gate runtime locale

La [PR #47](https://github.com/gernotfound/piante/pull/47) è stata integrata mediante squash su `main` allo SHA `56568b99e74e7a8b49190e4547f50a7617389e7f`. La [CI post-merge 43430566780](https://github.com/gernotfound/piante/actions/runs/43430566780) ha superato cinque job. I workflow [Rules 43430887513](https://github.com/gernotfound/piante/actions/runs/43430887513) e [Hosting 43430928683](https://github.com/gernotfound/piante/actions/runs/43430928683) sono conclusi senza eseguire i passaggi privilegiati: Firebase non è stato pubblicato di nuovo.

Il prossimo incremento CF-02 introduce una verifica riproducibile del Worker e D1 tramite **Miniflare/workerd locale**. Non è un test del D1 remoto in giurisdizione UE, né del router Static Assets o del rilascio. Restano vincolanti Fresh Start, zero import Firebase, account/risorse TheLogBook intatti, divieto di provisioning e deploy senza autorizzazione.


## PR #48 integrata e nuova fase di packaging (13 novembre 2026)

La [PR #48](https://github.com/gernotfound/piante/pull/48) è stata integrata tramite squash in `main` `b18953bbf083c79592be0e1da3cb14730c3c006e`. La [CI post-merge 43433161078](https://github.com/gernotfound/piante/actions/runs/43433161078) ha concluso **SUCCESS 6/6**, incluso workerd/D1 locale. I workflow [Rules 43433443662](https://github.com/gernotfound/piante/actions/runs/43433443662) e [Hosting 43433483870](https://github.com/gernotfound/piante/actions/runs/43433483870) hanno completato senza eseguire alcuno step di deploy privilegiato. La produzione Firebase non è stata modificata dal merge.

Nuova fase CF-02: predisposizione del packaging statico attraverso `cf` e Vite, alimentato solo dalla allowlist dei file pubblici. È un candidato di build, non un Worker live; l'account TheLogBook e tutti i database esistenti devono rimanere intatti. Creazione D1 EU e pubblicazione necessitano un mandato distinto e verifiche live.

### Checkpoint candidato CF-02 packaging — 13 novembre 2026

La [PR #49](https://github.com/gernotfound/piante/pull/49), draft al momento del checkpoint storico e poi integrata, introduce `cf` + Vite v2 beta per generare localmente lo Static Assets bundle e il Worker API, mantenendo l'allowlist di quattro asset di origine, il frontend separato da `src/` Firebase e la destinazione `piantee`. La build passa per `npm run build:cloudflare:cf`, che genera il Build Output canonico senza credenziali e senza deploy. Il controllo locale conferma il modulo Worker e la struttura degli asset, **non** che il Worker sia online né che esista un D1. La [CI 43437294827](https://github.com/gernotfound/piante/actions/runs/43437294827) è stata SUCCESS 7/7 sul commit preliminare `4a64ff2635301ecd89df6d76839ad40f6a06eee9`; ogni successivo commit richiede un nuovo gate exact-SHA. Nessun provisioning autorizzato in questa fase.


## Candidato CF-03 — Access owner JWT, 14 novembre 2026

Nuovo branch `cf-03-access-jwt-owner-20261114`, [PR draft #50](https://github.com/gernotfound/piante/pull/50), base remoto `f4eaf0ea8ea4554d35521899ae8f4e5d48bd6447`. Prima implementazione isolata del confine amministratore Cloudflare Access: verifica RS256/JWKS firmato, `iss/aud/sub/type/exp/nbf/iat` e fail-closed per assenza configurazione/chiave/sessione; `GET /api/v1/admin/session` è l'unica route nuova dopo autenticazione. Nessun CRUD e nessun collegamento Firebase. La CI finale [43584546968](https://github.com/gernotfound/piante/actions/runs/43584546968) è **success 7/7** sul candidato `ef3364776235e53122c4ca6034b5263632f2262e`; l'esito del merge e di eventuali commit successivi è distinto.

**Provider:** 14/11/2026, lettura Cloudflare: subdomain `califano-ger`, solo Worker `thelogbook-frontend` e D1 `thelogbook-cf02-eu-isolated-20261113` (EU). Nessun Worker né D1 Piantee. Nessuna modifica a Cloudflare, Firebase, account TheLogBook, IAM, DNS o billing eseguita da questo incremento. Piantee resta **non live**. Prima di consentire login bisogna predisporre una app Access con path di admin e nuovo soggetto owner, testare JWT/protezione di URL alternativi e recovery; dati Firebase **non vanno letti o trasferiti**.
