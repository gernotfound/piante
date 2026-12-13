# Piantee — modello dati D1

**Modello implementato:** SQL Cloudflare D1 `piantee-db` in giurisdizione UE. Il contratto dello schema è in `cloudflare/migrations/0001_initial.sql`, `0002_publication_version.sql`, `0003_specimen_measurements.sql`, `0004_cultivation_places.sql`, `0005_cultivation_events.sql`, `0006_specimen_inventory_state.sql`, `0007_cultivation_batches.sql`, `0008_public_botanical_profiles.sql` e `0009_owner_sessions.sql`, verificato da `tests/contracts/cloudflare-schema.test.js` e `tests/native/cloudflare-runtime.test.js`. La migrazione `0002_publication_version.sql` definisce tre trigger di pubblicazione; la loro applicazione effettiva al D1 reale, con data e prove provider, appartiene al [registro servizi](../operations/external-services-register.md), non si deduce dal solo codice.

## Tabelle e visibilità

| Tabella/vista | Funzione e confine |
| --- | --- |
| `taxa` | Profili botanici e classificazioni ancora incerte; alcuni campi sono visibili solo nella proiezione degli esemplari pubblicati |
| `taxon_aliases` | Nomi alternativi e sinonimi pubblicabili dichiarati dall'owner; massimo 20 per taxon via API, con chiave normalizzata e CAS atomico del profilo |
| `cultivars` | Cultivar collegate a un taxon; mai assegnare al semenzale la cultivar del frutto madre per inferenza |
| `taxon_harvest_months`, `cultivar_harvest_months` | Mesi esplicitamente documentati da 1 a 12, senza stime automatiche |
| `seed_lots` | Lotti e provenienza, incluse informazioni private del seme e note riservate |
| `specimens` | Esemplari, legami botanici, immagine, ubicazione privata, versione, informazioni gestionali |
| `specimen_code_reservations` | Registro permanente dei codici esemplare; nessun riutilizzo involontario |
| `journal_entries` | Osservazioni libere append-only riservate al proprietario; per i tipi strutturati usare cultivation_events |
| `specimen_measurements` | Misurazioni private datate per esemplare: altezza cm, diametro fusto mm, larghezza chioma cm; almeno una misura, NULL ignoto, zero valido; correzioni CAS senza cambiare ID/esemplare |
| `cultivation_locations` | Ubicazioni private gerarchiche con genitore scelto alla creazione, nome univoco fra fratelli e modifiche CAS. |
| `cultivation_containers` | Contenitori riutilizzabili, nome univoco, capacità L, diametro e altezza cm, materiale e substrato. |
| `container_placements`, `specimen_placements` | Spostamenti datati; un contenitore può ospitare più esemplari. Per una pianta in vaso il riferimento è al contenitore, non una seconda ubicazione duplicata. Ordine dello stato derivato per data, istante e ID della registrazione originale; una correzione non sposta un evento nella sequenza delle altre osservazioni dello stesso giorno. Correzioni e annullamenti sono nuove registrazioni collegate alla precedente; nessuna sovrascrittura. |
| `cultivation_events` | Eventi privati append-only, tipologia e data esplicite; colonne specifiche per acquisizione, germinazione, innesto, fioritura, allegagione, raccolta, irrigazione, concimazione, potatura, trattamenti, impollinazione, propagazione, stato sanitario e morte. Valori mancanti NULL; dose e unità insieme. Correzioni/annullamenti mantengono lo storico immutabile. |
| `specimen_cultivation_state` | Vista privata derivata, non scritta: ultime collocazioni e ubicazione del vaso, ultima altezza non NULL, ultimo stato sanitario, data di morte registrata, prima germinazione registrata. Esclude gli eventi e gli spostamenti sostituiti o annullati; non inferisce età o salute da valori mancanti. |
| `cultivation_batches` | Ricevute private immutabili delle operazioni multiple: UUID, tipo, digest SHA-256 del payload normalizzato, esito con ID/codici e data. Inserite atomicamente con gli esemplari o eventi; non duplicano note/dettagli privati. |
| `public_listings` | Atto esplicito di pubblicazione e relativo riepilogo/foto |
| `specimen_photos` | Foto private per esemplare; copertina unica e archivio cronologico, BLOB e miniature, versione e consenso esplicito |
| `specimen_photo_budget` | Singleton transazionale di byte, numero foto e revisione |
| `public_specimen_photos` | Vista binaria limitata a copertine autorizzate di piante pubblicate, senza note o dati privati |
| `public_catalog` | **Vista SQL pubblica** limitata ai campi consentiti; esclude lotto, provenienza, posizione, note interne e diario |

**Profili botanici pubblicabili:** `taxa.catalog_class`, `taxa/cultivars.pot_suitability` e `pot_notes` sono nullable; categorie specifiche e portamento restano distinti. La vista `public_catalog` proietta mesi del profilo applicabile, idoneità e note sul vaso, classe e alias pubblici; chiavi di ricerca sono interne alla vista e non serializzate. `PATCH` taxon/cultivar aggiorna mesi e alias (solo taxon) con CAS e batch atomico insieme ai campi del profilo. Nessuna eredità di mesi/vaso/freddo/impollinazione dal taxon per una cultivar associata; valori mancanti non producono corrispondenze nei filtri. Vedere [contratto API](cloudflare-api.md).

Campi botanici o agronomici non verificati rimangono `NULL`; `taxa.kind='unverified'` permette di creare un profilo senza inventare la specie. La registrazione manuale di cultivar, temperatura minima o impollinazione richiede evidenza adeguata; una fonte per la rusticità non deve diventare automaticamente una promessa commerciale. Questo è un vincolo editoriale: il Worker valida tipo/intervallo di `cold_min_c` e formato HTTPS di `cold_source_url`, ma **non** impone che la fonte sia compilata insieme al valore.

## Invarianti da preservare

- Foreign key, vincoli `UNIQUE`/`CHECK` e chiavi composte mantengono coerenti specie, cultivar, lotti e piante. I test sintetici provano anche collisioni e casi `INSERT OR REPLACE`.
- Un codice riservato è associato atomicamente all'esemplare e non si modifica/ricicla. Non presumere che trigger e vincoli sopravvivano a `DROP TABLE` o che un restore vecchio preservi la storia delle prenotazioni successive.
- Il diario, gli eventi e le collocazioni storiche sono append-only; non esiste una cancellazione generalizzata nell'API. Le FK e i trigger proteggono le registrazioni storiche nei percorsi SQL previsti. La futura eliminazione richiede una decisione esplicita che eviti la perdita di osservazioni.
- Aggiornamenti gestionali con `version`/CAS: se `UPDATE ... WHERE version=?` cambia zero righe, il Worker deve distinguere conflitto e record mancante. `0002_publication_version.sql` aggiorna anche la versione dell'esemplare alla pubblicazione/ritiro. Il trigger SQL del ritiro scrive `OLD.updated_at` e può retrodatare l'inventario: il Worker deve ripristinare il timestamp coerente **nello stesso batch D1**, solo dopo un DELETE riuscito ([PR #95](https://github.com/gernotfound/piante/pull/95)). Conservare tale invariante quando cambiano trigger, ordinamenti o cursori.
- La vista `public_catalog` riflette i profili tramite join; il ritiro elimina la riga pubblica, e le risposte API sono `no-store`. L'API pubblica usa query parametrizzate e una seconda allowlist di serializzazione.
- Filtri e ricerche correnti usano `LIKE` con wildcard escapate, categoria `NOCASE` ASCII, dichiarazioni esatte di impollinazione (cultivar prevalente, senza ereditarietà se non dichiarata) e paginazione keyset. Per dataset molto più grandi verificare il piano di query; FTS5 non è in uso.

## Verifiche e operazioni remote

Test SQLite/workerd e Chrome E2E con dati fittizi **non** provano persistenza remota, comportamento multi-device, backup o restore. Il D1 produttivo non va popolato per collaudi senza mandato specifico. Durante lo sviluppo il backup indipendente e il confronto con copie esterne non sono gate per lavori ordinari o migration. Prima di affidare al gestionale dati non ricreabili riesaminare la protezione e il piano di recupero con il proprietario secondo il [runbook D1](../operations/d1-recovery.md). Le verifiche dirette di integrità e conservazione dei dati, quando previste, restano distinte dal backup. Per il primo uso e le verifiche mancanti: [CF-09 #42](https://github.com/gernotfound/piante/issues/42).

## Registro privato delle sessioni owner

`0009_owner_sessions.sql` aggiunge soltanto `owner_sessions(session_hash,expires_at)` e l'indice sulle scadenze. Il registro parte vuoto, non modifica tabelle botaniche, viste, trigger o record esistenti. Non è una tabella utenti: nessuna identità o credenziale Kinde vi è conservata. Le sessioni valide richiedono hash registrato e scadenza corrispondente; i nuovi login hanno una durata assoluta di 30 giorni (senza proroga automatica), mentre le scadenze già emesse non cambiano; revoca mediante DELETE idempotente e pulizia delle scadute al login. Il registro non è esposto dalle viste/API; eventuali esportazioni applicative devono escluderlo. Una copia fisica D1 può includerlo: prima di un restore autorizzato sospendere tutte le API admin (non soltanto le scritture), poi prima di riaprirle svuotare il registro per non riattivare sessioni revocate e verificare un nuovo login. Non ripristinare il Worker con autorizzazione stateless pre-migrazione; eventuale emergenza richiede piano di revoca globale e verifica esplicita.

### Barriera di scrittura per recovery (0010)

La migration 0010 aggiunge la tabella transitoria recovery_write_grant e trigger di protezione su tutte le 18 tabelle precedenti, comprese le sessioni. Ogni batch mutante apre e chiude il grant nella stessa transazione; il vincolo FK differito impedisce di confermare una transazione con grant residuo. D1 rifiuta grant scaduti e scritture prive di grant. Le letture non aprono grant. Schema 10: 116 oggetti, 19 tabelle; il backup logico conserva le 17 tabelle dati ed esclude sessioni e grant. Lo stato live va verificato separatamente.

### Fotografie (0011)

La migration 0011 aggiunge due tabelle e la vista binaria pubblica; 136 oggetti e 21 tabelle applicative attese. Modifica soltanto la proiezione `photo_url` della vista del catalogo, senza riscrivere anagrafiche, codici, pubblicazioni o storico. Le nuove tabelle sono protette dalla barriera 0010. La contabilità transazionale limita byte e numero foto; la revisione è la somma delle versioni perché le foto non sono cancellabili. Il recovery verifica SHA-256 dei BLOB, FK e consenso oltre ai vincoli botanici. Vedere [contratto fotografie](../design/fotografie.md); stato live separato nel registro provider.

La migration 0012 rende `specimens.taxon_id` nullable. Un esemplare non classificato richiede un'etichetta non vuota e non può riferire cultivar o lotti; i trigger impediscono nuove pubblicazioni prive di specie e la rimozione della specie da una pianta pubblicata. I nuovi POST richiedono l'etichetta anche per gli esemplari classificati, senza riscrivere le etichette eventualmente mancanti dei record precedenti. Il rebuild è un'unica transazione con FK differite, copie delle tabelle dipendenti e confronto bidirezionale di tutti i valori prima di rimuovere le copie; nessun nuovo identificativo, versione o consenso fotografico. Schema 12: 139 oggetti, 21 tabelle. Il backup fotografico dichiara e verifica l'impronta integrale dello schema 12, conservando anche gli esemplari senza taxon e le relative foto private. Verifiche e applicazione live sono separate.

La migration 0013 aggiunge sei limiti REAL nullable agli esemplari: temperatura (°C), pH del terreno e vento (km/h), con ordinamento minimo/massimo quando entrambi noti. Nessun backfill o ereditarietà dal profilo botanico; i limiti sono privati e inclusi nel backup fotografico schema 13. Le colonne sono aggiunte senza ricostruire tabelle o modificare record preesistenti. L'intervallo termico tecnico è −90–70 °C, pH 0–14 e vento 0–1000 km/h; sono limiti di validazione, non raccomandazioni agronomiche.
