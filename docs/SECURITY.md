# Security and reliability

How Folio protects a workspace, and what keeps it running. Each rule below is enforced by the server and covered by a test; the file that holds it is named, so a change to it is easy to review.

## Who can do what

| | Shared teamspaces | Your Private section | Someone else's Private section | People, invites, integrations |
|---|---|---|---|---|
| Owner | read, edit | read, edit | nothing | manage |
| Member | read, edit | read, edit | nothing | nothing |
| Viewer | read, comment | read, edit | nothing | nothing |

- These roles are **per workspace**. Someone who is not a member of a workspace gets nothing from it: no pages, people, exports, files or live updates. A request names its workspace; the role used is the person's role there ([server/workspaces.js](../server/workspaces.js)).
- The table gives the maximum rights for each role. [Collection access](../server/store.js) and [page sharing](../server/sharing.js) are both required. On a selected page, only its author and the named workspace members have access. Every ancestor’s restriction also applies, including to database rows, their page bodies, and comments. An owner has no override. Grants never turn a viewer into an editor.
- Share uses the creator recorded by the server, not the author or last editor supplied by a client. The workspace owner manages the initial seed pages. An old shared document with no reliable creator remains readable and editable as before; nobody can claim it by saving an edit. Private roots can be shared with selected people in one transaction without first publishing them to everyone.
- Reads, the data used for search, live events and exports use the same page policy. Removing access takes effect on the next read or event; it cannot recall copies someone already downloaded. Tokens, calendar feeds and outgoing notifications have no personal grants, even if created by a selected member. Delayed deliveries and retries recheck what they can send.
- Uploads and imported image packs check their originating documents when read. Copying a file link to another page does not grant access to the bytes. Selected material in an export is marked private for re-import, rather than reusing grants from another workspace.
- When someone moves an imported page, database or row into their Private section, a marker stays in the shared space and the imported copy is left out everywhere: in the workspace, in exports, in API answers and in calendar feeds.
- Comments: the server sets the author from the signed-in account. Anyone who can comment can resolve a comment, and an editor moving a page moves its comments with it. Only the author or the owner can change a comment's text or delete it.
- Uploaded files marked private are served to their uploader only. The file type is read from the file's first bytes, and only images and fonts are shown in place. Everything else downloads, under a policy that forbids scripts.
- Calendars you connect for Upcoming events are yours alone, kept per person, and never written into the workspace.

## Signing in

- Passwords are 10 to 200 characters and stored as scrypt hashes, computed off the main thread.
- Session tokens are random, stored only as a hash, and sent in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` behind HTTPS). A session lasts 30 days.
- Limits: 10 sign-in attempts per address per 10 minutes. 10 wrong passwords lock that account for 15 minutes, wherever the guesses come from.
- Changing your password signs you out on every other device. **Sign out everywhere** in Settings ends all your sessions.
- Removing a person or changing their role takes effect on their next request and closes their live connections.
- Invite codes work once, for 14 days, and only for the workspace they were made in. Expired sessions and unused codes are deleted every hour.

## Requests from other sites

Every request that changes something needs the `X-Folio: 1` header. Other sites cannot send that header without the server's permission, which it never gives. Such a request must also come from Folio's own origin when the browser says where it comes from.

Each answer carries a strict Content Security Policy (scripts only from Folio itself, no framing by other sites), `nosniff`, a same-origin referrer, opener and resource policy, and a policy that turns off camera, microphone and location. HSTS is added behind HTTPS.

## Talking to other services

Addresses people type in, such as calendar links and webhooks, are fetched by [server/integrations/net.js](../server/integrations/net.js):

- https only, with no name and password in the address
- never to private, loopback or link-local networks (checked on the address actually connected to)
- at most three redirects, with the same checks on each
- a size and a time limit

Integration secrets (calendar feed links, API tokens, webhook secrets) are shown once and stored as hashes where they only need to be recognised. The AI key never reaches the browser.

## Limits that keep one person from slowing everyone down

| What | Limit |
|---|---|
| Request body | 8 MB (uploads 25 MB, imports 1 GB: `FOLIO_MAX_UPLOAD_MB`, `FOLIO_MAX_IMPORT_MB`) |
| AI requests | 40 per person per 5 minutes |
| Uploads, calendar reads | 120 per person per 10 minutes |
| Exports and imports | 20 per person per 10 minutes |
| Live-update connections | 12 per person, 2000 in all |
| Headers | must arrive within 20 seconds |

The counters are swept every minute, so many callers cannot grow the server's memory.

## Keeping data safe

- One SQLite database in WAL mode. A save that arrives while a backup holds the database waits up to 5 seconds instead of failing.
- The data folder, database and uploads are readable by the account that runs Folio only.
- An import is all or nothing. Uploaded bytes that a failed import leaves behind are deleted once they are an hour old.
- Two people saving the same item: the second save is refused with the first person's version, so nothing is silently overwritten.
- Backups ([scripts/backup.mjs](../scripts/backup.mjs)) are consistent snapshots, checked before they count, and can be encrypted. [scripts/restore.mjs](../scripts/restore.mjs) moves the current data aside rather than deleting it.

## Staying up

- Stopping the server (a restart, an update) ends live connections, lets running requests finish for up to 8 seconds, and closes the database properly.
- An unexpected crash is logged, and the process exits so the service manager starts it again: launchd on a Mac (`KeepAlive`), Docker with `restart: unless-stopped`.
- Failed Slack and webhook notifications are tried again after 30 seconds and after 5 minutes.
- `/healthz` says whether the server and its database answer. The Docker image checks it every 30 seconds.
- Browsers reconnect live updates on their own and reload what they missed.
- CI runs the tests on Node 22 and 24 and fails on any known high-severity vulnerability in the dependencies.

## Known limits

- No two-factor sign-in, and no password reset by email. A person who forgets their password is removed and invited again by the owner.
- When the owner removes someone, their Private pages stay stored but nobody can open them.
- One server process. It is built for a team, not for thousands of people at once.

## Reporting a problem

Open a private security advisory on the repository rather than a public issue.
