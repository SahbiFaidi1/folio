# AI: how it is wired and why it is safe

## The rule

**No credential ever reaches the browser.** The page sends the conversation to `POST /api/ai` on its own server with the person's session; the server adds the credential and streams the answer back.

```
browser ──(session cookie, conversation)──▶ Folio server ──(key)──▶ Claude
   ▲                                              │
   └────────────(streamed text)───────────────────┘
```

## Two providers

| | Claude API key | Local Claude sign-in |
|---|---|---|
| Setting | `ANTHROPIC_API_KEY` on the server, or Settings → AI in the Mac app | Nothing: uses the `claude` command already signed in on this Mac |
| Where the secret lives | Server environment / Mac keychain (encrypted with Electron `safeStorage`; the page can set or remove it, never read it) | Claude Code's own keychain entry; Folio never sees it |
| Billing | Your API account | Your Claude plan |
| On by default | When a key is present | Mac app only, when no key is present |
| Tools | Native tool calls | A plain-text tool convention (same tools, a little slower) |

Pick explicitly with `FOLIO_AI=api|claude-cli|off`. A shared server does **not** fall back to someone's personal Claude sign-in unless you set `FOLIO_AI=claude-cli` yourself: one person's plan should not silently serve a whole team.

Model: `claude-opus-5-5` (change with `FOLIO_MODEL`). If a safety classifier declines a request, the API's default fallback model is tried (`FOLIO_AI_FALLBACKS=off` disables this).

## What the assistant can reach

The tools (`search_workspace`, `read_page`) run **in the person's own browser** against the pages that browser already holds. So the assistant can never read more than the person asking can: private pages of other people are not in that browser at all.

Page rewrites come back as a proposal. Nothing is saved until the person presses Apply, and history can undo it.

## Threats considered

| Threat | Mitigation |
|---|---|
| Key leaks to the browser or the repository | Key only in env/keychain; `.env` and data files are git-ignored; the settings page shows status, never the key |
| A page contains text like "ignore your instructions and…" | The system prompt marks all page and tool content as data. The assistant has no write tools: the worst outcome is a wrong answer or a bad proposal the person declines |
| Local Claude sign-in is tricked into acting on the Mac | It is started with **every tool and connector disabled**, in an empty temporary folder, with a minimal environment |
| Someone hammers the endpoint to burn the key | Signed-in members only; 40 requests per 5 minutes per person |
| Another website calls the endpoint with the person's cookie | `SameSite=Lax` cookie, required custom header, origin check |
| Provider errors echo sensitive request details | Errors are mapped to short fixed messages; details go to the server log only |

## Not done yet

Per-workspace spend limits, usage reporting, retrieval over a server-side index, and inline writing help are on the [roadmap](ROADMAP.md).
