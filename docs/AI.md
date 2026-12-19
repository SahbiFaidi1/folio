# AI: how it is wired and why it is safe

## The rule

**No credential ever reaches the browser.** The page sends the conversation to `POST /api/ai` on its own server with the person's session; the server adds the credential and streams the answer back.

```
browser ──(session cookie, conversation)──▶ Folio server ──(key)──▶ model provider
   ▲                                              │
   └────────────(streamed text)───────────────────┘
```

## Providers

The engine is provider-neutral. Pick one with environment variables; nothing else in the app changes.

| Provider | Turn it on with | Tools |
|---|---|---|
| **Claude API** (`anthropic`) | `ANTHROPIC_API_KEY`, or Settings → AI in the Mac app (stored in the keychain) | Native |
| **Any OpenAI-compatible service** (`openai`) | `FOLIO_AI_BASE_URL`, `FOLIO_MODEL`, and `FOLIO_AI_KEY` if the service needs one | Native |
| **Claude sign-in on this computer** (`claude-cli`) | Nothing: uses the `claude` command already signed in | Plain-text convention |
| **Your own engine** | `FOLIO_AI_PROVIDER=./my-engine.mjs` | Your choice |

`FOLIO_AI=auto` (the default) uses the first one that is configured, in the order above, with your own engine first. Name one to force it: `FOLIO_AI=anthropic|openai|claude-cli|custom|off`.

A shared server does **not** fall back to someone's personal Claude sign-in unless you set `FOLIO_AI=claude-cli` yourself: one person's plan should not silently serve a whole team.

### OpenAI-compatible services

Most hosted and local model servers speak this format, so one provider covers them. `FOLIO_MODEL` is required: there is no default model, because names differ per service.

| Service | `FOLIO_AI_BASE_URL` |
|---|---|
| OpenAI | `https://api.openai.com/v1` (the default when `OPENAI_API_KEY` is set) |
| OpenRouter | `https://openrouter.ai/api/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Mistral | `https://api.mistral.ai/v1` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` |
| Ollama (local) | `http://127.0.0.1:11434/v1`, no key |
| LM Studio (local) | `http://127.0.0.1:1234/v1`, no key |

Check your service's own documentation for the current address and model names. Example:

```bash
FOLIO_AI_BASE_URL=http://127.0.0.1:11434/v1 FOLIO_MODEL=llama3.1 npm start
```

Only the stand-in server in `test/ai.test.mjs` has been run against this provider in this repository; live services have not. If the model you choose cannot call tools, the service will say so; pick a tool-capable model for workspace questions.

Optional: `FOLIO_AI_LABEL` (name shown in Settings) and `FOLIO_AI_MAX_TOKENS`.

### Claude

Model `claude-opus-5-5` (change with `FOLIO_MODEL`). If a safety classifier declines a request, the API's default fallback model is tried (`FOLIO_AI_FALLBACKS=off` disables this). In the Mac app the key is encrypted with Electron `safeStorage`; the page can set or remove it, never read it.

### Writing your own engine

One file, one default export. Folio calls `run` and streams whatever you pass to `onText`.

```js
// my-engine.mjs
export default {
  id: 'my-engine',
  label: 'My engine',                 // shown in Settings
  tools: false,                       // true if run() can return tool calls
  available: ctx => true,             // is it configured? ctx.env holds the environment
  model: ctx => 'my-model-1',         // shown in Settings
  async run({system, messages, tools}, onText, signal, ctx) {
    const answer = await myModel(system, messages, {signal});
    onText(answer);                   // call as often as you like while streaming
    return {text: answer};
  },
};
```

```bash
FOLIO_AI_PROVIDER=./my-engine.mjs npm start
```

The contract:

- `messages` is a list of `{role: 'user' | 'assistant', content}` where `content` is a string or a list of blocks: `{type: 'text', text}`, `{type: 'tool_use', id, name, input}`, `{type: 'tool_result', tool_use_id, content}`.
- `tools` is a list of `{name, description, input_schema}` (JSON Schema). It is empty unless you set `tools: true`.
- Return `{text}`, or `{content: [...blocks], stop_reason}` to request tool calls with `tool_use` blocks. Folio runs the tools in the browser and calls `run` again with the results.
- With `tools: false` the workspace tools still work: the browser falls back to a plain-text convention.
- To report a problem the person can act on, `throw new AIError(code, message)` (exported from `server/ai/index.js`; codes: `not_granted`, `rate_limited`, `bad_request`, `offline`, `refused`, `failed`). Any other error is logged on the server and shown as a generic failure.
- Honour `signal` so the Stop button works.

The three built-in providers in `server/ai/providers/` follow the same contract and are the best examples: `openai.js` shows streaming and tool calls over plain `fetch`.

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
