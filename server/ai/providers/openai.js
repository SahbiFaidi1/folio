// Any service that speaks the OpenAI chat-completions format: OpenAI itself, OpenRouter, Groq, Mistral,
// Together, Azure-style gateways, and local servers such as Ollama, LM Studio or vLLM.
// Plain fetch, no SDK. Set FOLIO_AI_BASE_URL, FOLIO_MODEL and (unless the server is local and open) FOLIO_AI_KEY.
import {AIError} from '../index.js';

const base = ctx => (ctx.env.FOLIO_AI_BASE_URL || (ctx.env.OPENAI_API_KEY ? 'https://api.openai.com/v1' : '')).replace(/\/+$/, '');
const key = ctx => ctx.env.FOLIO_AI_KEY || ctx.env.OPENAI_API_KEY || '';
const model = ctx => ctx.env.FOLIO_MODEL || '';
const name = ctx => ctx.env.FOLIO_AI_LABEL || (() => {try {return new URL(base(ctx)).hostname} catch {return 'AI service'}})();

// The app speaks one message format (text, tool_use and tool_result blocks). Translate it on the way out…
function toChat(system, messages) {
  const out = [{role: 'system', content: system}];
  for (const m of messages) {
    const blocks = typeof m.content === 'string' ? [{type: 'text', text: m.content}] : m.content;
    const text = blocks.filter(b => b.type === 'text').map(b => b.text).join('\n');
    if (m.role === 'assistant') {
      const calls = blocks.filter(b => b.type === 'tool_use').map(b => ({id: b.id, type: 'function', function: {name: b.name, arguments: JSON.stringify(b.input ?? {})}}));
      out.push({role: 'assistant', content: text || null, ...(calls.length ? {tool_calls: calls} : {})});
    } else {
      for (const b of blocks.filter(b => b.type === 'tool_result')) out.push({role: 'tool', tool_call_id: b.tool_use_id, content: typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')});
      if (text) out.push({role: 'user', content: text});
    }
  }
  return out;
}

export default {
  id: 'openai',
  get label() {return 'OpenAI-compatible service'},
  tools: true,
  available: ctx => !!base(ctx) && !!model(ctx),
  model: ctx => `${model(ctx)} via ${name(ctx)}`,
  credential: () => 'the server',

  async run({system, messages, tools}, onText, signal, ctx) {
    const body = {model: model(ctx), stream: true, messages: toChat(system, messages)};
    if (tools.length) body.tools = tools.map(t => ({type: 'function', function: {name: t.name, description: t.description, parameters: t.input_schema}}));
    if (+ctx.env.FOLIO_AI_MAX_TOKENS) body.max_tokens = +ctx.env.FOLIO_AI_MAX_TOKENS;
    let r;
    try {
      r = await fetch(base(ctx) + '/chat/completions', {method: 'POST', signal, headers: {'Content-Type': 'application/json', Accept: 'text/event-stream', ...(key(ctx) ? {Authorization: 'Bearer ' + key(ctx)} : {})}, body: JSON.stringify(body)});
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      throw new AIError('offline', `Could not reach ${name(ctx)}. Check the address and the connection.`);
    }
    if (!r.ok) {
      const detail = (await r.text().catch(() => '')).slice(0, 500); console.error('[ai] openai', r.status, detail);
      if (r.status === 401 || r.status === 403) throw new AIError('not_granted', `${name(ctx)} rejected the API key.`);
      if (r.status === 429) throw new AIError('rate_limited', `${name(ctx)} is busy or over its limit. Try again in a minute.`);
      if (r.status === 404) throw new AIError('bad_request', `${name(ctx)} does not know the model "${model(ctx)}" or the address is wrong.`);
      if (r.status >= 400 && r.status < 500) throw new AIError('bad_request', `${name(ctx)} could not process this request.`);
      throw new AIError('failed', `${name(ctx)} had a problem. Try again.`);
    }
    // …and back on the way in: a stream of "data: {json}" lines carrying text pieces and tool-call fragments.
    let text = '', finish = null; const calls = [];
    const take = j => {
      const c = j.choices?.[0]; if (!c) return;
      if (c.finish_reason) finish = c.finish_reason;
      const d = c.delta || c.message || {};
      if (typeof d.content === 'string' && d.content) {text += d.content; onText(d.content)}
      for (const tc of d.tool_calls || []) {
        const at = calls[tc.index ?? 0] ||= {id: '', name: '', args: ''};
        if (tc.id) at.id = tc.id; if (tc.function?.name) at.name = tc.function.name; if (tc.function?.arguments) at.args += tc.function.arguments;
      }
    };
    const dec = new TextDecoder(); let buf = '';
    const line = l => {l = l.trim(); if (!l.startsWith('data:')) return; const s = l.slice(5).trim(); if (!s || s === '[DONE]') return; try {take(JSON.parse(s))} catch {}};
    if ((r.headers.get('content-type') || '').includes('json')) take(await r.json()); // a server that ignored stream:true
    else {for await (const chunk of r.body) {buf += dec.decode(chunk, {stream: true}); let i; while ((i = buf.indexOf('\n')) >= 0) {line(buf.slice(0, i)); buf = buf.slice(i + 1)}} line(buf)}
    if (finish === 'content_filter') throw new AIError('refused', 'The model declined this request.');
    const content = text ? [{type: 'text', text}] : [];
    calls.filter(Boolean).forEach((c, i) => {let input = {}; try {input = c.args ? JSON.parse(c.args) : {}} catch {} content.push({type: 'tool_use', id: c.id || 'call_' + i, name: c.name, input})});
    return {content, stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : finish === 'length' ? 'max_tokens' : 'end_turn'};
  },
};
