# How Folio was reverse engineered

The goal is a product that does what a modern block-and-database workspace does, written from scratch. The reference product was Notion, used here as a paying customer with a real team workspace.

## Method

The discipline is borrowed from [morluto/rea](https://github.com/morluto/rea) ("Reverse Engineer Anything"): for every feature, write down the **question**, the **evidence**, the **limits** of that evidence, and only then the **implementation**. A claim without evidence does not go in the spec.

REA's own tooling drives disassemblers over an application binary. **That part was deliberately not used here.** Everything below is black-box:

| Allowed evidence | Not done |
|---|---|
| Using the product as a normal signed-in customer | Decompiling or disassembling the app |
| Our own workspace content, exported through the official connector | Reading, copying or adapting its source, bundles or assets |
| Public help pages and public API documentation | Intercepting private network protocols |
| What a page looks like and how it responds to input | Using its name, logo, icons or copy in the product |

Why: decompiling the app would break its terms of service and would taint the code with someone else's copyrighted work. A behavioural spec does neither, and it is all that is needed: the value of the product is in its behaviour, not in how its binary happens to be laid out.

Consequences worth knowing:

- **No shared code or assets.** Icons are redrawn, the typeface is the system font, colours were picked by eye.
- **The data format is ours.** Page content is stored as extended Markdown, one block per line. It can import what the official export gives, but it is not the reference product's internal block model.
- **Parity is behavioural and approximate.** Where the evidence was thin, the limits column says so.

## Feature inventory

Status: ✅ built and tested · 🟡 built, partial · ⬜ not built.

### Pages and editing

| Question | Evidence | Limits | Implementation | Status |
|---|---|---|---|---|
| What is a page? | Sidebar tree, breadcrumbs, exported pages with parent ids | None | `pages/<id>` with `parent`, `parentType`, icon, cover, content | ✅ |
| How is text edited? | Typing in the product: every paragraph is its own block; Enter splits, Backspace at start merges, Tab indents | Selection across blocks and drag-reorder observed but subtle | Block editor in `web/app.js` (`parseBlocks`, in-place editing, `/` menu, markdown shortcuts) | 🟡 no drag handles, no multi-block selection |
| Which block types exist? | Slash menu, exported content | Rare blocks seen only in export | Paragraph, headings, lists, to-do, quote, callout, toggle, code, divider, table, columns, image, embed, bookmark, equation, page link, inline database | 🟡 synced blocks and buttons are read-only |
| Inline formatting? | Toolbar on selection | None | Bold, italic, strike, code, link, colour, inline maths, @mention | ✅ |
| Is there history? | Page history panel | Retention length depends on plan | Previous versions kept per page, restorable | 🟡 last versions only, not time-based |
| Comments? | Selecting text → comment; page-level threads; resolve | Notification rules not observable | `comments/<id>` threads with quote anchor, replies, resolve, mentions | 🟡 no notifications |
| Trash? | Trash panel, restore | 30-day purge not verified | Soft delete with restore | 🟡 no automatic purge |

### Databases

| Question | Evidence | Limits | Implementation | Status |
|---|---|---|---|---|
| What is a database? | A set of pages sharing a schema; exported schema and rows | None | `dbs/<id>` with sources (schema, views) and `rows/<id>` | ✅ |
| Property types? | Property menu, export | Formula language seen only by its results | Title, text, number, select, multi-select, status, date, person, checkbox, URL, email, phone, files, relation (as link), created/edited | 🟡 formulas and rollups show imported values, not computed |
| Views? | View tabs | Layout options are many | Table, board, list, gallery, calendar, timeline; per-view filter, sort, group, search | 🟡 no chart or form view |
| Editing rows? | Clicking cells, opening a row as a page | None | Inline cell editors, row pages, add/rename/hide properties | ✅ |

### Workspace, sharing, sync

| Question | Evidence | Limits | Implementation | Status |
|---|---|---|---|---|
| Who sees what? | Private vs teamspace sections; what a colleague sees | Per-page guest sharing not explored | Shared collections vs `data/users/<id>/lists/*`; rule in `server/store.js` | ✅ tested |
| Roles? | Members settings | Fine-grained page permissions exist in the reference | Owner, member, viewer (read + comment) | 🟡 no per-page permissions, no guests |
| How do edits reach other people? | Two browsers side by side: changes appear within about a second, block by block | The merge algorithm is not observable | Server-sent events; last write wins per page/row | 🟡 no simultaneous same-block merge, no cursors |
| Search? | Cmd-K | Ranking not observable | Title and content search, recents | 🟡 client-side |
| Offline? | Desktop app keeps working offline | Sync conflict handling not observable | Mac app with its own local database | 🟡 local-only or online, no offline sync between them |

### AI

| Question | Evidence | Limits | Implementation | Status |
|---|---|---|---|---|
| What does the assistant do? | Ask about the workspace with sources; rewrite or draft in a page | Retrieval internals not observable | Q&A with `search_workspace` / `read_page` tools run in the browser against what the person can already see; page rewrite as a reviewable proposal | ✅ |
| Where do credentials live? | Not observable (and not needed) | n/a | Server-side key or Mac keychain or local Claude sign-in; see [AI.md](AI.md) | ✅ |

Everything marked 🟡 or ⬜ has an entry in [ROADMAP.md](ROADMAP.md).
