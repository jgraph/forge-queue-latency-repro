// Measures how long Forge's Async Events API takes to deliver a pushed event to its
// consumer: the time from Queue.push to the consumer function starting.
//
// A run is a chain of events, one in flight at a time: each consumer run records its
// sample and pushes the next event, so neither the concurrency limit nor the 500 events
// per minute limit can delay anything. The events take four kinds in turn, to separate
// the effects that could explain a wait:
//
//   queue latency-900s, with a concurrency key    (consumer function: timeoutSeconds 900)
//   queue latency-55s,  with a concurrency key    (consumer function: default timeout)
//   queue latency-900s, without a concurrency key
//   queue latency-55s,  without a concurrency key
//
// Every sample also says whether it ran on a new instance (cold start) and how long the
// push call itself took. Runs start from the web trigger (POST) and every hour from the
// scheduled trigger; the web trigger (GET) reports them as JSON.
import { Queue } from '@forge/events';
import { kvs, WhereConditions } from '@forge/kvs';

const MODES = [
	{queue: 'latency-900s', concurrency: true},
	{queue: 'latency-55s', concurrency: true},
	{queue: 'latency-900s', concurrency: false},
	{queue: 'latency-55s', concurrency: false}
];

const CONCURRENCY = {key: 'latency', limit: 3};

// Samples and run summaries are kept a week
const TTL = {value: 7, unit: 'DAYS'};

const DEFAULT_EVENTS = 24;
const HOURLY_EVENTS = 8;
const MAX_EVENTS = 100;

// When this instance loaded the module, and how many events it has consumed
const LOADED_AT = Date.now();
let instanceRuns = 0;

const queues = {};

function getQueue(key)
{
	return queues[key] || (queues[key] = new Queue({key}));
}

/** Pushes event i of the run and resolves to the milliseconds the push call took. */
async function pushEvent(run, i, n, delay)
{
	const mode = MODES[i % MODES.length];
	const event = {body: {run, i, n, delay, pushedAt: Date.now()}};

	if (mode.concurrency)
	{
		event.concurrency = CONCURRENCY;
	}

	if (delay > 0)
	{
		event.delayInSeconds = delay;
	}

	const t0 = Date.now();
	await getQueue(mode.queue).push([event]);

	return Date.now() - t0;
}

async function startRun(n, delay, source)
{
	const run = new Date().toISOString().replace(/[:.]/g, '-');
	await kvs.set('run:' + run, {run, n, delay, source, startedAt: new Date().toISOString()}, {ttl: TTL});
	const firstPushMs = await pushEvent(run, 0, n, delay);
	console.log('latency run started ' + JSON.stringify({run, n, delay, source, firstPushMs}));

	return {run, n, delay, firstPushMs};
}

async function getAll(prefix)
{
	const values = [];
	let cursor;

	do
	{
		let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);

		if (cursor)
		{
			query = query.cursor(cursor);
		}

		const page = await query.getMany();
		values.push(...page.results.map(r => r.value));
		cursor = page.nextCursor;
	}
	while (cursor);

	return values;
}

function stats(values)
{
	if (values.length == 0)
	{
		return null;
	}

	const s = values.slice().sort((a, b) => a - b);
	const seconds = (ms) => Math.round(ms / 100) / 10;

	return {count: s.length, minSeconds: seconds(s[0]), medianSeconds: seconds(s[Math.floor((s.length - 1) / 2)]),
		maxSeconds: seconds(s[s.length - 1])};
}

function summarize(meta, samples)
{
	const byMode = {};

	for (const mode of MODES)
	{
		const name = mode.queue + (mode.concurrency ? ' with concurrency key' : ' without concurrency key');
		byMode[name] = stats(samples.filter(s => s.queue == mode.queue && s.concurrency == mode.concurrency).map(s => s.waitMs));
	}

	return Object.assign({}, meta, {
		samples: samples.length,
		wait: stats(samples.map(s => s.waitMs)),
		waitOnWarmInstances: stats(samples.filter(s => !s.coldInstance).map(s => s.waitMs)),
		waitByKind: byMode,
		pushCall: stats(samples.filter(s => s.nextPushMs != null).map(s => s.nextPushMs)),
		coldStarts: samples.filter(s => s.coldInstance).length
	});
}

/** The consumer of both queues (manifest: functions fn-900s and fn-55s). */
export async function consume(event)
{
	const startedAt = Date.now();
	const runs = ++instanceRuns;
	const {run, i, n, delay, pushedAt} = event.body;
	const mode = MODES[i % MODES.length];
	const sample = {i, queue: mode.queue, concurrency: mode.concurrency, delaySeconds: delay,
		pushedAt: new Date(pushedAt).toISOString(), startedAt: new Date(startedAt).toISOString(),
		// From the push call to this function starting, less any delayInSeconds asked for
		waitMs: startedAt - pushedAt - delay * 1000,
		coldInstance: runs == 1, instanceRuns: runs, instanceAgeMs: startedAt - LOADED_AT,
		retryCount: event.retryContext?.retryCount || 0};

	if (i + 1 < n)
	{
		sample.nextPushMs = await pushEvent(run, i + 1, n, delay);
	}

	console.log('latency sample ' + JSON.stringify(Object.assign({run}, sample)));
	await kvs.set('sample:' + run + ':' + String(i).padStart(3, '0'), sample, {ttl: TTL});

	// The last event of the run keeps its summary
	if (i + 1 >= n)
	{
		const meta = await kvs.get('run:' + run);
		const summary = summarize(meta, await getAll('sample:' + run + ':'));
		await kvs.set('summary:' + run, summary, {ttl: TTL});
		console.log('latency run done ' + JSON.stringify(summary));
	}
}

/** Every hour: a short run, so the report shows how delivery changes over the day. */
export async function hourly()
{
	await startRun(HOURLY_EVENTS, 0, 'hourly');
}

function json(statusCode, value)
{
	return {statusCode, headers: {'Content-Type': ['application/json']}, body: JSON.stringify(value, null, 2)};
}

/**
 * The web trigger. POST starts a run (?events=24, ?delay=0 for delayInSeconds); GET lists
 * the summaries of the runs of the last week, newest first, and GET ?run=<id> gives one
 * run with its samples.
 */
export async function trigger(request)
{
	const param = (name) => request?.queryParameters?.[name]?.[0];

	try
	{
		if (request?.method == 'POST')
		{
			const n = Math.min(MAX_EVENTS, Math.max(1, parseInt(param('events') || DEFAULT_EVENTS, 10) || DEFAULT_EVENTS));
			const delay = Math.min(900, Math.max(0, parseInt(param('delay') || 0, 10) || 0));
			const started = await startRun(n, delay, 'web trigger');

			return json(202, Object.assign(started, {report: 'GET this URL with ?run=' + started.run}));
		}

		const run = param('run');

		if (run)
		{
			const meta = await kvs.get('run:' + run);

			if (meta == null)
			{
				return json(404, {error: 'No such run'});
			}

			const samples = await getAll('sample:' + run + ':');

			return json(200, Object.assign(summarize(meta, samples), {complete: samples.length >= meta.n, events: samples}));
		}

		const summaries = (await getAll('summary:')).sort((a, b) => (a.run < b.run) ? 1 : -1);

		return json(200, {runs: summaries.map(s => ({run: s.run, source: s.source, events: s.samples,
			delaySeconds: s.delay, wait: s.wait, waitByKind: s.waitByKind, pushCall: s.pushCall, coldStarts: s.coldStarts}))});
	}
	catch (e)
	{
		console.error('latency trigger failed: ' + e);
		return json(500, {error: String(e && e.message || e)});
	}
}
