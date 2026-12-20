# Roadmap

The target is the full paid-tier feature set of a modern workspace tool. This file is the honest state of that: what works today, and the ordered steps to the rest.

## Done

1. **Spec** from black-box evidence ([REVERSE-ENGINEERING.md](REVERSE-ENGINEERING.md)).
2. **Editor**: block editing, slash menu, formatting, comments, history, trash, six database views.
3. **Server**: accounts (scrypt), sessions, single-use invites, three roles, storage (SQLite), live updates.
4. **Privacy**: shared vs private storage enforced on the server, with tests.
5. **AI**: workspace Q&A with tools, page rewrite with review; key never reaches the browser.
6. **Mac app**: same code, local database, keychain-held key.

## Next, in order

Each step is sized to be one pull request with its own tests.

| # | Step | Why this order |
|---|---|---|
| 1 | **Off-server backups and monitoring** (the container, HTTPS and nightly local backups are done: [DEPLOY.md](DEPLOY.md)) | A lost server must not mean a lost workspace |
| 2 | **PDF and print export**, import of Notion's HTML export (export to Markdown/CSV/Folio format and import of Folio and Markdown/CSV zips are done: [DATA.md](DATA.md#export-and-import)) | Lets a team move in and, just as important, out |
| 3 | **Deeper integrations**: write-back to Google Calendar, a Slack app with buttons, repeating calendar events (uploads and first integrations are done) | Needs an app registered with each service |
| 4 | **Per-page permissions and guests** (share a page with named people; link sharing) | Extends the one access function; needs careful tests |
| 5 | **Real-time co-editing** (per-block operations, presence, cursors) | Edits to one page are merged on save today; live cursors and typing in the same line at once still need this |
| 6 | **Computed properties, next steps**: formulas that look up rows without a relation, rollups over rollups across many rows on the server (formulas, rollups and two-way relations are done: [FORMULAS.md](FORMULAS.md)) | Large databases |
| 7 | **More views**: chart, form (public intake), feed; drag to reorder everywhere | Builds on 6 |
| 8 | **Notifications and inbox** (mentions, comment replies, email digests) | Needs an outbound mail setting |
| 9 | **Server-side search** with ranking; AI retrieval over it | Scales past what a browser can hold |
| 10 | **AI everywhere**: inline "continue writing", database autofill, meeting notes, per-space usage limits | Builds on 9 |
| 11 | **Automations and buttons**, **your own saved templates** (built-in ones exist), **synced blocks** | |
| 12 | **Admin**: SSO (SAML/OIDC), SCIM, audit log, time-based version history, workspace analytics | The enterprise tier |
| 13 | **Offline sync** between the Mac app and the online workspace | Needs 5's operation log |
| 14 | **Public API and webhooks**; **published pages** as a public site | |
| 15 | **Windows/Linux apps**, signed and notarized Mac build with auto-update; **mobile** | |

## Known limits today

- Two people changing the same line of a page at once: the later save keeps its line and the other version goes into Page history (changes to different lines are merged).
- The Mac app and the online workspace are separate stores.
- Formulas are worked out in the browser, so a database of many thousands of rows with heavy formulas is slower than it should be.
- Uploads are stored on the server's disk; there is no object-storage option yet.
- The Mac app is unsigned.
- The AI path that uses the local Claude sign-in has been exercised up to the sign-in check only; no provider has been run against a live service in this repository's tests (that needs a key); the OpenAI-compatible path is tested against a stand-in server.
