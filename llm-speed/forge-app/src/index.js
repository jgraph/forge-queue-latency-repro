/**
 * Forge side of the LLM speed test (../README.md).
 *
 * start (web trigger): POST the job list from ../run.mjs; it is queued and the
 * consumer runs one job (a round of one model over all prompts) per event, then
 * queues the rest, so the calls run one after another like the direct ones and
 * stay under the per-installation token rate. GET ?list=1 returns the models
 * Forge LLM offers.
 *
 * bench (queue consumer, 900 s): times each call inside the function and logs
 * one "BENCH {...}" line, which run.mjs reads back with `forge logs`.
 */
import { __getRuntime } from '@forge/api';
import { Queue } from '@forge/events';
import { list } from '@forge/llm';

const queue = new Queue({ key: 'llm-bench' });
const MAX_CALLS = 120;

function reply(status, body) {
  return { statusCode: status, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(body) };
}

export async function start(request) {
  const query = request.queryParameters || {};

  if (query.list) {
    return reply(200, await list());
  }

  let plan;

  try {
    plan = JSON.parse(request.body || '{}');
  } catch (e) {
    return reply(400, { error: 'Body is not JSON' });
  }

  const jobs = Array.isArray(plan.jobs) ? plan.jobs : [];
  const calls = jobs.reduce((n, j) => n + ((j.prompts && j.prompts.length) || 0), 0);

  if (!plan.runId || !jobs.length || calls > MAX_CALLS) {
    return reply(400, { error: 'Need runId and 1 to ' + MAX_CALLS + ' calls', calls });
  }

  await queue.push({ body: { runId: plan.runId, maxTokens: plan.maxTokens, jobs } });
  return reply(200, { queued: jobs.length, calls });
}

/**
 * The request chat() in @forge/llm 1.1.0 sends (llm-api.js and llm-client.js),
 * made here so the response headers can be read: forge-proxy-upstream-latency
 * is the time after the Forge proxy.
 */
async function forgeChat(prompt) {
  const { model, ...request } = prompt;
  const runtime = __getRuntime();
  const tracing = (runtime && runtime.tracing) || {};
  const res = await global.__forge_fetch__({ type: 'llm', model }, 'https://llm/' + encodeURIComponent(model), {
    method: 'POST',
    body: JSON.stringify({ ...request, stream: false }),
    headers: { 'Content-Type': 'application/json', 'x-b3-traceid': tracing.traceId, 'x-b3-spanid': tracing.spanId }
  });
  const text = await res.text();
  let json = null;

  try {
    json = JSON.parse(text);
  } catch (e) {
    // An error body that is not JSON
  }

  return { status: res.status, upstream: res.headers.get('forge-proxy-upstream-latency'),
    region: res.headers.get('atl-paas-sp-origin-region'), json, text, traceId: tracing.traceId };
}

export async function bench(event) {
  const body = (event && event.body) || event || {};
  const [job, ...rest] = body.jobs || [];

  if (!job) {
    return;
  }

  for (const p of job.prompts) {
    const line = { runId: body.runId, path: 'forge', round: job.round, model: job.model, prompt: p.key };
    const t0 = Date.now();

    try {
      const resp = await forgeChat({
        model: job.forgeId,
        messages: [
          { role: 'system', content: [{ type: 'text', text: p.system }] },
          { role: 'user', content: [{ type: 'text', text: p.user }] }
        ],
        max_completion_tokens: body.maxTokens
      });
      line.ms = Date.now() - t0;
      line.upstreamMs = resp.upstream != null ? Number(resp.upstream) : null;
      line.region = resp.region;
      line.traceId = resp.traceId;

      if (resp.status !== 200) {
        throw new Error('HTTP ' + resp.status + ' ' + resp.text.slice(0, 300));
      }

      const choice = (resp.json.choices && resp.json.choices[0]) || {};
      const content = choice.message && choice.message.content;
      const text = Array.isArray(content) ? content.map(b => b.text || '').join('') : String(content || '');
      Object.assign(line, { in: resp.json.usage && resp.json.usage.input_tokens,
        out: resp.json.usage && resp.json.usage.output_tokens, textChars: text.length, stop: choice.finish_reason });
    } catch (e) {
      line.ms = line.ms || Date.now() - t0;
      line.error = String((e && e.message) || e).slice(0, 300);
    }

    console.log('BENCH ' + JSON.stringify(line));
  }

  if (rest.length) {
    await queue.push({ body: { ...body, jobs: rest } });
  }
}
