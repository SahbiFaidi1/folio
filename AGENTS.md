# Folio

One Node codebase for the website and the Mac app. No build step: `web/` is served as it is.

## Commands

Node 22.13 or newer.

```bash
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci    # drop the variable only if you need the Mac app
npm test                                  # all tests, about 15 seconds
node --test test/sharing.test.mjs         # one file
npm start                                 # http://127.0.0.1:4010
```

CI runs the tests on Node 22 and 24, plus `npm audit --omit=dev --audit-level=high`.

## Rules that are easy to break

- **Clean room.** Folio is written from observed behaviour only. Never copy code, icons, text or other assets from Notion or any other product, and don't inspect its app bundle. See `docs/REVERSE-ENGINEERING.md`.
- **Few dependencies.** The server uses the Node standard library, and the AI SDK is the only runtime dependency. Ask before adding another. Browser libraries are vendored in `web/vendor/`, and nothing loads from other sites.
- **`web/merge.js` runs in the browser and on the server** (`server/merge.js` loads it in a sandbox). Keep it free of browser and Node APIs.
- **Permissions are enforced on the server**, in `server/sharing.js` and `server/store.js`. A child page can narrow its parent's audience, never widen it. Private pages stay private from the workspace owner too.
- **AI credentials stay on the server.** A new provider is one file in `server/ai/providers/`.
- Existing databases must still open: add columns the way `server/store.js` does.

## When you change behaviour

- Add or update a test in `test/`.
- Update the function's row in `docs/FUNCTION-MAP.md`. "Pass" there means it was exercised for real, so don't set it from reading the code.

## Never commit

`seed/`, `data/`, `*.db` or `.env`. This repo is public and those hold real workspace content.

## Code Review Rules

- Flag a new endpoint, export, search or webhook path that returns content without a sharing check.
- Flag user content that reaches `innerHTML` without DOMPurify or escaping.
- Flag a server-side request to a user-supplied address that skips `server/integrations/net.js`.
