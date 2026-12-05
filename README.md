# Glosspak Hub (public edition)

Internal analytics system that reads 1C over OData (read only): sales, customers, products, supply, finance, an AI
assistant and a Telegram bot. Built with TanStack Start, SQLite (Drizzle) and TypeScript.

## What is not here

This is a cleaned copy of a private project:

- the web interface (it is built on commercially licensed UI blocks) is replaced by a placeholder page;
- tests, internal documents, comments, agent prompts, evaluations and deployment scripts are removed;
- company-specific settings (names, partners, accounts, supplier catalog) are emptied.

Code comments are removed. Business parameters in `config/` (thresholds, lead times, safety stock, AI budget) are working values: review them before use.

## Layout

| Folder | Contents |
| --- | --- |
| `server/` | platform, modules and 1C connectors |
| `src/api/`, `src/routes/api/` | HTTP handlers and routes |
| `src/fns/`, `src/lib/` | server functions and pure helpers |
| `bin/` | `hub` command line |
| `config/`, `messages/`, `drizzle/` | settings, dictionaries, migrations |

## Run

```bash
npm install
cp .env.example .env            # set WEB_SECRET_KEY; for the demo set DATABASE_PATH=data/demo.db
npm run hub -- demo             # demo database without 1C
npm run hub -- user add <login> --password-stdin
npm run dev                     # http://localhost:3200
```

Checks: `npm run typecheck`, `npm run build`.

No licence is granted yet: all rights reserved.
