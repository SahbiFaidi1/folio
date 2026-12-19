#!/usr/bin/env node
// Starts the web server:  npm start   (settings: see .env.example)
import {createApp} from './index.js';

const port = Number(process.env.PORT || 4010);
const host = process.env.HOST || '127.0.0.1';
const {server, ai} = createApp({mode: 'web'});
server.listen(port, host, async () => {
  await ai.ready; const s = ai.status();
  console.log(`Folio is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  console.log(s.provider ? `AI: on (${s.label}: ${s.model})` : 'AI: off (see docs/AI.md to turn it on with any provider)');
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {server.close(); process.exit(0)});
