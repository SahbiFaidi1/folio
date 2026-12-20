#!/usr/bin/env node
// Starts the web server:  npm start   (settings: see .env.example)
import {createApp} from './index.js';

const port = Number(process.env.PORT || 4010);
const host = process.env.HOST || '127.0.0.1';
const {server, ai, shutdown} = createApp({mode: 'web'});
server.listen(port, host, async () => {
  await ai.ready; const s = ai.status();
  console.log(`Folio is running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  console.log(s.provider ? `AI: on (${s.label}: ${s.model})` : 'AI: off (see docs/AI.md to turn it on with any provider)');
});

// Stopping (Ctrl-C, a restart, an update) lets running requests finish and closes the database properly.
let stopping = false;
async function stop(code) {
  if (stopping) return; stopping = true;
  try {await shutdown()} catch (e) {console.error('[server] shutdown:', e)}
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => stop(0));
// A mistake somewhere must be in the log. An unexpected exception leaves the process in an unknown state, so it stops
// cleanly and the service manager (launchd or Docker) starts it again.
process.on('unhandledRejection', e => console.error('[server] unhandled rejection:', e));
process.on('uncaughtException', e => {console.error('[server] crashed:', e); stop(1)});
