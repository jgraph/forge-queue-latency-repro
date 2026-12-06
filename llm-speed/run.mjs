#!/usr/bin/env node
/**
 * Speed of Forge LLM calls against direct Claude calls, same models and
 * prompts (plan.mjs). See README.md.
 *
 *   node run.mjs --dry-run
 *   node run.mjs --site <your-site>.atlassian.net --dev-vars <file with the keys>
 *   node run.mjs --summarize results/<runId>
 *
 * Paths:
 *   forge      Forge LLM from the test app in forge-app/ (deployed to its
 *              development environment, installed on --site for the run, timed
 *              inside the Forge function)
 *   bedrock    Claude on Amazon Bedrock in eu-central-1 with the EU inference
 *              profiles, plain InvokeModel calls with BEDROCK_API_KEY (a Bedrock
 *              API key)
 *   anthropic  The Anthropic API (ANTHROPIC_API_KEY)
 *
 * The forge path runs while the direct paths run, so all see the same hour.
 * Keys come from the environment or from --dev-vars; they are never printed.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import Anthropic from '@anthropic-ai/sdk';

import { MODELS, PROMPTS, MAX_TOKENS, jobs as planJobs, pickModels } from './plan.mjs';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FORGE_DIR = path.join(HERE, 'forge-app');
const PATHS = ['forge', 'bedrock', 'anthropic'];
const CALL_TIMEOUT_MS = 600000;

// ── Arguments ────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const opts = { rounds: 3, skip: new Set(), forgeEnv: 'development', waitMin: 60 };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];

    if (a === '--site') opts.site = next();
    else if (a === '--rounds') opts.rounds = parseInt(next(), 10);
    else if (a === '--skip') opts.skip.add(next());
    else if (a === '--models') pickModels(next());
    else if (a === '--dev-vars') opts.devVars = next();
    else if (a === '--forge-env') opts.forgeEnv = next();
    else if (a === '--wait-min') opts.waitMin = parseInt(next(), 10);
    else if (a === '--keep-installed') opts.keepInstalled = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--summarize') opts.summarize = next();
    else throw new Error('Unknown argument: ' + a);
  }

  for (const s of opts.skip) {
    if (!PATHS.includes(s)) throw new Error('--skip takes ' + PATHS.join(', '));
  }

  if (!opts.skip.has('forge') && !opts.site && !opts.dryRun && !opts.summarize) {
    throw new Error('--site <site>.atlassian.net is needed for the forge path (or --skip forge)');
  }

  return opts;
}

/** KEY=value lines of a wrangler .dev.vars file. */
function readDevVars(file) {
  const vars = {};

  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);

    if (m) vars[m[1]] = m[2].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  }

  return vars;
}

// ── Direct paths ─────────────────────────────────────────────────────────────

function messagesBody(p) {
  return { system: p.system, messages: [{ role: 'user', content: p.user }], max_tokens: MAX_TOKENS };
}

function measure(msg, t0) {
  const text = (msg.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  return { ms: Date.now() - t0, in: msg.usage && msg.usage.input_tokens, out: msg.usage && msg.usage.output_tokens,
    textChars: text.length, stop: msg.stop_reason };
}

async function makeBedrock(keys, opts) {
  const host = 'https://bedrock-runtime.eu-central-1.amazonaws.com';

  if (keys.BEDROCK_API_KEY) {
    return {
      via: 'InvokeModel with a Bedrock API key',
      async call(model, p) {
        const t0 = Date.now();
        const url = host + '/model/' + encodeURIComponent(model.bedrock) + '/invoke';
        const payload = JSON.stringify({ anthropic_version: 'bedrock-2023-05-31', ...messagesBody(p) });
        return invokeModel(url, { 'Content-Type': 'application/json', Authorization: 'Bearer ' + keys.BEDROCK_API_KEY }, payload, t0);
      }
    };
  }

  return null;
}

async function invokeModel(url, headers, payload, t0) {
  const resp = await fetch(url, { method: 'POST', headers, body: payload, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  const text = await resp.text();

  if (!resp.ok) {
    throw new Error('HTTP ' + resp.status + ' ' + text.slice(0, 200));
  }

  return measure(JSON.parse(text), t0);
}

function makeAnthropic(keys) {
  if (!keys.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ apiKey: keys.ANTHROPIC_API_KEY, maxRetries: 0, timeout: CALL_TIMEOUT_MS });

  return {
    via: 'Anthropic API (TypeScript SDK, streamed)',
    async call(model, p) {
      const t0 = Date.now();
      const msg = await client.messages.stream({ model: model.anthropic, ...messagesBody(p) }).finalMessage();
      return measure(msg, t0);
    }
  };
}

// ── Forge path ───────────────────────────────────────────────────────────────

async function forge(args, extra = {}) {
  const { stdout, stderr } = await run('forge', args, { cwd: FORGE_DIR, maxBuffer: 64 << 20, ...extra });
  return stdout + stderr;
}

async function forgeSetup(opts) {
  if (!fs.existsSync(path.join(FORGE_DIR, 'node_modules'))) {
    console.log('forge: npm install');
    await run('npm', ['install', '--no-audit', '--no-fund'], { cwd: FORGE_DIR });
  }

  console.log('forge: deploying the test app to ' + opts.forgeEnv);
  await forge(['deploy', '-e', opts.forgeEnv, '--non-interactive']);
  console.log('forge: installing on ' + opts.site);

  try {
    await forge(['install', '-e', opts.forgeEnv, '-s', opts.site, '-p', 'confluence', '--non-interactive', '--confirm-scopes']);
  } catch (e) {
    const out = String(e.stdout || '') + String(e.stderr || '');

    if (!/already installed/i.test(out)) throw new Error('forge install failed: ' + out.slice(-400));
    console.log('forge: already installed');
  }

  const out = await forge(['webtrigger', 'create', '-e', opts.forgeEnv, '-s', opts.site, '-p', 'confluence', '-f', 'bench-trigger']);
  const url = (out.match(/https:\/\/\S+atlassian-dev\.net\/\S+/) || [])[0];

  if (!url) throw new Error('No web trigger URL in: ' + out.slice(-400));
  return url;
}

async function forgeTeardown(opts) {
  if (opts.keepInstalled) return;
  console.log('forge: uninstalling from ' + opts.site);

  try {
    await forge(['uninstall', '-e', opts.forgeEnv, '-s', opts.site, '-p', 'confluence']);
  } catch (e) {
    console.log('forge: uninstall failed, run `forge uninstall` in forge-app/: ' + String(e.message).slice(0, 200));
  }
}

/** The BENCH lines of this run in `forge logs`, until all are there or the wait ends. */
async function forgeCollect(opts, runId, expected) {
  const end = Date.now() + opts.waitMin * 60000;
  let lines = new Map();

  while (Date.now() < end) {
    await new Promise(r => setTimeout(r, 30000));

    try {
      const out = await forge(['logs', '-e', opts.forgeEnv, '-s', '3h', '-n', '1000']);

      for (const m of out.matchAll(/BENCH (\{.*\})/g)) {
        const r = JSON.parse(m[1]);
        if (r.runId === runId) lines.set([r.round, r.model, r.prompt].join('|'), r);
      }
    } catch (e) {
      console.log('forge: logs failed, retrying: ' + String(e.message).slice(0, 120));
    }

    if (lines.size >= expected) break;
  }

  if (lines.size < expected) console.log('forge: ' + lines.size + ' of ' + expected + ' results after ' + opts.waitMin + ' min');
  return [...lines.values()];
}

// ── Summary ──────────────────────────────────────────────────────────────────

function median(xs) {
  const s = xs.filter(x => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

function summarize(results, meta) {
  const out = [];
  const sec = ms => ms == null ? '' : (ms / 1000).toFixed(1) + ' s';
  const used = PATHS.filter(p => results.some(r => r.path === p));

  out.push('# Forge LLM speed against direct Claude calls', '');
  out.push('Run ' + meta.runId + ', ' + meta.rounds + ' rounds. Median per path: time for the whole call, output tokens, output tokens per second.');
  for (const p of used) if (meta.via && meta.via[p]) out.push('- ' + p + ': ' + meta.via[p]);
  out.push('', '| Model | Prompt | ' + used.map(p => p + ' time | ' + p + ' tokens | ' + p + ' tok/s').join(' | ') +
    (used.includes('forge') && used.length > 1 ? ' | forge / ' + used.filter(p => p !== 'forge').join(' | forge / ') : '') + ' |');
  out.push('|' + ' --- |'.repeat(2 + used.length * 3 + (used.includes('forge') && used.length > 1 ? used.length - 1 : 0)));

  for (const m of MODELS) {
    for (const p of PROMPTS) {
      const cells = [];
      const med = {};

      for (const path of used) {
        const ok = results.filter(r => r.path === path && r.model === m.name && r.prompt === p.key && !r.error);
        const ms = median(ok.map(r => r.ms));
        const tps = median(ok.filter(r => r.out).map(r => r.out / (r.ms / 1000)));
        med[path] = ms;
        cells.push(sec(ms), median(ok.map(r => r.out)) ?? '', tps == null ? '' : Math.round(tps));
      }

      if (used.includes('forge') && used.length > 1) {
        for (const path of used.filter(x => x !== 'forge')) {
          cells.push(med.forge && med[path] ? (med.forge / med[path]).toFixed(2) + 'x' : '');
        }
      }

      out.push('| ' + m.name + ' | ' + p.key + ' | ' + cells.join(' | ') + ' |');
    }
  }

  const forge = results.filter(r => r.path === 'forge' && !r.error && r.upstreamMs != null);

  if (forge.length) {
    const hop = median(forge.map(r => r.ms - r.upstreamMs));
    out.push('', 'Forge proxy time (call time minus forge-proxy-upstream-latency): median ' + Math.round(hop) + ' ms over ' + forge.length +
      ' calls. Origin region ' + [...new Set(forge.map(r => r.region))].join(', ') + '.');
  }

  const errors = results.filter(r => r.error);

  if (errors.length) {
    out.push('', 'Failed calls (left out of the medians):');
    for (const r of errors) out.push('- ' + [r.path, r.model, r.prompt, 'round ' + r.round].join(' / ') + ': ' + r.error.slice(0, 160));
  }

  out.push('', 'Direct paths are timed from the machine running run.mjs; the forge path inside the Forge function, so the ' +
    'editor-to-resolver hop of the app is not in it.');
  return out.join('\n') + '\n';
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.summarize) {
    const dir = path.resolve(opts.summarize);
    const results = fs.readFileSync(path.join(dir, 'results.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    const text = summarize(results, meta);
    fs.writeFileSync(path.join(dir, 'summary.md'), text);
    process.stdout.write(text);
    return;
  }

  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const jobs = planJobs(opts.rounds);
  const callsPerPath = jobs.length * PROMPTS.length;
  const keys = { ...process.env, ...(opts.devVars ? readDevVars(opts.devVars) : {}) };
  const direct = {};

  if (!opts.skip.has('bedrock')) direct.bedrock = await makeBedrock(keys, opts);
  if (!opts.skip.has('anthropic')) direct.anthropic = makeAnthropic(keys);

  for (const [p, client] of Object.entries(direct)) {
    if (!client) {
      console.log(p + ': no key, skipped (' + (p === 'bedrock' ? 'BEDROCK_API_KEY' : 'ANTHROPIC_API_KEY') + ')');
      delete direct[p];
    }
  }

  const paths = [...(opts.skip.has('forge') ? [] : ['forge']), ...Object.keys(direct)];
  console.log('Plan: ' + MODELS.map(m => m.name).join(', ') + ' x ' + PROMPTS.map(p => p.key).join(', ') + ' x ' +
    opts.rounds + ' rounds = ' + callsPerPath + ' calls on each of: ' + (paths.join(', ') || 'no path'));

  if (opts.dryRun || !paths.length) return;

  // Preflight: one tiny call per direct path and model. A path with a bad key or
  // model id is left out here, before the Forge app is deployed.
  const tiny = { key: 'preflight', system: 'Reply with only the word OK.', user: 'Ping' };

  for (const [p, client] of Object.entries(direct)) {
    try {
      for (const m of MODELS) {
        try {
          await client.call(m, tiny);
        } catch (e) {
          throw new Error(m.name + ': ' + String(e.message).slice(0, 300));
        }
      }
      console.log(p + ': preflight ok (' + client.via + ')');
    } catch (e) {
      console.log(p + ': preflight failed, left out. ' + e.message);
      delete direct[p];
      paths.splice(paths.indexOf(p), 1);
    }
  }

  if (!paths.length) throw new Error('No path left to test');

  const dir = path.join(HERE, 'results', runId);
  fs.mkdirSync(dir, { recursive: true });
  const meta = { runId, rounds: opts.rounds, site: opts.site || null, maxTokens: MAX_TOKENS,
    via: Object.fromEntries(Object.entries(direct).map(([p, c]) => [p, c.via])) };
  const results = [];
  const record = r => {
    results.push(r);
    fs.appendFileSync(path.join(dir, 'results.jsonl'), JSON.stringify(r) + '\n');
  };
  let forgeDone = Promise.resolve();

  try {
    if (paths.includes('forge')) {
      const url = await forgeSetup(opts);
      const listed = await (await fetch(url + '?list=1')).json();
      const models = Array.isArray(listed) ? listed : (Array.isArray(listed.models) ? listed.models : []);
      const ids = new Set(models.map(m => m.model || m.id || m.name));
      const missing = MODELS.filter(m => ids.size && !ids.has(m.forge)).map(m => m.forge);

      if (missing.length) console.log('forge: not in the model list: ' + missing.join(', '));
      meta.via.forge = 'Forge LLM from the llm-latency-test app on ' + opts.site;
      const started = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId, maxTokens: MAX_TOKENS, jobs }) });
      console.log('forge: started, ' + await started.text());
      forgeDone = forgeCollect(opts, runId, callsPerPath).then(lines => lines.forEach(record));
    }

    // Direct paths: the same order as the forge path, one call at a time.
    for (const job of jobs) {
      const model = MODELS.find(m => m.name === job.model);

      for (const p of PROMPTS) {
        for (const [name, client] of Object.entries(direct)) {
          const r = { runId, path: name, round: job.round, model: model.name, prompt: p.key };
          const t0 = Date.now();

          try {
            Object.assign(r, await client.call(model, p));
          } catch (e) {
            Object.assign(r, { ms: Date.now() - t0, error: String(e.message).slice(0, 300) });
          }

          record(r);
          console.log([name, 'round ' + r.round, r.model, r.prompt, r.error ? 'ERROR ' + r.error.slice(0, 100) : (r.ms / 1000).toFixed(1) + ' s, ' + r.out + ' tokens'].join('  '));
        }
      }
    }

    if (paths.includes('forge')) console.log('forge: waiting for its results in the logs');
    await forgeDone;
  } finally {
    if (paths.includes('forge')) await forgeTeardown(opts);
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  }

  const text = summarize(results, meta);
  fs.writeFileSync(path.join(dir, 'summary.md'), text);
  process.stdout.write('\n' + text + '\nResults: ' + dir + '\n');
}

main().catch(e => {
  console.error(e.message);
  process.exit(1);
});
