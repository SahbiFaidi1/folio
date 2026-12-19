# Hosting Folio on a Mac in the office

One Mac runs the workspace for the whole team. Nothing is rented and nothing is open to the internet: the team reaches the Mac over a private, encrypted network.

| Goal | How |
|---|---|
| Safe | The server listens on the Mac itself only. No port is opened on the office network or the internet. Sign-up is by invite code. |
| Encrypted on the way | The private network (Tailscale) encrypts every connection between devices, and the workspace is served over HTTPS with a real certificate on top. |
| Encrypted at rest | The Mac's disk encryption (FileVault). Backups are encrypted again, each into one file that is safe to keep elsewhere. |
| Fast | Folio runs directly on the Mac, without a container. Any Mac from the last several years is far more than a team needs. |
| For everyone | Each person installs the private-network app once and opens one address, from the office, from home or from a phone. |

## What you need

- A Mac that stays in the office, **plugged in**, with FileVault on, and [Node.js](https://nodejs.org) 22.13 or newer.
- A [Tailscale](https://tailscale.com) account for the company. Its free plan is for non-commercial use, so a company needs a paid plan; check their pricing page.

## Set up the Mac (about 15 minutes)

1. Get the code into a folder that is **not** inside Documents, Desktop or Downloads (macOS can block background programs there), for example `~/folio`, and run `npm ci --omit=dev` in it.

2. Install and start Folio:

```bash
node scripts/mac-host.mjs install --name "Your team"
```

It prints where a **backup key** was created. Copy that key into your password manager now. Without it no backup can ever be opened, by anyone.

3. Install Tailscale on the Mac and sign in. Then put the workspace on the private network:

```bash
node scripts/mac-host.mjs connect
```

It prints the team address, `https://<mac-name>.<your-network>.ts.net`, and one more `install --url …` command to run so that links use that address.

4. Open the address and **create your account straight away**. The first account owns the workspace.

5. Check everything:

```bash
node scripts/mac-host.mjs doctor
```

It checks disk encryption, that the server cannot be reached from the office network directly, file permissions, backups, the private network and power, and says what to fix.

## Adding the team

Each person: install Tailscale, sign in with their company account, open the team address, and join with a single-use invite code from Settings. To remove someone, remove them in Folio's Settings and from the Tailscale network.

The Mac app works too: start it with `FOLIO_SERVER=https://<team address>`.

## Backups

Every night at 03:15 (or the next time the Mac wakes) an encrypted copy of the database and uploads is written, and the newest 30 are kept. By default they sit on the same Mac, which does not protect against losing the Mac. Point them at another disk or a cloud-synced folder:

```bash
node scripts/mac-host.mjs install --backups "/Volumes/Backup/folio"
```

Each backup is a single `.fbk` file encrypted with AES-256. Nothing readable is ever written to the backup folder, so a cloud drive is fine. If the folder is in a cloud drive, macOS may ask once for permission.

To restore on this or a new Mac: stop Folio (`uninstall`), then

```bash
FOLIO_DATA="$HOME/Library/Application Support/Folio Server/data" FOLIO_BACKUP_KEY_FILE=<key file> node scripts/restore.mjs <backup.fbk>
```

then `install` again. A wrong key or a changed file is refused and nothing is written.

## Keeping it online

- **Power:** while plugged in, Folio keeps the Mac awake. On battery it sleeps and the workspace goes offline.
- **Lid:** a MacBook sleeps when the lid closes, unless an external display is connected. Keep the lid open, or run `sudo pmset -a disablesleep 1` (undo with `0`).
- **Restarts:** after a restart, someone must log in to the Mac (that is what unlocks the encrypted disk). Folio then starts by itself. Schedule macOS updates for when someone is there.
- **Don't travel with it.** The host Mac is a server now. Use another Mac for daily work if you can.

## Limits of this setup

- One Mac is one point of failure. Backups protect the data, not the uptime.
- Services on the internet cannot call in: the GitHub connection and calendar subscriptions from Google Calendar do not work. Slack and webhook notifications, bringing a calendar in, and AI all work, because the Mac calls out.
- Anyone with the Mac's login password can read the workspace. Use a strong password and lock the screen.

## Settings

AI keys and other optional settings go in `~/Library/Application Support/Folio Server/settings.env` (readable by the Mac user only), then run `install` again to restart. That file cannot change where the server listens.

To stop hosting: `node scripts/mac-host.mjs uninstall`. The workspace data stays in `~/Library/Application Support/Folio Server`.

## What was checked

Automated tests cover the installer's files and the encrypted backups (unreadable without the key; wrong key and changed files refused; restore works). On a MacBook, in a temporary folder: the server started exactly as the installer configures it, answered on the Mac itself, refused connections on the Wi-Fi address, and wrote an encrypted backup. **Not checked:** the real install with start at login, Tailscale (account needed), several days of nightly backups, and behaviour with the lid closed.
