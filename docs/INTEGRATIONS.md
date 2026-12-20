# Integrations and uploads

The owner manages connections under **Settings → Integrations**. Every connection works on the shared part of the workspace only: private pages, private rows and private files are never read, sent or changed. Each secret (address, token) is shown once, when the connection is created, and stops working the moment you disconnect.

| Connection | Direction | What it does |
|---|---|---|
| **Calendar out** | Folio → calendar | A database's dated rows as a calendar you subscribe to in Google Calendar, Apple Calendar or Outlook ("Add calendar → From URL") |
| **Calendar in** | calendar → Folio | Events from any calendar's `.ics` address become rows of a database, refreshed every 15 minutes |
| **Slack** | Folio → Slack | A short line in a channel when a shared page, row or comment changes |
| **Webhook** | Folio → anything | A signed JSON message on the same changes, for Zapier, Make, n8n or your own code |
| **GitHub** | GitHub → Folio | A repository's issues and pull requests as rows of a "GitHub" database, kept up to date |
| **API token** | both | A script or tool reads shared pages and databases and adds rows and pages |

**Each workspace has its own connections.** The owner of a workspace sets them up in that workspace's Settings. A calendar link, GitHub address or API token reaches only the workspace it was made in, and a Slack channel or webhook hears only that workspace's changes. Links in notifications open the page in the right workspace (set `FOLIO_URL` for links to appear).

## What "two-way" means here

Calendars use the standard `.ics` format, so they work with every calendar app and need no account connection. The limits are those of the format:

- Calendar apps fetch a subscribed calendar on their own schedule (Google often takes hours).
- A repeating event arrives as its first date only.
- Rows that came from a calendar can be edited here, but the edit is not written back into that calendar. To see Folio's dates in your calendar, add a **Calendar out** connection for the same database.

Writing straight into Google Calendar, or posting to Slack as a named app with buttons, needs an app registered with that service and a sign-in flow per workspace. That is on the [roadmap](ROADMAP.md).

## Your own calendars on Home

Separate from the connections above, everyone can show their own calendars under **Upcoming events** on Home (the calendar icon in the sidebar, or **Calendars** on Home). These are personal: nobody else, the owner included, can see which calendars you connected or read their events, and the events are never written into the workspace.

| Kind | Where it is kept | How it is read |
|---|---|---|
| **Calendar address (.ics link)** | on the server, for you alone | the server reads it for you (cached 5 minutes), with the same network checks as below |
| **Calendar file (.ics)** | in your browser | in your browser |
| **A database in this workspace** | in your browser | its rows with a date |

An `.ics` address works for nearly every calendar: Google Calendar (Settings → your calendar → *Secret address in iCal format*), Outlook (*Publish a calendar*), Apple iCloud (*Public calendar*), Fastmail, Proton, Nextcloud and any CalDAV server. Repeating events, skipped dates, moved occurrences and time zones (including Outlook's Windows names) are read by `web/calendars.js`, the same code in the browser and on the server.

### Adding a kind of calendar

Everything is written to make this one function:

- **Read on the server** (needs a password or a sign-in): add an entry to `KINDS` in `server/integrations/mycalendars.js` with `check(input)` and `events(settings, {from, to})`. Return events as `{id, title, start, end, allDay, where, url}` (epoch milliseconds, https links only). If the service answers in JSON, `Cal.fromAny(answer)` already understands the usual field names (Google, Microsoft Graph, Calendly and most others).
- **Read in the browser**: add an entry to `CAL_TYPES` in `web/app.js` with `name`, `ok()`, `add(anchor)` and `events(calendar, {from, to})`.

## Slack

Create an "incoming webhook" in Slack for the channel, paste its address, pick what to report. Typing saves a page many times; one line is sent per item once it has been quiet for 20 seconds. Only titles and comment text are sent, never page content.

## Webhook

```json
{"event": "page.updated", "type": "page", "id": "…", "title": "Plan", "by": "Ana", "at": "2026-12-19T10:00:00.000Z"}
```

Events: `page.updated`, `page.deleted`, `row.updated`, `row.deleted`, `comment.added`, `comment.resolved`, `comment.deleted`. Check the `X-Folio-Signature` header: it is `sha256=` followed by the HMAC-SHA256 of the request body with your secret. Set `FOLIO_URL` to your public address to get a `url` field that opens the item.

## GitHub

Settings → Integrations → GitHub gives you a payload URL and a secret. In the repository: Settings → Webhooks → Add webhook, content type `application/json`, events "Issues" and "Pull requests". A call without a valid signature is refused. The server must be reachable from the internet, so this does not work with the Mac app alone.

## API

```bash
curl -H "Authorization: Bearer $FOLIO_TOKEN" https://your-folio.example/api/v1/databases
```

| Method and path | Does |
|---|---|
| `GET /api/v1/databases` | List databases |
| `GET /api/v1/databases/:id` | Properties and views |
| `GET /api/v1/databases/:id/rows` | Rows |
| `POST /api/v1/databases/:id/rows` | Add a row: `{"title": "…", "props": {"Status": "Open"}}` |
| `PATCH /api/v1/rows/:id` | Change a row's title or properties |
| `DELETE /api/v1/rows/:id` | Move a row to Trash |
| `GET /api/v1/pages`, `GET /api/v1/pages/:id` | List pages, read one |
| `POST /api/v1/pages` | Add a page: `{"title": "…", "content": "…", "parent": "…"}` |

A read-only token can only use `GET`. Limit: 120 requests a minute per token. Unknown property names are refused.

## Uploads

Type `/image` or `/file` in a page, or choose **Upload a photo** when changing a cover. Fonts are uploaded from the Font menu and become available to the whole team.

- 25 MB per file by default (`FOLIO_MAX_UPLOAD_MB`), 5 GB per workspace (`FOLIO_MAX_STORAGE_MB`). Files live in `<data folder>/files`; back that folder up together with the database.
- A file added to a private page can be opened by the person who uploaded it and by nobody else, including the owner.
- Only signed-in people can open any file. Viewers cannot upload.
- The type is read from the file's own first bytes, not from its name. Pictures and fonts are shown in place; everything else, including SVG and HTML, is always a download and can never run scripts.

## Safety notes

| Risk | What is done |
|---|---|
| A calendar or webhook address pointed at the server's own network | https only; private, loopback and link-local addresses are refused, checked on the address actually connected to and again on every redirect; size and time limits |
| A leaked calendar address or token | Random, 190 bits or more; stored only as a hash where possible; revoked by disconnecting |
| Forged GitHub calls | HMAC-SHA256 signature checked in constant time before anything is read |
| Private content leaving through a connection | Integrations are built on a layer that only knows the shared collections |
| Members connecting services | Only the owner can add or remove connections |

Not checked against the real services: everything here is tested against stand-in servers in `test/integrations.test.mjs`. Real Slack, GitHub, Google Calendar, Zapier have not been called from this repository.

## Settings

| Variable | Purpose | Default |
|---|---|---|
| `FOLIO_URL` | Public address, used in links sent to other services | unset |
| `FOLIO_TZ` | Time zone for calendar events given in UTC | the server's |
| `FOLIO_CALENDAR_SYNC_MIN` | Minutes between calendar refreshes | 15 |
| `FOLIO_MAX_UPLOAD_MB`, `FOLIO_MAX_STORAGE_MB` | Upload limits | 25, 5000 |
| `FOLIO_ALLOW_PRIVATE_URLS=1` | Allow connections to addresses on your own network (for example a self-hosted n8n). Off by default for the reason in the table above. | off |
