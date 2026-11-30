# Frontend Piantee — Mobile First

Il catalogo commerciale pubblico non è un e-commerce. Il gestionale è privato, riservato all'unico owner Kinde. Il frontend corrente è in `cloudflare/site/`, con API del Worker e database D1; Firebase è legacy, non un componente di questa applicazione.

## Design corrente e obiettivi

Palette: Forest `#173B2D`, Leaf `#4D7951`, Paper `#F7F8F3`, Sage `#E3EADC`, Gold `#C99C52`. Tipografia corrente system-ui e Georgia. Foto autentiche tramite URL HTTPS, con fallback testuale.

- Base da 320 CSS px, input da 16 px, controlli generalmente di almeno 44 px, nessuna dipendenza da hover.
- Catalogo: una colonna, due da 600 px, tre da 1000 px; filtri orizzontali da 760 px. Ricerca e categoria applicate esplicitamente, conservate nell'URL, con paginazione e recupero degli errori.
- Gestionale: sezioni Piante, Specie e cultivar, Lotti; moduli di creazione, dettagli, modifica, diario e pubblicazione. Griglia moduli da 800 px. La navigazione inferiore mobile e sidebar desktop sono obiettivi di prodotto, non funzionalità già implementate.
- Schede private e catalogo pubblico sono distinti; il codice identificativo breve viene assegnato dal backend. Le note e posizioni private non sono proiettate nel catalogo.
- Le scritture usano i contratti D1 e il versionamento ove previsto; i campi non confermati rimangono vuoti. Nessun autosalvataggio.
- Da verificare su dispositivi fisici: zoom 200%, tastiera virtuale, rotazione, safe area, tecnologie assistive e compatibilità browser. Non promettere supporto su browser obsoleti.

## Verifiche

I workflow correnti verificano sintassi, unità/contratti, E2E Chromium isolato, runtime D1/Worker, packaging Cloudflare e CodeQL. I test browser non usano dati di produzione e non dimostrano il comportamento live di Kinde o D1. Prima di pubblicare seguire AGENTS.md e la Canonical Verification per lo SHA candidato. Per le attività residue consultare CF-04 (#37), CF-05 (#38), CF-03 (#36) e CF-09 (#42).
