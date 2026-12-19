# What people ask Notion for

A research report on requested features and complaints, used to decide what Folio builds next. Written 2026-12-19.

## Read this first: what the report can and cannot say

- **No Reddit data.** Every attempt to read Reddit (the site, its old version, and two public mirrors) was blocked or unreachable. Nothing here is a count of Reddit posts or upvotes. To fill this gap, someone needs Reddit's official API or an export of r/Notion's top posts.
- **What was read:** Notion's own release notes and its engineering post on offline mode, six blog and forum pages, and search results from review sites (Capterra, AWS Marketplace reviews). Several are vendor or promotional pages, and some are from 2021 to 2024.
- **No vote counts.** Notion publishes no ranked list. The only explicit "most requested" claims come from Notion itself (offline mode, column permissions).
- **Two models cross-checked the findings** through OpenRouter: GPT-6.3 Astra and Gemini 4 Carbon. Only the public findings were sent, nothing from any workspace. Neither model can browse, and one stated its knowledge ends in March 2026, so they cannot confirm anything newer. Their lists of "missing" requests come from their memory, not from sources, and are marked that way below.
- **The two models disagreed with parts of the source material** (listed in "Doubtful claims"). Treat those items as unconfirmed until checked against Notion's current product.

## The ranked list

Ranked by how many ordinary users the problem reaches and how well it is supported. "Sources" are pages I read; "Models" means both models independently named it.

| # | Request | Supported by sources | Models | Folio today |
|---|---|---|---|---|
| 1 | **Real offline use** | Notion calls offline its #1 request for years and shipped it in Aug 2025. Still limited: pages enabled one by one, about 50 rows of a database view, no embeds, AI or formulas offline, mobile syncs on Wi-Fi only, browsers excluded, conflicting edits overwrite | Agree | Not built (roadmap 13) |
| 2 | **Speed, especially large databases** | Several sources report slowdowns from a few hundred to 10,000 rows. Thresholds differ and are unofficial | Agree; both say a fixed threshold is not reliable | Not measured |
| 3 | **Granular sharing and permissions** | Notion calls column permissions a top request for years and shipped them in Oct 2026. Sources also ask for per-block sharing and permissions that follow relations | Agree (sharing a filtered view without the source database) | Private pages per person only; per-page sharing is roadmap 4 |
| 4 | **Better search** | One blog asks for inline block search; otherwise models only | Agree, from memory | Browser-side search; server-side search is roadmap 9 |
| 5 | **Mobile quality and quick capture** | Reviews call mobile slower; one 2024 blog reports unreliable iPad input | Agree | Web and Mac app only; mobile is roadmap 15 |
| 6 | **Dates, reminders and recurring tasks** | A 2024 blog lists clunky dates (time, reminders, snoozing). Recurrence itself is models only | Agree, from memory | No recurrence or reminders |
| 7 | **Backup, export and restore** | One vendor guide says offline copies are not backups | Agree, from memory | Encrypted nightly backups and restore built. Export (Markdown, CSV, lossless) and import built; PDF export is roadmap 2 |
| 8 | **Privacy and end-to-end encryption** | Agent prompt-injection research (one article) | Agree, from memory | Self-hosted, disk and backup encryption. Not end-to-end |
| 9 | **Two-way calendar sync** | Reviews mention difficulty connecting external systems | Agree, from memory | Calendar links in both directions; no write-back to Google (see docs/INTEGRATIONS.md) |
| 10 | **Databases that compute and automate** | Formulas cannot reference whole databases, weak triggers, rollups cannot trigger automations, duplicate detection, auto-linking relations | Agree on the need; both dispute some specifics (below) | No formulas or rollups (roadmap 6); no automations (roadmap 11) |
| 11 | **Pricing and AI bundling** | One article: AI add-on discontinued for new subscribers, pushing buyers to a higher tier | One model unsure, calls it historically an add-on | Not applicable when self-hosted; AI is your own provider |
| 12 | **Layout and editing flexibility** | Rich content in simple-table cells, reusable template blocks, backlinks showing the source block, checkbox on any block, multi-pane view | Agree | Templates built; columns and tables creatable from the menu are missing |

Requests named only by the models (not found in what I read): clean PDF and print export, handwriting and whiteboard, graph view, right-to-left language support, find and replace across pages, quick global search quality. Both models marked these "confident" but I have no source for them.

## Doubtful claims

Both models said these items from the blog sources are wrong or outdated. None was checked against Notion's product, so do not build on them yet.

- **Formulas cannot reference other formulas.** Both say formulas can chain; the real gap is querying databases without a relation.
- **Weak OR filter logic.** Both say nested AND/OR filters exist; depth is the limit.
- **Notifications only for comments and mentions.** Both say reminders, assignments, subscriptions and automations also notify; the real complaint is control and coverage.
- **Desktop tabs cannot be rearranged.** One model says tabs exist and can be reordered. The source was a 2024 blog.
- **Two-way relations not editable in views.** Both say relations are editable; the request is likely about editing the *related page's* properties inline.
- **Per-page SEO titles.** One model says title and description are customisable on paid plans.
- **Numeric limits** (1,000 blocks, 10,000 rows, 300 rows) come from individual authors, not Notion.

## What Notion shipped lately

From Notion's release notes, newest first: custom blocks (beta, Dec 2026), a meeting notetaker (Dec 2026), rebuilt agents with bring-your-own-AI in private alpha and a new credit system (Oct 2026), column permissions, rebuilt synced databases starting with GitHub, Jira and Salesforce, upgraded version history, and an MCP overhaul (Oct 2026). Notion's offline post says it intends to become "more and more local-first". Notion's current direction is AI agents, so basic complaints about speed, offline and databases are where a smaller product can compete.

## What this means for Folio

The two models were asked which requests best differentiate a self-hosted workspace. Both gave the same five, and I agree with them:

1. **Local-first operation** with full offline read and write, built into the architecture from the start. Hardest, and hardest for a cloud product to copy.
2. **Data ownership:** self-hosted, open storage, encrypted backups, lossless export and import. Folio has the backups, export and import.
3. **Fast large databases** with published benchmarks, plus formulas, rollups and unique constraints.
4. **Permissions that go below the page:** view, row, column.
5. **An open API and automations** with limits you set yourself. Folio has tokens and a basic API; automations are missing.

Suggested order given what exists (export and import are now built): computed properties (6), then per-page permissions (4), then server-side search (9). Offline (13) is the largest piece and should be designed before more of the sync-related code is written.

## Sources read

- Notion: [release notes](https://www.notion.com/releases), [how offline mode was built](https://www.notion.com/blog/how-we-made-notion-available-offline)
- [A user's annoyances list, 2024](https://nerdymomocat.github.io/posts/my-annoyances-with-notion)
- [Anytype forum: missing Notion features, 2022](https://community.anytype.io/t/missing-notion-features-for-me-switching-over-my-life-os/5958)
- [dev.to: database limits (promotes the author's own product)](https://dev.to/kanta13jp1/notion-database-limits-workarounds-7-walls-every-power-user-hits-5n0)
- [A 2021 wishlist](https://redgregory.substack.com/p/3-items-on-my-notion-wishlist)
- [Notion 2026 controversies article](https://saasprobe.com/insights/notion-2026-controversies/)
- [Offline mode guide (vendor)](https://notionbackups.com/guides/notion-offline-mode)
- Search results from Capterra and AWS Marketplace reviews
- Models: OpenAI GPT-6.3 Astra, Google Gemini 4 Carbon, via OpenRouter. GPT's answer was cut off in its last section by a length limit.
