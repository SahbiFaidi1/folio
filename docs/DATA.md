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

## Export and import

**Settings → Export and import.** Anyone signed in can export; members and the owner can import.

The export is one zip:

| Part | What it is |
|---|---|
| `readable/` | Every page as Markdown, every database as CSV (one file per source), in the page hierarchy. Links between pages and images point at the other files in the zip. Cells that start with `=`, `+`, `-` or `@` get a leading `'` so a spreadsheet never runs them as formulas. |
| `data/` | Folio's own format: `pages.json` and `dbs.json` (same shape as the seed, so the folder also works as `seed/data/`), `comments.json`, `library.json` (saved templates and fonts). Each item has `private: true` or `false`. |
| `files/` | Uploaded files referenced by the content, named `<id>-<original name>`. |
| `folio-export.json` | Format, version, date, counts, and the list of files. |

What is in it: the shared workspace (sample or seed content plus every change), the exporter's own Private section, and for the owner the owner-only collections. **Never another person's private pages or private files.** Deleted pages, version history and anything moved out of a place are left out.

Import accepts:

- **A Folio export.** Lossless: pages, databases with their schemas and views, rows and their pages, covers, icons and files. Every item gets a new id and links are rewritten to match, so importing twice gives two copies rather than overwriting anything.
- **A zip of Markdown and CSV files**, such as Notion's "Markdown & CSV" export. Folders become the page tree; the 32-character ids in file names are removed; `X.md` with a folder `X/` becomes a page with sub-pages; each CSV becomes a database whose column types are guessed (number, date, checkbox, URL, email, select, multi-select, text) and whose rows take their text from the matching Markdown files; relative images and attachments are uploaded; links between files become page links. When both `X.csv` and `X_all.csv` exist, the complete `_all` one is used.

Everything lands under one new page, "Imported … (date)". Choose **shared** or **private**. Into shared, anything that was private in the archive stays private, under a second page in your Private section. Comments are exported but not imported. Formulas, rollups and relations from other tools arrive as their plain values.

Limits: 200 MB per archive (`FOLIO_MAX_IMPORT_MB`), five times that unpacked, 20,000 files, the usual upload limit per file. Zips with unsafe names (`..`, absolute paths), encryption, ZIP64 or a size that does not match their contents are refused before anything is written. A file that cannot be uploaded (too large, storage full) is skipped and named in the result.

API: `GET /api/export` returns the zip. `POST /api/import?into=shared|private` with the zip as the body (and the `X-Folio: 1` header) returns `{source, root, counts, skipped}`.

## Why workspace content is not in the repository

A team's wiki holds names, contacts, deal notes and the occasional credential. Source control is the wrong place for it: it is copied to every clone and is hard to remove from history. Keep it in `seed/` and in backups you control.
