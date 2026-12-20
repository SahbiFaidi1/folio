# Working together

Many people can work in the same workspace, on the same page, at the same time. Nobody's typing is lost, whatever order the saves reach the server in. Several workspaces can run on one server, each with its own people and pages. This works on the website and in the Mac app.

## Editing at the same time

Every save says what it changed, and the server combines it with whatever others saved in the meantime ([server/merge.js](../server/merge.js), [web/merge.js](../web/merge.js)).

| Two people at once... | What you get |
|---|---|
| edit different paragraphs of a page | both edits |
| edit different words of the same paragraph | both edits |
| add text at the same place | both texts, one after the other |
| change the very same words differently | both versions, side by side, and a notice to pick one; the older text is in Page history |
| one renames the page, the other edits its text | both |
| fill in different properties of the same database row | both values |
| change a database's name and its views | both |
| change the same property of the same row | the later save |

- **Live in the page you have open.** When someone else saves, their change appears in your page within a second, merged with anything you typed and have not saved yet. Your cursor stays where it was. While you are composing a character with an input method (Chinese, Japanese, Korean...), the update waits until you finish it.
- **Versions.** The server numbers every save of a document (`_rev`). Browsers use that number, not their own clocks, so a late update never replaces a newer one.
- **Page history** keeps the last five versions of each page, so anything can be brought back.
- **Older clients** that send a whole document without saying what changed still work: their save replaces the document, as before.

Tested in [test/collab.test.mjs](../test/collab.test.mjs) (six people saving one page at the same moment, different words of one sentence, rows, renames) and [test/merge.test.mjs](../test/merge.test.mjs) (including 300 random pairs of edits where every added word must survive).

## Several workspaces

- **Start one** from the workspace menu (top left): **＋ New workspace**. You own it. It starts empty.
- **Switch** in the same menu. Each browser tab stays on the workspace it opened, even if another tab opens a different one.
- **Share** with **⇪ Share this workspace** (Settings): create an invite link for one person, as member (can edit) or viewer (can read and comment). A link works once, for 14 days. Someone new creates an account with it; someone who already has an account joins with it, from the link or with **⤓ Join with an invite**.
- **Roles are per workspace.** The owner of one workspace has no rights in another unless invited there. Someone invited only to a second workspace is not in the first one.
- **Private pages** are private per person inside each workspace.
- **Leave** a workspace from Settings. The owner cannot leave; they can **delete** it (typing its name to confirm). Deleting takes it away from everyone, and the server sets its folder aside in `data/deleted-workspaces/` rather than erasing it.
- **Connections to other services** (calendar feeds, Slack, webhooks, GitHub, API tokens) belong to one workspace each: its owner sets them up in its Settings, and they see and change only that workspace ([details](INTEGRATIONS.md)).

Where things are stored: the first workspace in the data folder itself, as before; every other one in `data/workspaces/<id>/` with its own database and uploads. Accounts and memberships are in the first database. Backups ([scripts/backup.mjs](../scripts/backup.mjs)) copy every workspace, and a restore puts them all back.

Tested in [test/workspaces.test.mjs](../test/workspaces.test.mjs): content, live updates and connections (calendar feeds, GitHub, API tokens, Slack and webhooks) never cross workspaces, a non-member is refused everywhere (pages, people, export, live updates), invite links, per-workspace roles, leaving, removing, deleting, backups, and the Mac app.

## In the Mac app

- On its own, the Mac app keeps its workspaces on that Mac. You can start several and switch between them; sharing needs the online server.
- Started with `FOLIO_SERVER=https://your-team-server`, the app is a window onto the team's server, with everything above: shared workspaces, invite links and live merging.
