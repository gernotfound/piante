# Ricerca botanica e filtri climatici — Piantee

**Proposte UX nate il 06/11/2026, non implementazione confermata.** La priorità alle fruttifere e le categorie più ricche sono proposte da distinguere dallo stato attuale del Worker/D1. I filtri per **impollinazione, mesi di raccolta e coltivazione in vaso** sono requisiti di prodotto approvati; la presente iterazione introduce soltanto un filtro limitato ai **valori canonici espliciti** di impollinazione, mentre mesi di raccolta e vaso non sono ancora implementati come filtri pubblici; la definizione concreta di campi, comportamento, priorità e verifiche rimane in [CF-04 #37](https://github.com/gernotfound/piante/issues/37). Nessun dato Firebase viene importato.

## Fonti botaniche (consultate il 06/11/2026)

- [RHS — rusticità delle piante](https://www.rhs.org.uk/advice/rhs-hardiness-rating): le classi climatiche sono indicative e dipendono dalle condizioni di coltivazione.
- [UC IPM — scelta del sito per avocado](https://ipm.ucanr.edu/home-and-landscape/avocado-site-selection/): cultivar, esposizione e durata del freddo influiscono sulla tolleranza.
- [UCANR — avocado da seme](https://ucanr.edu/county/cooperative-extension-ventura-county/growing-avocado-seed): i semenzali non riproducono necessariamente una cultivar clonale.

Queste fonti non sostituiscono la verifica delle caratteristiche della singola pianta; non copiare immagini o descrizioni di terzi.

## Classificazione

Gruppo principale, non esclusivamente botanico:
- **Piante da frutto** (priorità di ordinamento): agrumi, tropicali e subtropicali, mediterranee, temperate, piccoli frutti, altre fruttifere.
- **Orto e tuberi**: piante coltivate soprattutto per radici, tuberi o altri organi non-frutti.
- **Altre piante**: ornamentali, aromatiche, succulente non classificate fra le fruttifere e altre.

La **forma di crescita** è un asse indipendente (albero, arbusto, rampicante, erbacea, succulenta). Una succulenta può anche essere una fruttifera. Questi gruppi sono una proposta UX: lo schema D1 corrente espone `category` e `growth_habit`, non una tassonomia pubblica più articolata.

**Nessun dato ricavato dalle vecchie conversazioni costituisce inventario commerciale.** Le classificazioni proposte richiedono identificazione botanica e conferma del proprietario: non creare automaticamente taxa, cultivar o esemplari nel D1, né attribuire al semenzale la cultivar del frutto madre.

## Ricerca intelligente senza servizi esterni

**Stato implementato:** il catalogo pubblico interroga la vista D1 `public_catalog` via Worker con ricerca `q` nei nomi e nel codice; la categoria è un filtro esatto e il prefisso `#` restringe ai codici. Le stringhe di ricerca sono parametrizzate con wildcard letterali. Non sono implementati come contratto pubblico corrente sinonimi automatici, tolleranza ai refusi o la ricerca sui record privati.

**Filtri approvati:** il filtro di impollinazione `pollination` usa esclusivamente le dichiarazioni esatte `Autofertile` e `Impollinazione incrociata` già presenti nei campi pubblici del taxon o della cultivar effettivamente associata (senza ereditarietà automatica per cultivar). Un testo diverso o mancante resta non classificato. Il gestionale mostra una nota accanto al campo di impollinazione: non sostituire descrizioni botaniche documentate con una classificazione arbitraria solo per ottenere corrispondenze. Mesi di raccolta e vaso sono **già approvati**, ma richiedono ancora definizione dei dati pubblicabili D1, API, UI e test. Gli altri filtri proposti (gruppo botanico, clima e ulteriori classificazioni) richiedono anche un'eventuale decisione di prodotto prima di essere realizzati. I filtri attuali del catalogo (`q` e `category`) sono preservati nell'URL dopo l'applicazione.

Nessuna chiamata a modelli AI, nessuna indicizzazione privata esterna, nessun nuovo servizio a pagamento.

## Impollinazione, raccolta e vaso

Questi tre filtri sono requisiti approvati. **Solo l'impollinazione esplicitamente dichiarata con valore canonico** è inclusa nella UI/API candidata; mesi di raccolta e vaso restano futuri. **Non** compilare i relativi valori automaticamente in base al solo nome botanico.

- Impollinazione: distinguere autofertilità, tipo sessuale, impollinazione incrociata e allegagione; per i semenzali non assumere le proprietà della cultivar madre. Lo schema D1 ha un campo testuale `pollination`, ma non impone gli enum legacy.
- Raccolta: le tabelle D1 `taxon_harvest_months` e `cultivar_harvest_months` possono registrare mesi espliciti (1–12), senza garantire l'esistenza di un filtro pubblico.
- Idoneità al vaso: `Adatta`, `Con accorgimenti`, `Non consigliata` sono possibili etichette UX, **non** un campo `potSuitability` implementato. Considerare vaso, substrato, portainnesto, potatura e ambiente.

Riferimenti: [RHS su scelta alberi da frutto, autofertilità e gruppi di impollinazione](https://www.rhs.org.uk/fruit/fruit-trees/choosing-the-best); [RHS coltivazione fruttifere in vaso](https://www.rhs.org.uk/education-learning/school-gardening/resources/food-growing/growing-fruit-in-containers).

## Temperatura

Nel modello D1, `cold_min_c` è una **temperatura minima indicativa** in °C per pianta adulta, acclimatata e in piena terra durante un episodio breve. Un eventuale filtro futuro «Resiste almeno a -5 °C» dovrà includere solo schede con valore documentato minore o uguale a -5, non quelle con dato assente. Il valore 0 non equivale al dato mancante.

La temperatura non è una garanzia di sopravvivenza: cultivar, durata, vento, terreno, vaso, età e umidità cambiano la tolleranza. Separare in futuro rusticità della pianta, danni alla fioritura e ore di freddo necessarie alla fruttificazione: sono misure differenti. Non derivare automaticamente soglie dalla sola specie.

Nel modello corrente la fonte è `cold_source_url` (HTTPS) e l'annotazione `cold_notes` resta gestionale, non automaticamente pubblica. L'amministratore deve verificare la fonte prima di attribuire una soglia: **questa è una regola editoriale**, non un vincolo backend che rende `cold_source_url` obbligatorio quando si inserisce `cold_min_c`. Nessun popolamento automatico.

## Confine fra proposta e implementazione

Lo schema conserva alias e mesi di raccolta, ma la vista `public_catalog` e la ricerca pubblica non li usano come filtri. L'API candidata supporta testo/codice, categoria e dichiarazioni esplicite di impollinazione; vedi [contratto API](../architecture/cloudflare-api.md) e [schema D1](../architecture/cloudflare-data-model.md). Ogni filtro aggiuntivo richiede di definire semantica, dati pubblicabili e verifiche di privacy/accessibilità; non aggiungere campi o servizi a pagamento senza effettiva necessità e autorizzazione. L'approvazione dei tre filtri già elencati non va richiesta nuovamente.

## Verifica manuale necessaria

Per i filtri **attuali**: viewport 320/360/390/768/1024+, ricerca e categoria, zero risultati, URL condiviso e indietro/avanti, errori API, tastiera, schede senza dati botanici, creazione e modifica admin senza perdita input. Per i filtri **futuri**: 0 °C, -5 °C, autofertilità ignota, raccolta su più mesi, vaso sconosciuto e combinazioni. Ogni evoluzione richiede test isolati, CI e verifica browser distinta; niente scritture di collaudo su D1 reale senza mandato.
