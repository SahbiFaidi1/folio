# Function map

Every function of the app, where it lives in the code, and whether it was exercised in the last full test session (19 Dec 2026, Chromium, local server with a 2,362-page workspace, three test accounts: owner, member, viewer).

Status: **Pass** = exercised in the browser or over the API and the stored result checked. **Unit** = covered by `npm test`. **Not run** = built, not exercised in this session. **Missing** = the reference product has it, this app does not yet.

## 1. Shell and navigation

| Function | Code (`web/app.js` unless noted) | Status |
|---|---|---|
| Sidebar: search box, Home / chat / calendar tabs, Upcoming events, Agents, Favorites, Private, Teamspaces, View all, workspace menu with Trash | `drawTree`, `treeItem` | Pass |
| Collapse and reopen the sidebar | `#bCollapse`, `#menu` | Pass |
| Library: Teamspaces, Recents, Favorites, Shared, Private | `libraryView` | Pass |
| Top bar: teamspace in the breadcrumb, who has access, Share, copy link | `crumbs`, `#bShare`, `#bLink` | Pass |
| Expand / collapse a page or a teamspace | actions `tw`, `tsp` | Pass |
| Home: recently visited, upcoming events, my tasks, a pinned database, suggested, trending, featured templates | `homeView`, `myTasks`, `dbChooser` | Pass |
| Upcoming events from your own calendars (.ics address, .ics file, a dated database) | `CAL_TYPES`, `calBox`, `server/integrations/mycalendars.js`, `web/calendars.js` | Pass |
| Breadcrumbs, "Edited by … just now" | `crumbs`, `setEdited` | Pass |
| Search dialog (button and Cmd/Ctrl+K), titles, body text, database rows | `openSearch`, `searchAll` | Pass |
| Escape closes menus and dialogs | key handler | Pass |
| Favorite a page | `#bFav` | Pass |
| Dark and light theme (follows the system) | CSS in `web/index.html` | Pass |
| Phone layout with slide-in sidebar | CSS, `#menu` | Pass |
| Drag pages in the sidebar to reorder | | Missing |

## 2. Pages

| Function | Code | Status |
|---|---|---|
| New page in a teamspace, new private page, sub-page | `newPage`; actions `newteam`, `newpriv`, `addsub` | Pass |
| Title, icon picker, cover image | `pageView`, `iconPick` | Pass |
| Page menu: copy link, copy as Markdown, copy id, comments, edit as Markdown, full width, duplicate | `#bMore` handler, `dupPage`, `startEdit` | Pass (menu closed itself instantly; fixed in this session) |
| Move to another page | `moveItem`, `pickPage` | Pass |
| Delete to Trash, restore from Trash | `delItem`, `restore`, `trashView` | Pass |
| Version history and restore a version | `history` | Pass |
| Cover gallery (36 colours, gradients, patterns), change and remove | `coverPick`, `library.js` | Pass |
| Icon library with search (320) | `iconPick`, `library.js` | Pass |
| Font per page (13) and small text | `fontPick`, `library.js` | Pass |
| Page templates (14) | `tplPick`, `library.js` | Pass |
| Upload a photo cover; upload fonts; save a page as a team template | `coverPick`, `fontPick`, `saveAsTemplate`, `server/files.js` | Pass (cover and template in the browser); font upload Not run in the browser |
| Permanent delete from Trash | | Missing |

## 3. Editor

| Function | Code | Status |
|---|---|---|
| Typing, Enter splits, Backspace merges, Tab indents | `onKey`, `onInput`, `splitAtCaret` | Pass |
| Typing shortcuts: `#`, `##`, `###`, `-`, `1.`, `[]`, `>`, `---`, ``` ` ` ` ``` | `SHORT`, `onInput` | Pass |
| Block menu on `/`: text, headings 1–3, bulleted, numbered, to-do, quote, callout, code, divider, toggle, page, link to page, inline database, mention, date | `slashCheck`, `slashItems`, `slashRun` | Pass (text, callout, code, divider by hand; the rest share one code path) |
| `+` handle adds a block; `⋮⋮` handle: delete, duplicate, comment, edit source, move up/down, turn into | `blockMenu`, `moveBlock`, `editSource` | Pass (menu opens with all 17 entries; delete and turn-into not clicked) |
| To-do check box | editor action `check` | Pass |
| Inline bold, italic, code, link (Cmd+B/I/E/K) and selection toolbar | `fmtCode`, `fmtLink`, `#ftb` | Not run |
| `@` mention a person, a page or a date | `mentionCheck`, `mentionItems`, `insertChip` | Not run |
| Paste plain text and multi-line Markdown | `onPaste`, `parseBlocks` | Not run |
| Callout icon picker | `iconPickFn` | Not run |
| Columns, tables, toggles, images, equations, embeds render | `renderContent`, `toHtml`, `texHtml` | Pass (render); creating columns and tables from the menu is Missing |
| Autosave with "Saved" indicator | `changed`, `flushSave`, `savePage` | Pass |
| Embed block: a link from 14 known services shown in place | `/embed`, `LIB.embedSrc`, `toHtml` | Pass (YouTube link added from the menu and framed); Unit (address matching). The services themselves were not loaded. |
| Image and file upload (`/image`, `/file`), private files stay with their uploader | `server/files.js`, `uploadFor` | Unit (types, privacy, limits); Pass (uploaded picture shown as cover, image and file link) |
| Drag a block to another position (the ⋮⋮ handle) | `dragstart` / `drop` in `wireEditor`, `moveBlock` | Pass |
| Undo / redo across blocks (Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z): each command one step, caret restored; others' merged changes start a fresh history | `record`, `undoEd`, `edSnap` | Pass (typing, Enter, block delete undone and redone) |
| Select several blocks (Shift+click, drag across blocks, Shift+Arrow), then delete, copy, cut, duplicate or drag them together | `SEL`, `selectRange`, `selKey` | Pass (three blocks selected with Shift+Arrow, deleted, restored with undo); copy, cut, duplicate Not run |

## 4. Databases

| Function | Code | Status |
|---|---|---|
| New full-page database, inline database | `newDb`, slash `db` | Pass (full page) / Not run (inline) |
| Views: table, board, list, gallery, calendar, timeline | `tableHtml`, `boardHtml`, `listHtml`, gallery, `calHtml`, `tlHtml` | Pass, all six |
| Add a view (name, layout, group by) | `addView` | Pass (timeline was not offered; added in this session) |
| Add a row, open a row as a page, row menu: open, duplicate, comment, delete | `newRow`, `rowMenu` | Pass |
| Edit cells: title, text, number, select, multi-select, status, date range, person | `editProp` | Pass |
| Checkbox, URL, email, phone cells | `editProp` | Not run |
| Relation cells, two-way relations kept in step from either side | `editProp`, `setRelation` | Pass |
| Formulas: editor with live preview, values recalculated in every view, sort and filter by them, errors and self-reference shown in the cell | `propSettings`, `computeProp`, `web/formula.js` | Pass; Unit (parser, every function family, limits) |
| Turn a value column into a formula, keeping its values until a formula is saved (for imported columns) | `colMenu` action `tofx` | Pass |
| Rollups (22 calculations) | `propSettings`, `computeProp`, `Formula.rollup` | Pass; Unit |
| Relation settings: target database, show on the related database too (fills in earlier links) | `propSettings` | Pass |
| Add a property (14 types) | `addProp` | Pass |
| Column menu: sort ascending / descending, filter by this property | `colMenu` | Pass |
| Saved filters on a view: several rules joined by and / or, conditions per property type (contains, is, is empty, before / after, > <, checked), for everyone, in every layout | `filterPop`, `ruleOk`, `viewFilter` | Pass (title-or-priority filter saved, kept after reload) |
| Search rows | toolbar search | Pass |
| Grouped tables: group a table view by a select, status, person or checkbox property; collapsible groups with counts; a new row in a group takes its value | `groupedTableHtml`, `groupKeys`, column menu `grp` | Pass (grouped by status, group collapsed, kept after reload) |
| Delete a property with a preview of what uses it (formulas, rollups here and in related databases, groupings, filters); view settings cleaned in the same save. Renaming changes the label only, so nothing that uses it breaks | `propDeps`, `colMenu` | Pass (filter on the property listed and removed) |
| Each view shows its own columns, in its own order: hide a column in one view and show it again from any column's menu; new properties show in every view | `viewSch`, `setViewProps`, `colMenu` | Pass (hidden in one view, still on the board, shown again, kept after reload) |
| Board: drag a card to another column | drag handlers | Not run |
| Calendar: previous / next month, today | action `mon` | Not run |
| Ready-made databases (12) with views and example rows | `dbPick`, `library.js` | Pass (content calendar created and shown on its calendar); Unit (every database's views and rows match its properties) |
| Reorder / resize columns, rename or delete a view | | Missing |

## 5. Comments

| Function | Code | Status |
|---|---|---|
| Page comment, reply, resolve, show resolved, delete, open-count badge | `openComments`, `addComment`, `cpClick`, `updCmBtn` | Pass |
| Viewer can comment but not edit | `access` in `server/store.js` | Pass |
| Comment on selected text or on a block, `@` mention in a comment | `cpInput`, `cmMention` | Not run |
| Inbox: comments that @mention you, replies in your threads, pages that mention you; unread count; opening marks read. Built only from what you can open | `inboxItems`, `updInbox`, `#bInbox` | Pass (mention in a comment and a page; opened, count cleared) |

## 6. Accounts, privacy, live updates

| Function | Code | Status |
|---|---|---|
| First account becomes owner; others need a single-use invite | `server/auth.js` | Pass + Unit |
| Roles: owner, member (edit), viewer (read and comment); change role; remove a person; owner cannot be removed | `/api/admin/*` | Pass + Unit |
| Shared pages visible to every member | `access` | Pass + Unit |
| Private pages readable and writable only by their author, not even by the owner | `access` | Pass + Unit |
| Members do not see other people's email addresses | `/api/users` | Pass + Unit |
| No page, data or image served without sign-in; writes need the app header and same origin | `server/index.js` | Pass + Unit |
| Live updates: another person's new page and comment appear without reload | `/api/events`, `web/platform.js` | Pass |
| Moving a page between shared and Private moves its sub-pages, databases, rows and comments | `write`, `moveInside`, `moveComments` | Pass |
| An imported page made private is no longer sent to anyone else, nor exported for them | `project` in `server/sharing.js`, `gather` in `server/exchange.js` | Pass + Unit |
| Two people editing one page: changes merged on the server, nothing refused or lost | `saveContent`, `web/merge.js`, `/api/docs` PUT | Unit + Pass |
| Settings: rename yourself, people list, invite codes, sign out | `web/settings.js` | Pass (page loads, roles and removal over the API) |
| Change password (signs out other devices), sign out everywhere, invite codes expire after 14 days | `server/auth.js`, `web/settings.js` | Unit |
| Sign-in limits per address and per account; counters swept | `server/limits.js` | Unit |
| Comment author set by the server; only the author or owner edits or deletes | `checkComment` in `server/index.js` | Unit |
| Moved-out items left out of API tokens and calendar feeds | `server/integrations/workspace.js` | Unit |
| All-or-nothing import, clean shutdown, notification retries | `store.tx`, `shutdown`, `hooks.js` | Unit |
| Share a page with selected workspace members; add or remove readers in Share. Sub-pages, databases, rows and comments inherit access. | `#bShare`, `/api/sharing`, `server/sharing.js` | Unit (`test/sharing*.test.mjs`, `test/asset-sharing.test.mjs`: author and role checks, private promotion, search inputs, live revocation, exports, tokens, feeds, hooks and attachments) |
| Guests, public links, page locks | | Missing |
| Two people typing in the same paragraph at once: different words both kept; the very same words keep both versions | `server/merge.js`, `web/merge.js` | Unit (six at once; 300 random pairs) |
| Others' saves appear live in the open page, merged with unsaved typing, cursor kept | `liveMerge`, `showMerged` in `web/app.js` | Pass |
| Row properties, page title and text, database name and views: each saved change merged field by field | `combine` in `server/merge.js`, `saveRow`, `savePage`, `saveDb` | Unit |
| Several workspaces: start, switch, share by invite link, join, leave, delete; roles per workspace | `server/workspaces.js`, workspace menu in `web/app.js`, `web/settings.js` | Unit + Pass |
| Content, people, files, exports and live updates never cross workspaces | `workspaceFor` in `server/index.js` | Unit |
| Connections per workspace: calendar feeds, GitHub and API tokens reach only their workspace; Slack and webhooks hear only its changes, with links that open it | `integrationsFor`, `integration_routes` in `server/index.js`, `routeKey` | Unit + Pass |
| Backups and restore cover every workspace | `scripts/backup.mjs`, `scripts/restore.mjs` | Unit |

## 6b. Integrations

| Function | Code | Status |
|---|---|---|
| Calendar out (.ics feed per database) | `server/integrations/calendar.js` | Unit; Pass (created in Settings, fetched, revoked) |
| Calendar in (.ics address → rows, timer) | `calendar.js`, `net.js` | Unit against a stand-in calendar |
| Slack and signed webhooks on shared changes | `hooks.js` | Unit against a stand-in receiver |
| GitHub issues and pull requests → database | `github.js` | Unit with signed stand-in calls |
| API tokens and `/api/v1` | `integrations/index.js` | Unit |
| Settings → Integrations screen | `web/settings.js` | Pass (calendar out); other kinds Not run in the browser |
| Real Slack, GitHub, Google Calendar, Zapier | | Not run |
| Write-back to Google Calendar, Slack app with buttons, repeating events | | Missing |

## 6c. Export and import

| Function | Code | Status |
|---|---|---|
| Zip reading and writing, refusing unsafe names, bombs, encryption, damage | `server/zip.js` | Unit |
| Export: readable shared, selected and own private content only, Markdown, CSV, files, lossless data | `server/exchange.js` `exportZip`, `GET /api/export` | Unit (privacy checked for member and owner); Pass (downloaded from Settings) |
| Import a Folio export with new ids, rewritten links and files | `importZip` → `importFolio` | Unit (round trip into a fresh workspace); Pass (imported from Settings, page tree and database opened) |
| Import Markdown and CSV, Notion's layout | `importMarkdown`, `inferSchema`, `parseCsv` | Unit (two built archives, one with every quirk of a real export); Pass with a real 573 MB Notion export (counts, links, files checked, pages viewed) |
| Settings → Export and import | `web/settings.js` | Pass |
| PDF export, Notion HTML import | | Missing |

## 7. AI

| Function | Code | Status |
|---|---|---|
| Ask panel, page and workspace questions, rewrite with preview and Apply | `ask`, `web/platform.js`, `server/ai/` | Pass with AI off (clear message). Not run with a live key or sign-in |
| Workspace search and page reading tools for the model | `search_workspace`, `read_page` | Not run |
| Request limit, key never sent to the browser | `server/ai/`, `server/index.js` | Unit (off path, OpenAI-compatible path against a stand-in server, custom provider) |

## 8. Mac app

| Function | Code | Status |
|---|---|---|
| Local database, no account needed, key kept in the system keychain | `desktop/main.js` | Pass in the previous session; not re-run after the rename |
| Connect the Mac app to a hosted server | `FOLIO_SERVER` | Not run |

## Design

The style sheet is byte-for-byte the one approved for the first build, and the page markup comes from the same functions. Checked visually in dark, light and phone width on a content page with cover, icon, columns and links.

## Defects found in this session

1. Page "…" menu closed in the same click that opened it. Fixed (`#bMore` handler).
2. Timeline could be shown but not chosen when adding a view. Fixed (`addView`).
3. Cover and attached images were missing from the local content folder used for testing. Copied; not a code defect.

Typing `/code` in a single burst (as an automation tool does) does not open the block menu, because the menu opens on the `/` keystroke. Normal typing is not affected.
