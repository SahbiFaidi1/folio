# Your content and where it lives

| What | Where | In git? |
|---|---|---|
| Starting content (optional import) | `seed/data/pages.json`, `seed/data/dbs.json`, `seed/data/users.json`, `seed/img/` | **No** (ignored) |
| Everything people create or change | `data/folio.db` (online) or the app's data folder (Mac) | **No** (ignored) |
| Sample workspace | `sample-seed/` | Yes: generic demo content |

The server uses `seed/` when it exists, otherwise `sample-seed/`. Point elsewhere with `FOLIO_SEED`.

For the Mac app, copy the same `data/` and `img/` folders into `~/Library/Application Support/Folio/seed/`.

## Seed format

- `pages.json`: `[{id, title, icon, cover, parent, parentType: "page"|"database"|null, content}]`, content in extended Markdown.
- `dbs.json`: `[{id, title, icon, parent, inline, sources: [{name, url, schema, views, total, rows: [{id, title, icon, props}]}]}]`.
- `users.json`: `{id: name}` for people mentioned in imported content.
- `img/pk/index.json` + `img/pk/<n>.json`: optional packed images.

Changes people make are stored as documents that override the seed by id, so the seed itself is never rewritten.

## Backups

Online: `node scripts/backup.mjs` writes a dated, checked copy of the database and the uploaded files while the server runs; `node scripts/restore.mjs <folder>` puts one back (stop the server first). The container setup does this nightly: see [DEPLOY.md](DEPLOY.md).

## Why workspace content is not in the repository

A team's wiki holds names, contacts, deal notes and the occasional credential. Source control is the wrong place for it: it is copied to every clone and is hard to remove from history. Keep it in `seed/` and in backups you control.
