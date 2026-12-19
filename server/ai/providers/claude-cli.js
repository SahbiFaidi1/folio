// The `claude` command already signed in on this machine. No key at all.
// Every tool is switched off so page content cannot make it act on this machine.
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AIError} from '../index.js';

function find(env) {
  const named = env.FOLIO_CLAUDE_BIN; if (named) return existsSync(named) ? named : null;
  const dirs = [...(env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local/bin'), path.join(os.homedir(), '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const d of dirs) {const p = d && path.join(d, 'claude'); if (p && existsSync(p)) return p}
  return null;
}

export default {
  id: 'claude-cli',
  label: 'Claude sign-in on this computer',
  tools: false, // the browser falls back to a plain-text tool convention
  available: ctx => !!find(ctx.env),
  // In auto mode only the desktop app uses it; a shared server needs FOLIO_AI=claude-cli.
  explicitOnly: ctx => ctx.mode !== 'desktop',
  model: () => 'Claude (local sign-in)',
  credential: () => null,

  run({system, messages}, onText, signal, ctx) {
    const text = c => typeof c === 'string' ? c : c.filter(b => b.type === 'text').map(b => b.text).join('\n');
    const prompt = messages.length === 1 ? text(messages[0].content) : messages.map(m => (m.role === 'user' ? 'USER' : 'ASSISTANT') + ':\n' + text(m.content)).join('\n\n') + '\n\nASSISTANT:';
    return new Promise((resolve, reject) => {
      const env = {}; for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR']) if (ctx.env[k]) env[k] = ctx.env[k];
      const args = ['-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose', '--tools', '', '--strict-mcp-config', '--system-prompt', system];
      if (ctx.env.FOLIO_CLI_MODEL) args.push('--model', ctx.env.FOLIO_CLI_MODEL);
      const child = spawn(find(ctx.env), args, {cwd: mkdtempSync(path.join(os.tmpdir(), 'folio-ai-')), env, stdio: ['pipe', 'pipe', 'pipe']});
      let buf = '', full = '', done = false, errText = '';
      const ok = t => {if (!done) {done = true; resolve({content: [{type: 'text', text: t}], stop_reason: 'end_turn'})}};
      const fail = (code, message) => {if (!done) {done = true; reject(new AIError(code, message))}};
      signal?.addEventListener('abort', () => {child.kill(); fail('aborted', 'Stopped.')});
      child.stdout.on('data', d => {
        buf += d; let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try {m = JSON.parse(line)} catch {continue}
          if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta') {full += m.event.delta.text; onText(m.event.delta.text)}
          else if (m.type === 'result') {
            if (!m.is_error) ok(m.result || full);
            else if (/authenticat|401|log ?in/i.test(String(m.result))) fail('not_granted', 'Claude Code on this computer is not signed in. Open Terminal, run "claude", sign in, then try again.');
            else fail('failed', 'Claude could not answer.');
          }
        }
      });
      child.stderr.on('data', d => {errText += d});
      child.on('error', e => fail('failed', 'Could not start Claude: ' + e.message));
      child.on('close', code => full ? ok(full) : fail('failed', (errText.trim().split('\n').pop() || 'Claude exited with code ' + code).slice(0, 300)));
      child.stdin.end(prompt);
    });
  },
};
