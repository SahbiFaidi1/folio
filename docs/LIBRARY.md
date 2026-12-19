# Ready-made libraries

Everything a new page or database can start from lives in one file, [`web/library.js`](../web/library.js). It is plain data: add a line to a list and it appears in the picker. Nothing is downloaded and no font or image files ship with the app.

| Library | Where it shows up | What is in it |
|---|---|---|
| **Fonts** | Page menu (•••) → Font | 13 styles built from fonts already on Mac, Windows, iOS, Android and Linux: Default, Serif, Mono, Rounded, Humanist, Geometric, Classic, Bookish, Elegant, Slab, Industrial, Typewriter, Handwritten. Plus Small text. |
| **Covers** | Add cover / Change cover | 36 covers drawn by the browser: 12 colours, 16 gradients, 8 patterns |
| **Icons** | Click a page icon, or Add icon | 320 emoji in 8 groups, searchable by word ("rocket", "money", "calendar") |
| **Page templates** | Templates button on a page | 14 starting points: meeting notes, project brief, weekly plan, to-do list, decision record, one-on-one, product spec, retrospective, reading list, onboarding checklist, team home, goals, journal, bug report |
| **Ready-made databases** | ＋ Database on a page | 12 databases with properties, views and example rows: tasks, projects, content calendar, events, contacts, roadmap, bug tracker, meeting log, hiring pipeline, reading list, inventory, goals. Each comes with the views that suit it (table, board, calendar, timeline, gallery, list). |
| **Embeds** | Type `/embed` in a page | A link from one of 14 services is shown in place: YouTube, Vimeo, Loom, Figma, Google Docs / Sheets / Slides, Google Drive, Google Maps, Spotify, CodePen, Miro, Airtable, Typeform, Calendly, Canva. Any other link becomes a link card. |

## Adding your own

- **A font:** `['key', 'Name', 'css font stack']` in `FONTS`. Use fonts people already have; a font that is missing falls back to the next one in the stack.
- **A cover:** `['key', 'Name', 'css background']` in a `COVERS` group. A page stores only the key (`css:key`), so page content can never inject CSS.
- **An icon:** add `emoji search words` to an `ICONS` group, separated by `|`.
- **A page template:** `{name, icon, cover, about, content: () => '…'}` in `TEMPLATES`. Content is the same Markdown-like format pages are stored in.
- **A database:** `{name, icon, about, schema, views, rows: () => [[title, {property: value}]]}` in `DATABASES`.
- **An embed service:** `['Name', /^https:\/\/…/, match => 'https://…frame address']` in `EMBEDS`.

`test/library.test.mjs` checks that every list is consistent (unique keys, views that match their properties, example rows that use real options, embeds limited to known https addresses).

## Safety notes

- Embedded frames are sandboxed, get no referrer, and are only created for addresses matched by the list. An unknown link is never framed.
- Covers and fonts are applied from the list by key; nothing a person types is used as CSS.

## Your own

- **Photo covers:** Change cover → Upload a photo.
- **Fonts:** Font menu → Upload a font file (.woff2, .woff, .ttf, .otf). It appears for the whole team. Only upload fonts you have a licence to use.
- **Templates:** page menu (•••) → Save as template. Everyone in the workspace can then start a page from it, so the page's text becomes visible to the team.

Uploads and connections to other services are described in [INTEGRATIONS.md](INTEGRATIONS.md).
