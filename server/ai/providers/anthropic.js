// Claude through the Anthropic API. Key from the environment, or from the Mac keychain in the desktop app.
import Anthropic from '@anthropic-ai/sdk';
import {AIError} from '../index.js';

const key = ctx => ctx.getApiKey() || ctx.env.ANTHROPIC_API_KEY || null;
const model = ctx => ctx.env.FOLIO_MODEL || 'claude-opus-5-5';

export default {
  id: 'anthropic',
  label: 'Claude API',
  tools: true,
  available: ctx => !!key(ctx),
  model,
  credential: ctx => ctx.mode === 'desktop' ? 'the Mac keychain' : 'the server',

  async run({system, messages, tools}, onText, signal, ctx) {
    const client = new Anthropic({apiKey: key(ctx), ...(ctx.env.ANTHROPIC_BASE_URL ? {baseURL: ctx.env.ANTHROPIC_BASE_URL} : {})});
    const params = {model: model(ctx), max_tokens: +ctx.env.FOLIO_AI_MAX_TOKENS || 32000, system, messages, ...(tools.length ? {tools} : {})};
    try {
      // If a safety classifier declines a request, let the API retry it on its default fallback model.
      const stream = ctx.env.FOLIO_AI_FALLBACKS === 'off'
        ? client.messages.stream(params, {signal})
        : client.beta.messages.stream({...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'}, {signal});
      for await (const ev of stream) if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') onText(ev.delta.text);
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw new AIError('refused', 'Claude declined this request.');
      return {content: msg.content, stop_reason: msg.stop_reason};
    } catch (e) {
      if (e instanceof AIError) throw e;
      // Most specific first.
      if (e instanceof Anthropic.APIUserAbortError) throw new AIError('aborted', 'Stopped.');
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AIError('not_granted', 'The Claude API key was rejected.');
      if (e instanceof Anthropic.RateLimitError) throw new AIError('rate_limited', 'Claude is busy. Try again in a minute.');
      if (e instanceof Anthropic.BadRequestError) {console.error('[ai] bad request:', e.message); throw new AIError('bad_request', 'Claude could not process this request.')}
      if (e instanceof Anthropic.APIConnectionError) throw new AIError('offline', 'Could not reach Claude. Check the connection.');
      throw e;
    }
  },
};
