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

Computed properties keep their definition in the schema: a formula is `{type: "formula", expression}`, a rollup is `{type: "rollup", relation, target, fn}` (the relation property on this table, the property on the related rows, and one of the 22 calculations), and a relation is `{type: "relation", target, twoWay}` (the related database, and the name of the matching property there when it is two-way). A formula or rollup without a definition shows the value stored in each row, which is how imported ones start.
- `img/pk/index.json` + `img/pk/<n>.json`: optional packed images.

Changes people make are stored as documents that override the seed by id, so the seed itself is never rewritten.

**Moving between shared and Private.** Moving a page moves everything inside it: sub-pages, databases, their rows and the comments on all of them. What leaves the shared space leaves a marker with no content (`{moved: true}`) behind. For imported items that marker matters: the server stops sending them in `data/pages.json` and `data/dbs.json`, other people's editors stop showing them, and exports leave them out. Moving an item back to the shared space replaces the marker.

**Two people editing one page.** A page save names the version it started from (`expect`, the stored `updatedAt`). If someone saved a newer version meanwhile, the server answers 409 with it, and the editor merges line by line (`web/merge.js`): edits to different lines are combined, additions in the same place are both kept, and where both changed the same lines the saver's version is kept and the other goes into Page history.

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
- **A zip of Markdown and CSV files**, such as Notion's "Markdown & CSV" export. Folders become the page tree; the 32-character ids in file names are removed; `X.md` with a folder `X/` becomes a page with sub-pages; each CSV becomes a database whose column types are guessed (number, date, checkbox, URL, email, select, multi-select, text) and whose rows take their text from the matching Markdown files; relative images and attachments are uploaded; links between files become page links. When both `X.csv` and `X_all.csv` exist, the complete `_all` one is used. Also handled, as found in a real export: file names stored as UTF-8 without the zip flag that says so, sub-page folders named without the id their `.md` file has, callouts (`<aside>`) turned into Folio callouts, "Files & media" columns (their files are uploaded and linked; Notion writes those paths relative to the folder above the table), parentheses in folder names, names Notion cut short, row pages filed under a linked view instead of the source table, databases inside a row's page, and relation columns, which become relations to the imported rows (two-way when both sides were exported and their links match; text when the related pages are not in the export).

Not in Notion's Markdown export, so not imported: page icons and covers, comments, which view settings (filters, sorts) a database had, and formula and rollup definitions (their values come through; **Turn into formula** in the column menu makes one live). A page in a database folder that matches no row (a template page, for instance) becomes a row of its own, so nothing is dropped.

Everything lands under one new page, "Imported … (date)". Choose **shared** or **private**. Into shared, anything that was private in the archive stays private, under a second page in your Private section. Comments are exported but not imported. Formulas, rollups and relations from other tools arrive as their plain values.

Limits: 1 GB per archive (`FOLIO_MAX_IMPORT_MB`; the server holds the upload in memory while it imports), five times that unpacked, 20,000 files, and the upload limit per file (`FOLIO_MAX_UPLOAD_MB`). Zips with unsafe names (`..`, absolute paths), encryption, ZIP64, or contents that do not match their recorded size and checksum are refused before anything is written. A file that is too large or does not fit in storage is skipped and named in the result; the rest is imported.

Tested against a real Notion workspace export (2,478 files, 573 MB): 2,004 pages, 73 databases, 1,825 rows and every attachment came through in about 4 seconds, with no broken links between pages; two files over the upload limit were skipped and named.

API: `GET /api/export` returns the zip. `POST /api/import?into=shared|private` with the zip as the body (and the `X-Folio: 1` header) returns `{source, root, counts, skipped}`.

## Why workspace content is not in the repository

A team's wiki holds names, contacts, deal notes and the occasional credential. Source control is the wrong place for it: it is copied to every clone and is hard to remove from history. Keep it in `seed/` and in backups you control.
