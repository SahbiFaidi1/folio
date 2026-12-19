# Folio

A team workspace of pages and databases, with Claude built in. It runs three ways from one codebase:

| Where | How | Who it is for |
|---|---|---|
| **Online** | `npm start` on a server, behind HTTPS | The whole team, with accounts, invites and live updates |
| **Mac app** | `npm run package:mac` builds `Folio.app` | One person, offline, data stored on the Mac |
| **Mac app → online** | Start the app with `FOLIO_SERVER=https://…` | The team workspace in its own window |

Folio is a clean-room project. It was built by studying how workspace tools of this kind behave from the outside and writing every line from scratch. See [docs/REVERSE-ENGINEERING.md](docs/REVERSE-ENGINEERING.md) for the method and its limits, and [docs/ROADMAP.md](docs/ROADMAP.md) for what exists today and what does not.

## Run it

Needs Node 22.13 or newer.

```bash
npm install
```

```bash
npm start
```

Open http://127.0.0.1:4010. The first account you create owns the workspace. Everyone else joins with a single-use invite code that the owner creates under Settings (click your name in the sidebar).

Settings are environment variables; [.env.example](.env.example) lists them all.

```bash
npm test
```

## The Mac app

```bash
npm run desktop
```

```bash
npm run package:mac
```

The second command writes `dist/Folio-darwin-<arch>/Folio.app`. The app is not signed or notarized, so on another Mac right-click it and choose Open the first time.

In the app there is no sign-in: it is your workspace on your Mac. The embedded server listens on this machine only and answers only the app's own window.

## The AI feature

Ask a question about the workspace, or have the open page rewritten and review the change before applying it. Two ways to power it, both keeping credentials out of the browser:

1. **A Claude API key held by the server** (online) or **by the Mac keychain** (app). Default model `claude-opus-5-5`.
2. **The Claude Code sign-in already on your Mac** (app only by default). No key at all.

Details and the threat model: [docs/AI.md](docs/AI.md).

## What can people see?

- Everything in a teamspace is visible to every member.
- Each person's **Private** section is visible to that person alone. The server enforces this; even the workspace owner cannot read it through the app.
- Viewers can read and comment, not edit.

These rules live in one function (`access` in [server/store.js](server/store.js)) and are covered by [test/server.test.mjs](test/server.test.mjs).

## Your own content

The repository ships a tiny sample workspace. To start from your own content, put it in `seed/` (ignored by git, never committed). See [docs/DATA.md](docs/DATA.md).

## Layout

```
server/   accounts, storage, live updates, AI proxy   (Node standard library + the Claude SDK)
web/      the editor and its pages                    (plain JavaScript, no build step)
desktop/  the Mac app wrapper                         (Electron)
test/     end-to-end tests of the rules above
docs/     spec, roadmap, AI and data notes
```
