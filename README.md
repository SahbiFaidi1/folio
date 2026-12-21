# Folio

A workspace of pages and databases for a team, with AI built in. One codebase runs as a website for the whole team and as a Mac app.

## Features

**Pages**
- Block editor: headings, lists, to-dos, quotes, callouts, code, dividers, toggles, sub-pages; drag blocks, select several at once, undo and redo across blocks
- `/` menu and Markdown-style shortcuts (`#`, `-`, `[]`, `>`, `---`)
- Icons, covers, full width, duplicate, move, trash and restore, version history
- Upload images, files and photo covers; files on private pages stay private
- Embeds: a link from YouTube, Figma, Google Docs, Loom, Miro and nine other services is shown in place
- Search across titles, text and database rows (`Cmd/Ctrl+K`)

**Databases**
- Six views: table, board, list, gallery, calendar, timeline
- Fourteen property types, sort, saved filters with several rules, grouped tables, row search, and the columns each view shows
- Formulas that recalculate live, rollups (sum, average, count, date range and 18 more) and two-way relations ([formula reference](docs/FORMULAS.md))
- Every row is also a page

**Ready-made libraries** ([what is included and how to add your own](docs/LIBRARY.md))
- 13 fonts per page, 36 covers, 320 searchable icons
- 14 page templates: meeting notes, project brief, weekly plan, product spec and more, plus any page saved as a team template
- Upload your own font files for the whole team
- 12 ready-made databases with their views: tasks, projects, content calendar, contacts, roadmap and more

**Team** ([how working together works](docs/COLLABORATION.md))
- Many people can edit the same page at the same time: edits are merged word by word, and nobody's typing is lost
- Other people's changes appear live in the page you are editing, and your cursor stays where it is
- Several workspaces on one server, each shared by invite link, with its own people and roles: owner, member, viewer
- Share a page with the whole workspace or selected members, or keep it private; sub-pages, databases and rows inherit access
- Comments with replies and resolve, and an inbox for mentions and replies

**Integrations** ([setup and safety notes](docs/INTEGRATIONS.md))
- Calendar both ways: subscribe to a database from Google, Apple or Outlook calendars, and bring any calendar's events in as rows
- Slack notifications and signed webhooks for Zapier, Make, n8n
- GitHub issues and pull requests as a database
- API tokens for scripts

**Export and import** ([details](docs/DATA.md#export-and-import))
- One-click export of everything you can read: Markdown pages, CSV tables, uploaded files, plus a lossless copy for moving to another Folio
- Import a Folio export or a Markdown and CSV zip (Notion's "Markdown & CSV" export works); private pages stay private

**AI**
- Ask questions about a page or the whole workspace
- Have a page rewritten and review the change before applying it
- Works with any model provider: Claude, any OpenAI-compatible service, a local model, or your own engine

## Quick start

Needs Node 22.13 or newer.

```bash
npm install
```

```bash
npm start
```

Open http://127.0.0.1:4010. The first account you create owns the workspace. Everyone else joins with a single-use invite link created under Settings. Start more workspaces from the workspace menu at the top left.

## Ways to run it

| Where | How | For |
|---|---|---|
| On a Mac in the office | `node scripts/mac-host.mjs install` ([guide](docs/HOST-ON-A-MAC.md)): private encrypted network, encrypted nightly backups, nothing open to the internet | The whole team |
| Online | `docker compose up -d --build` in `deploy/` ([guide](docs/DEPLOY.md)): HTTPS and nightly backups included | The whole team |
| Mac app | `npm run package:mac` builds `Folio.app` | One person, offline, data on the Mac |
| Mac app, online | Start the app with `FOLIO_SERVER=https://…` | The team workspace in its own window |

The Mac app is not signed or notarized: on another Mac, right-click it and choose Open the first time. It needs no sign-in, and its built-in server answers only the app's own window.

## Configuration

All settings are environment variables. The common ones:

| Variable | Purpose | Default |
|---|---|---|
| `PORT`, `HOST` | Where the server listens | `4010`, `127.0.0.1` |
| `FOLIO_URL` | Public address, used in links sent to other services | unset |
| `FOLIO_MAX_UPLOAD_MB` | Largest upload | `25` |
| `FOLIO_MAX_IMPORT_MB` | Largest zip accepted by import | `1024` |
| `FOLIO_NAME` | Workspace name in the sidebar | `Folio` |
| `FOLIO_DATA` | Folder for the database file | `./data` |
| `FOLIO_SECURE`, `FOLIO_TRUST_PROXY` | Set both to `1` behind HTTPS | off |
| `ANTHROPIC_API_KEY`, or `FOLIO_AI_BASE_URL` + `FOLIO_MODEL` | Turns the AI feature on | unset (AI off) |

The full list is in [.env.example](.env.example).

## Turning on AI

The AI engine is provider-neutral. Whichever you choose, the credential stays on the server and never reaches the browser.

| Provider | Set |
|---|---|
| Claude | `ANTHROPIC_API_KEY` (or paste a key in the Mac app, stored in the keychain) |
| OpenAI, OpenRouter, Groq, Mistral, Gemini and other OpenAI-compatible services | `FOLIO_AI_BASE_URL`, `FOLIO_AI_KEY`, `FOLIO_MODEL` |
| A local model (Ollama, LM Studio) | `FOLIO_AI_BASE_URL`, `FOLIO_MODEL` |
| Claude Code sign-in on the Mac | nothing, in the Mac app |
| Your own engine | `FOLIO_AI_PROVIDER=./my-engine.mjs` |

```bash
FOLIO_AI_BASE_URL=http://127.0.0.1:11434/v1 FOLIO_MODEL=llama3.1 npm start
```

A new engine is one file with one function. The contract, a template and the threat model are in [docs/AI.md](docs/AI.md).

## Privacy model

- Teamspace pages start visible to every member. In **Share**, a page’s author can choose people or remove them. A child can narrow its parent’s audience, never expand it.
- A person's Private section is visible to that person only. The server enforces this; the owner cannot read it either.
- Viewers can read and comment, not edit.
- Nothing is served without sign-in.
- An export holds only what its reader can open. Selected and private content stays private to the importer when the archive is restored.

Collection roles live in [server/store.js](server/store.js) and inherited page permissions in [server/sharing.js](server/sharing.js). Both are covered by the tests. Sign-in, limits, backups and what keeps the server running are described in [docs/SECURITY.md](docs/SECURITY.md).

## Your own content

The repository ships a small sample workspace. To start from your own content, put it in `seed/`, which git ignores. The format is described in [docs/DATA.md](docs/DATA.md).

## Development

```bash
npm test
```

```bash
npm run desktop
```

```
server/   accounts, storage, live updates, AI engine  Node standard library; server/ai/providers/ holds one file per AI provider
web/      the editor and its pages                    plain JavaScript, no build step
desktop/  the Mac app                                 Electron
test/     tests of the access rules and the server
docs/     spec, roadmap, function map, AI and data notes
```

## Status

Working today: everything listed under Features. Not built yet: public links, dragging pages in the sidebar, and two-factor sign-in.

- [docs/FUNCTION-MAP.md](docs/FUNCTION-MAP.md): every function, where it lives, and its test status
- [docs/COLLABORATION.md](docs/COLLABORATION.md): editing at the same time, and several workspaces
- [docs/SECURITY.md](docs/SECURITY.md): who can do what, sign-in, limits, and how the data is kept safe
- [docs/ROADMAP.md](docs/ROADMAP.md): what comes next
- [docs/REVERSE-ENGINEERING.md](docs/REVERSE-ENGINEERING.md): how the behaviour was specified. Folio is a clean-room project: written from scratch from observed behaviour, with no code or assets from any other product.
