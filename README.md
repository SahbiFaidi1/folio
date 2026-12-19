# Folio

A workspace of pages and databases for a team, with AI built in. One codebase runs as a website for the whole team and as a Mac app.

## Features

**Pages**
- Block editor: headings, lists, to-dos, quotes, callouts, code, dividers, toggles, sub-pages
- `/` menu and Markdown-style shortcuts (`#`, `-`, `[]`, `>`, `---`)
- Icons, covers, full width, duplicate, move, trash and restore, version history
- Search across titles, text and database rows (`Cmd/Ctrl+K`)

**Databases**
- Six views: table, board, list, gallery, calendar, timeline
- Twelve property types, sort, filter, row search
- Every row is also a page

**Team**
- Accounts with invite codes and three roles: owner, member, viewer
- Teamspaces visible to everyone, plus a Private section per person
- Comments with replies and resolve
- Live updates: other people's changes appear without a reload

**AI**
- Ask questions about a page or the whole workspace
- Have a page rewritten and review the change before applying it
- Powered by Claude, with the key kept on the server or in the Mac keychain

## Quick start

Needs Node 22.13 or newer.

```bash
npm install
```

```bash
npm start
```

Open http://127.0.0.1:4010. The first account you create owns the workspace. Everyone else joins with a single-use invite code created under Settings (click your name in the sidebar).

## Ways to run it

| Where | How | For |
|---|---|---|
| Online | `npm start` on a server, behind HTTPS | The whole team |
| Mac app | `npm run package:mac` builds `Folio.app` | One person, offline, data on the Mac |
| Mac app, online | Start the app with `FOLIO_SERVER=https://…` | The team workspace in its own window |

The Mac app is not signed or notarized: on another Mac, right-click it and choose Open the first time. It needs no sign-in, and its built-in server answers only the app's own window.

## Configuration

All settings are environment variables. The common ones:

| Variable | Purpose | Default |
|---|---|---|
| `PORT`, `HOST` | Where the server listens | `4010`, `127.0.0.1` |
| `FOLIO_NAME` | Workspace name in the sidebar | `Folio` |
| `FOLIO_DATA` | Folder for the database file | `./data` |
| `FOLIO_SECURE`, `FOLIO_TRUST_PROXY` | Set both to `1` behind HTTPS | off |
| `ANTHROPIC_API_KEY` | Turns the AI feature on | unset (AI off) |

The full list is in [.env.example](.env.example).

## Turning on AI

Two options, neither of which sends a credential to the browser:

1. **API key.** Set `ANTHROPIC_API_KEY` on the server, or paste a key in the Mac app, where it is stored in the system keychain.
2. **Claude Code sign-in.** The Mac app can use the Claude Code sign-in already on that Mac, with no key.

Details and the threat model are in [docs/AI.md](docs/AI.md).

## Privacy model

- Everything in a teamspace is visible to every member.
- A person's Private section is visible to that person only. The server enforces this; the owner cannot read it either.
- Viewers can read and comment, not edit.
- Nothing is served without sign-in.

The rules live in one function, `access` in [server/store.js](server/store.js), and are covered by the tests.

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
server/   accounts, storage, live updates, AI proxy   Node standard library + the Claude SDK
web/      the editor and its pages                    plain JavaScript, no build step
desktop/  the Mac app                                 Electron
test/     tests of the access rules and the server
docs/     spec, roadmap, function map, AI and data notes
```

## Status

Working today: everything listed under Features. Not built yet: formulas and rollups, per-page sharing and public links, drag-and-drop of blocks, file upload, and merging of simultaneous edits to the same block (the last save wins).

- [docs/FUNCTION-MAP.md](docs/FUNCTION-MAP.md): every function, where it lives, and its test status
- [docs/ROADMAP.md](docs/ROADMAP.md): what comes next
- [docs/REVERSE-ENGINEERING.md](docs/REVERSE-ENGINEERING.md): how the behaviour was specified. Folio is a clean-room project: written from scratch from observed behaviour, with no code or assets from any other product.
