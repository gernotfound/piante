# Frontend Piantee — Mobile First

Il catalogo commerciale pubblico non è un e-commerce. Il gestionale è privato, riservato all'unico owner Kinde. Il frontend corrente è in `cloudflare/site/`, con API del Worker e database D1; Firebase è legacy, non un componente di questa applicazione.

## Design corrente e obiettivi

Palette: Forest `#173B2D`, Leaf `#4D7951`, Paper `#F7F8F3`, Sage `#E3EADC`, Gold `#C99C52`. Tipografia corrente system-ui e Georgia. Foto autentiche tramite URL HTTPS, con fallback testuale.

- Base da 320 CSS px, input da 16 px, controlli generalmente di almeno 44 px, nessuna dipendenza da hover.
- Catalogo: una colonna, due da 600 px, tre da 1000 px; filtri orizzontali da 760 px. Ricerca e categoria applicate esplicitamente, conservate nell'URL, con paginazione e recupero degli errori.
- Gestionale: Panoramica, Inventario, Aggiungi e logout nella navigazione inferiore mobile e laterale da 1000 px; Inventario contiene piante, specie/cultivar e lotti. I moduli di creazione sono separati e rimangono montati quando si cambia tipo. I filtri/ordinamento sono esplicitamente limitati alle pagine già caricate; i conteggi della panoramica leggono pagine dell'API in modo limitato e segnalano eventuale parzialità. Le cultivar sono consultabili dalla specie e modificabili nei campi restituiti dall'API (nome e caratteristiche del frutto).
- Schede private e catalogo pubblico sono distinti; il codice identificativo breve viene assegnato dal backend. Le note e posizioni private non sono proiettate nel catalogo.
- Le scritture usano i contratti D1 e il versionamento ove previsto; i campi non confermati rimangono vuoti. Nessun autosalvataggio.
- Da verificare su dispositivi fisici: zoom 200%, tastiera virtuale, rotazione, safe area, tecnologie assistive e compatibilità browser. Non promettere supporto su browser obsoleti.

## Verifiche

I workflow correnti verificano sintassi, unità/contratti, E2E Chromium isolato, runtime D1/Worker, packaging Cloudflare e CodeQL. I test browser non usano dati di produzione e non dimostrano il comportamento live di Kinde o D1. Prima di pubblicare seguire AGENTS.md e la Canonical Verification per lo SHA candidato. Per le attività residue consultare CF-04 (#37), CF-05 (#38), CF-03 (#36) e CF-09 (#42).
