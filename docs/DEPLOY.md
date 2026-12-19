# Putting Folio online

No server to rent? [Host it on a Mac in the office](HOST-ON-A-MAC.md) instead.

One small server runs everything: Folio in a container, HTTPS in front of it, and a backup every night. Folio keeps the whole workspace in one database file plus a folder of uploads, so it needs a disk that survives restarts and exactly one running copy. Do not run two copies against the same data.

## What you need

- A Linux server with Docker (1 CPU and 1 GB of memory is enough for a team). Open ports 80 and 443 only.
- A domain or subdomain whose DNS record points at the server, for example `folio.example.com`.

## First start

On the server:

```bash
git clone <this repository> folio && cd folio/deploy
```

```bash
cp .env.example .env
```

Edit `.env`: set `FOLIO_DOMAIN` to your address. Then:

```bash
docker compose up -d --build
```

Open `https://<your domain>`. **Do this straight away:** the first account created owns the workspace. Everyone else joins with a single-use invite code from Settings.

The HTTPS certificate is fetched and renewed automatically. That only works once the DNS record points at the server.

## What is set for you

| Setting | Value | Why |
|---|---|---|
| Sign-up | Invite codes only | A private team workspace |
| Cookies | `Secure`, `HttpOnly`, `SameSite=Lax` | Sign-ins travel over HTTPS only |
| App port | Not published | Only the HTTPS front can reach the app |
| Container user | An ordinary user, not an administrator | Limits what a fault could touch |
| Health | `GET /healthz` returns `{"ok":true}` | For uptime monitoring; Docker restarts the app if it stops |
| Upload limit | 25 MB in the app, 30 MB at the front | Change `FOLIO_MAX_UPLOAD_MB` and `deploy/Caddyfile` together |

## Your own content

The repository holds only sample content. To start from your own, copy your `seed/` folder to the server (never through git), then add to the `folio` service in `compose.yml`:

```yaml
    environment:
      FOLIO_SEED: /seed
    volumes:
      - data:/data
      - ./seed:/seed:ro
```

The format is described in [DATA.md](DATA.md).

## Backups

A copy is written to `deploy/backups/` one minute after start and then every 24 hours; the newest 14 are kept (`FOLIO_BACKUP_KEEP`). Each copy is a folder with the database and the uploads. It is taken while the server runs and is checked before it counts.

**These copies sit on the same server.** If the server is lost, so are they. Copy `deploy/backups/` somewhere else on a schedule (object storage, another machine); that step is yours to choose and is not set up here.

Take one now:

```bash
docker compose exec backup node scripts/backup.mjs
```

### Restoring

```bash
docker compose stop folio
```

```bash
docker compose run --rm backup node scripts/restore.mjs /backups/<backup folder name>
```

```bash
docker compose start folio
```

What was there before is moved to a `before-restore-…` folder inside the data volume, not deleted. People stay signed in. Anything changed after that backup is gone from the live workspace.

## Updating

```bash
git pull && docker compose up -d --build
```

The data volume is untouched. Take a backup first.

## Turning on AI and integrations

- AI: put one provider's settings in `.env` ([AI.md](AI.md)) and run `docker compose up -d`.
- Integrations: Settings → Integrations in the app ([INTEGRATIONS.md](INTEGRATIONS.md)). `FOLIO_URL` is already set from your domain, so links sent to Slack open the right page.

## Other hosts

Any host works if it gives the container a fixed disk mounted at `/data`, runs **one** copy, and terminates HTTPS in front. Set `FOLIO_SECURE=1`, `FOLIO_TRUST_PROXY=1` and `FOLIO_URL`. Only set `FOLIO_TRUST_PROXY` when a proxy you control is in front: it makes the app believe the proxy's word on each visitor's address.

## What was checked

On a Mac with Docker, under a test name and with a self-signed certificate for `localhost`: build, start, health, redirect to HTTPS, sign-up with a `Secure` cookie, saving a page, uploading a file, live updates through the front, a backup, a restart with data intact, and a restore. Not checked: a real server, a real domain and a real certificate, and several days of the nightly timer.
