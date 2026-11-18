// Groq chat client (OpenAI-compatible REST API). No SDK needed: Node 18+ has fetch.
//
// - Timeout on every call
// - On 429 (rate limit) or 5xx: waits as told by Groq (capped), then tries the fallback model
// - Throws LlmUnavailableError when nothing worked, so callers can use their non-AI fallback

require('dotenv').config({ quiet: true });

const API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const PRIMARY_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const FALLBACK_MODEL = process.env.GROQ_FALLBACK_MODEL || 'openai/gpt-oss-20b';
const TIMEOUT_MS = parseInt(process.env.GROQ_TIMEOUT_MS, 10) || 15000;
const MAX_WAIT_MS = 8000; // never block a request longer than this waiting for a rate limit

class LlmUnavailableError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'LlmUnavailableError';
    this.cause = cause;
  }
}

const isConfigured = () => Boolean(process.env.GROQ_API_KEY);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Groq sends retry-after (seconds) and x-ratelimit-reset-* like "2.5s" or "1m3s"
const parseWaitMs = (headers) => {
  const retryAfter = parseFloat(headers.get('retry-after'));
  if (!Number.isNaN(retryAfter)) return retryAfter * 1000;
  const reset = headers.get('x-ratelimit-reset-tokens') || headers.get('x-ratelimit-reset-requests');
  if (!reset) return 2000;
  const m = /(?:(\d+)m)?(?:([\d.]+)s)?/.exec(reset);
  return ((parseInt(m[1] || '0', 10) * 60) + parseFloat(m[2] || '0')) * 1000 || 2000;
};

const callOnce = async (model, { messages, json, maxTokens, temperature }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const body = {
      model,
      messages,
      temperature,
      max_completion_tokens: maxTokens,
    };
    if (model.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low';
    if (json) body.response_format = { type: 'json_object' };

    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Groq ${res.status}: ${text.slice(0, 200)}`);
      err.status = res.status;
      err.waitMs = parseWaitMs(res.headers);
      throw err;
    }
    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('Groq returned an empty answer');
    return { content, model, usage: data.usage };
  } finally {
    clearTimeout(timer);
  }
};

const retryable = (err) => err.name === 'AbortError' || err.status === 429 || (err.status >= 500 && err.status < 600);

/**
 * Chat completion with retry + fallback model.
 * @returns {Promise<{content: string, model: string, usage: object}>}
 */
const chat = async ({ messages, json = false, maxTokens = 500, temperature = 0 }) => {
  if (!isConfigured()) throw new LlmUnavailableError('GROQ_API_KEY is not set');

  const attempts = [PRIMARY_MODEL, FALLBACK_MODEL].filter((m, i, a) => m && a.indexOf(m) === i);
  let lastErr;
  for (const model of attempts) {
    try {
      return await callOnce(model, { messages, json, maxTokens, temperature });
    } catch (err) {
      lastErr = err;
      if (!retryable(err)) break; // bad request / auth: another model will not help
      // rate limited: wait once (if short enough) and retry the same model, then move on
      if (err.status === 429 && err.waitMs && err.waitMs <= MAX_WAIT_MS) {
        await sleep(err.waitMs);
        try {
          return await callOnce(model, { messages, json, maxTokens, temperature });
        } catch (err2) {
          lastErr = err2;
        }
      }
    }
  }
  throw new LlmUnavailableError(`AI unavailable: ${lastErr?.message || 'unknown error'}`, lastErr);
};

/** chat() + JSON.parse, with one clear error if the model did not return JSON */
const chatJson = async (options) => {
  const result = await chat({ ...options, json: true });
  try {
    return { ...result, data: JSON.parse(result.content) };
  } catch {
    throw new LlmUnavailableError('AI returned invalid JSON');
  }
};

module.exports = { chat, chatJson, isConfigured, LlmUnavailableError, PRIMARY_MODEL, FALLBACK_MODEL };
