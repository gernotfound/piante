# Piantee — ricerca botanica e filtri

**Implementato:** ricerca testuale/codice `#`, categoria, impollinazione esplicitamente dichiarata (`autofertile|incrociata`) e filtro temperatura `cold_at_c` su API/UI, con URL e paginazione coerenti. **Da implementare:** mesi di raccolta e idoneità al vaso (requisiti già approvati). La priorità alle fruttifere rimane un obiettivo di UX da riallineare. Stato e lavori in [#37](https://github.com/gernotfound/piante/issues/37); contratto effettivo in [API](../architecture/cloudflare-api.md).

## Semantica botanica e dati assenti

- **Identità:** distinguere taxon, cultivar, ibrido e pianta nata da seme. Non inferire la cultivar del semenzale da quella del frutto madre, né popolamenti automatici sulla base del solo nome. Informazioni non documentate rimangono assenti; nessuna creazione di record commerciali dalle conversazioni.
- **Impollinazione:** `taxa.pollination` e `cultivars.pollination` sono testi liberi. Il filtro corrente riconosce soltanto le stringhe `Autofertile` e `Impollinazione incrociata` (confronto senza distinzione maiuscole/minuscole); una cultivar presente prevale sul taxon **anche quando il proprio dato è assente**. Altre diciture, descrizioni o valori mancanti non corrispondono. Impollinazione, tipo sessuale e allegagione non sono sinonimi; non riscrivere note botaniche non canoniche per far funzionare il filtro.
- **Mesi di raccolta:** `taxon_harvest_months` e `cultivar_harvest_months` prevedono mesi espliciti da 1 a 12, ma attualmente non hanno CRUD né vista/filtro pubblico. Definire semantica dei dati mancanti e delle cultivar prima di implementare la UI.
- **Idoneità al vaso:** campo strutturato ancora assente. Le possibili etichette «Adatta», «Con accorgimenti», «Non consigliata» non sono uno schema approvato. Considerare età, portainnesto, contenitore, substrato, potatura e clima; conservare uno stato sconosciuto distinto da «non adatta».
- **Resistenza al freddo:** `cold_min_c` è una soglia **indicativa** per pianta adulta acclimatata in piena terra durante episodi brevi, non una garanzia. Il filtro `cold_at_c=-5` seleziona valori dichiarati ≤ -5, escludendo `NULL` e distinguendo `0` dal dato mancante. Per una cultivar associata senza valore non eredita la soglia del taxon; l'API non impone obbligatoriamente una fonte per la soglia dichiarata. Durata, vento, umidità, età, vaso e cultivar modificano la tolleranza; danni ai fiori e fabbisogno in ore di freddo sono altri parametri. `cold_source_url` (HTTPS) e `cold_notes` esistono, ma la fonte è **regola editoriale**, non vincolo backend obbligatorio per `cold_min_c`.

## Ricerca e classificazione

La query `q` usa nomi scientifici/comuni, cultivar e codice, con wildcard `LIKE` escapate; `#` limita al codice. La categoria è un filtro esatto secondo `NOCASE` SQLite (ASCII); la ricerca non usa dati privati, sinonimi automatici o correzione dei refusi. Alias botanici predisposti nel D1 non sono oggi indicizzati nella ricerca pubblica.

**Classificazione proposta, non schema corrente:** «Piante da frutto» come gruppo prioritario (agrumi, tropicali/subtropicali, mediterranee, temperate, piccoli frutti); «Orto e tuberi»; «Altre piante». La forma di crescita (albero, arbusto, rampicante, erbacea, succulenta) è un asse indipendente: una succulenta può essere una fruttifera. Il D1 attuale dispone soltanto di `category` e `growth_habit`; queste etichette non vanno applicate automaticamente.

## Fonti e verifiche

Fonti di riferimento (consultate il 06/11/2026): [RHS — rusticità](https://www.rhs.org.uk/advice/rhs-hardiness-rating), [UC IPM — sito per avocado](https://ipm.ucanr.edu/home-and-landscape/avocado-site-selection/), [UCANR — avocado da seme](https://ucanr.edu/county/cooperative-extension-ventura-county/growing-avocado-seed), [RHS — scelta fruttifere e impollinazione](https://www.rhs.org.uk/fruit/fruit-trees/choosing-the-best), [RHS — fruttifere in vaso](https://www.rhs.org.uk/education-learning/school-gardening/resources/food-growing/growing-fruit-in-containers). Le fonti generali non provano caratteristiche di singoli esemplari; non riprodurre immagini o testi di terzi.

Verificare filtri combinati, valori ignoti/zero, URL e cronologia, risultati vuoti/errore, paginazione, bozze non applicate, visibilità dei soli dati pubblicabili e resa mobile/tastiera. Per mesi di raccolta e vaso servono schema/API/UI coerenti, regression test e autorizzazione distinta per eventuali migration; nessuna scrittura di collaudo sul D1 Production senza mandato.
