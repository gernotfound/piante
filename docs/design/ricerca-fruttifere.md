# Ricerca botanica e filtri climatici — Piantee

**Proposte UX nate il 06/11/2026, non implementazione confermata.** La priorità alle fruttifere e le categorie più ricche sono proposte da distinguere dallo stato attuale del Worker/D1. I filtri per **impollinazione, mesi di raccolta e coltivazione in vaso** sono requisiti di prodotto approvati ma **non sono implementati** come filtri pubblici nel Fresh Start Cloudflare; la definizione concreta di campi, comportamento, priorità e verifiche rimane in [CF-04 #37](https://github.com/gernotfound/piante/issues/37). Nessun dato Firebase viene importato.

## Benchmark consultato il 2026-11-06

- [Vendita Piante Online](https://www.venditapianteonline.it/categoria-prodotto/orto-frutteto-cucina/piante-da-frutto/): filtri per resistenza al gelo con soglie in °C, esposizione, altezza, fogliame.
- [Ingegnoli](https://www.ingegnoli.it/ita/piante/piante-da-frutto): tipologie fruttifere, autofertilità, fruttificazione, forme nane e colonnari.
- [Promesse de Fleurs](https://www.promessedefleurs.it/alberi-da-frutto.html): resistenza al freddo, altezza adulta e adattamento al giardino.
- [Food Forest Nursery](https://www.foodforestnursery.com/shop/fruit-trees/): zone di rusticità, ore di freddo, impollinazione, epoca di raccolta, coltivazione in vaso.
- [RHS hardiness](https://www.rhs.org.uk/advice/rhs-hardiness-rating): fasce di rusticità indicative, fortemente influenzate dalle condizioni concrete.
- [UC IPM avocado](https://ipm.ucanr.edu/home-and-landscape/avocado-site-selection/): tolleranza diversa per cultivar, esposizione, durata del freddo e stato della pianta.
- [UCANR semenzali](https://ucanr.edu/county/cooperative-extension-ventura-county/growing-avocado-seed): da seme non si ottiene in generale un'identica varietà clonale.

Non copiare immagini, descrizioni o database dei vivai; i riferimenti sono spunti UX e di affidabilità delle informazioni.

## Classificazione

Gruppo principale, non esclusivamente botanico:
- **Piante da frutto** (priorità di ordinamento): agrumi, tropicali e subtropicali, mediterranee, temperate, piccoli frutti, altre fruttifere.
- **Orto e tuberi**: piante coltivate soprattutto per radici, tuberi o altri organi non-frutti.
- **Altre piante**: ornamentali, aromatiche, succulente non classificate fra le fruttifere e altre.

La **forma di crescita** è un asse indipendente (albero, arbusto, rampicante, erbacea, succulenta). Una succulenta può anche essere una fruttifera. Questi gruppi sono una proposta UX: lo schema D1 corrente espone `category` e `growth_habit`, non i campi legacy `plantGroup` e `fruitType`.

Esempi dalle conversazioni precedenti (non inventario live verificato):

| Pianta menzionata | Gruppo proposto | Tipo / forma | Cautela |
|---|---|---|---|
| Avocado da seme di un frutto Hass | Piante da frutto | Tropicali e subtropicali / albero | Non assegnare la cultivar Hass al semenzale senza conferma |
| Passiflora edulis | Piante da frutto | Tropicali e subtropicali / rampicante | Non confondere con altre Passiflora rustiche |
| Passiflora ligularis | Piante da frutto | Tropicali e subtropicali / rampicante | Specie distinta da edulis |
| Fico d'India (Opuntia) | Piante da frutto | Mediterranee / succulenta | Non inventare cultivar, pezzatura o dolcezza |
| Batata | Orto e tuberi | Erbacea | Parte raccolta: radice tuberizzata |
| Topinambur | Orto e tuberi | Erbacea | Parte raccolta: tubero |
| Aloe spp. | Altre piante | Succulenta | Identificazione e uso alimentare non accertati |
| Cotone | Altre piante | Erbacea / fibrosa | Capsula botanica non implica pianta fruttifera alimentare |

Queste specie sono state discusse nelle chat; non assumere che siano tutte oggi coltivate, vendute o pubblicate. Nessuna riga D1 va creata automaticamente a partire dalle chat.

## Ricerca intelligente senza servizi esterni

**Stato implementato:** il catalogo pubblico interroga la vista D1 `public_catalog` via Worker con ricerca `q` nei nomi e nel codice; la categoria è un filtro esatto e il prefisso `#` restringe ai codici. Le stringhe di ricerca sono parametrizzate con wildcard letterali. Non sono implementati come contratto pubblico corrente sinonimi automatici, tolleranza ai refusi o la ricerca sui record privati.

**Filtri futuri, non disponibili ora:** impollinazione, mesi di raccolta e vaso sono **già approvati come requisiti**, ma richiedono ancora definizione dei dati pubblicabili D1, API, UI e test. Gli altri filtri proposti (gruppo botanico, clima e ulteriori classificazioni) richiedono anche un'eventuale decisione di prodotto prima di essere realizzati. I filtri attuali del catalogo (`q` e `category`) sono preservati nell'URL dopo l'applicazione.

Nessuna chiamata a modelli AI, nessuna indicizzazione privata esterna, nessun nuovo servizio a pagamento.

## Impollinazione, raccolta e vaso

Questi tre filtri sono requisiti approvati **per una realizzazione futura**, non disponibili oggi nella UI pubblica. **Non** compilare i relativi valori automaticamente in base al solo nome botanico.

- Impollinazione: distinguere autofertilità, tipo sessuale, impollinazione incrociata e allegagione; per i semenzali non assumere le proprietà della cultivar madre. Lo schema D1 ha un campo testuale `pollination`, ma non impone gli enum legacy.
- Raccolta: le tabelle D1 `taxon_harvest_months` e `cultivar_harvest_months` possono registrare mesi espliciti (1–12), senza garantire l'esistenza di un filtro pubblico.
- Idoneità al vaso: `Adatta`, `Con accorgimenti`, `Non consigliata` sono possibili etichette UX, **non** un campo `potSuitability` implementato. Considerare vaso, substrato, portainnesto, potatura e ambiente.

Riferimenti: [RHS su scelta alberi da frutto, autofertilità e gruppi di impollinazione](https://www.rhs.org.uk/fruit/fruit-trees/choosing-the-best); [RHS coltivazione fruttifere in vaso](https://www.rhs.org.uk/education-learning/school-gardening/resources/food-growing/growing-fruit-in-containers).

## Temperatura

Nel modello D1, `cold_min_c` è una **temperatura minima indicativa** in °C per pianta adulta, acclimatata e in piena terra durante un episodio breve. Un eventuale filtro futuro «Resiste almeno a -5 °C» dovrà includere solo schede con valore documentato minore o uguale a -5, non quelle con dato assente. Il valore 0 non equivale al dato mancante.

La temperatura non è una garanzia di sopravvivenza: cultivar, durata, vento, terreno, vaso, età e umidità cambiano la tolleranza. Separare in futuro rusticità della pianta, danni alla fioritura e ore di freddo necessarie alla fruttificazione: sono misure differenti. Non derivare automaticamente soglie dalla sola specie.

Nel modello corrente la fonte è `cold_source_url` (HTTPS) e l'annotazione `cold_notes` resta gestionale, non automaticamente pubblica. L'amministratore deve verificare la fonte prima di attribuire una soglia: **questa è una regola editoriale**, non un vincolo backend che rende `cold_source_url` obbligatorio quando si inserisce `cold_min_c`. Nessun popolamento automatico.

## Confine fra proposta e implementazione

Lo schema conserva alias e mesi di raccolta, ma la vista `public_catalog` e la ricerca pubblica non li usano come filtri. L'API attuale supporta solo testo/codice e categoria; vedi [contratto API](../architecture/cloudflare-api.md) e [schema D1](../architecture/cloudflare-data-model.md). Ogni filtro aggiuntivo richiede una decisione sulla semantica, i dati pubblicabili e le verifiche di privacy/accessibilità; non aggiungere campi o servizi a pagamento per il solo fatto che erano presenti nella vecchia proposta Firebase.

## Verifica manuale necessaria

Per i filtri **attuali**: viewport 320/360/390/768/1024+, ricerca e categoria, zero risultati, URL condiviso e indietro/avanti, errori API, tastiera, schede senza dati botanici, creazione e modifica admin senza perdita input. Per i filtri **futuri**: 0 °C, -5 °C, autofertilità ignota, raccolta su più mesi, vaso sconosciuto e combinazioni. Ogni evoluzione richiede test isolati, CI e verifica browser distinta; niente scritture di collaudo su D1 reale senza mandato.
