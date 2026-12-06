# Forge async events: delivery latency repro

A minimal Forge app that measures how long the [Async Events API](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/)
takes to deliver an event: the time from `Queue.push()` to the consumer function starting.

## The problem

We run a long task in an async events consumer: an LLM generation started from a Custom UI
resolver, as Atlassian's guide to
[long-running LLM processes](https://developer.atlassian.com/platform/forge/llm-long-running-process-with-forge-realtime/)
recommends. The user waits while the event is delivered. Delivery time swings from under a
second to over a minute, with no change on our side:

| When (UTC) | What | `Queue.push()` to consumer start |
|---|---|---|
| 4 Dec 2026, 23:13 to 23:43 | 13 jobs in our app | 2 to 69 s |
| 5 Dec 2026, 09:10 to 09:22 | 26 test events in our app | 21 to 36 s, every event |
| 5 Dec 2026, 11:49 to 11:51 | 16 test events and 1 job in our app | about 1 s |
| 5 Dec 2026, 12:26 | 24 events, this app | 0.4 to 0.9 s, 2.9 s on a cold start |

When delivery is slow, it is slow for every event, on warm instances, with or without a
concurrency key. A `delayInSeconds` of 20 did not make delivery any later: every event was
held 20 to 36 s anyway. The docs give no figure for delivery latency.

This app samples delivery every hour, so its report shows when it is slow. Run it for a day.

## What it rules out

Each run is a chain of events, one in flight at a time. Each consumer run records its sample
and pushes the next event. The events take four kinds in turn:

| Queue | Consumer function | Concurrency key |
|---|---|---|
| `latency-900s` | `timeoutSeconds: 900` | `{key: 'latency', limit: 3}` |
| `latency-55s` | default timeout | `{key: 'latency', limit: 3}` |
| `latency-900s` | `timeoutSeconds: 900` | none |
| `latency-55s` | default timeout | none |

So a slow sample cannot be explained by:

- **the concurrency key or its limit:** half the events have none, and only one is ever in flight
- **long-running functions:** the same handler consumes both queues, with and without `timeoutSeconds: 900`
- **cold starts:** each sample says whether it ran on a new instance (`coldInstance`)
- **rate limits:** one event at a time, far below 500 events per minute
- **the push call:** each sample records how long `push()` took (`nextPushMs`)
- **the app's code:** the consumer does nothing before it reads the clock

## Run it

```sh
git clone https://github.com/jgraph/forge-queue-latency-repro
cd forge-queue-latency-repro
npm install
forge register
forge deploy -e development
forge install -e development --product confluence --site <your-site>.atlassian.net
forge webtrigger create -e development --product confluence --site <your-site>.atlassian.net -f latency-webtrigger
```

The app needs only `storage:app` and calls no product API; we install it in Confluence.

With the web trigger URL:

```sh
curl -X POST "$URL?events=24"     # start a run of 24 events (up to 100); ?delay=20 adds delayInSeconds
curl "$URL?run=<run>"             # one run, with every sample
curl "$URL"                       # every run of the last 7 days, the hourly ones included
```

Or read the log: `forge logs -e development | grep latency`.

## What you get

One sample (`waitMs` is from the push call to the consumer starting, less any `delayInSeconds`):

```json
{
  "i": 4,
  "queue": "latency-900s",
  "concurrency": true,
  "delaySeconds": 0,
  "pushedAt": "2026-12-05T12:26:58.910Z",
  "startedAt": "2026-12-05T12:26:59.717Z",
  "waitMs": 807,
  "coldInstance": false,
  "instanceRuns": 3,
  "instanceAgeMs": 4280,
  "retryCount": 0,
  "nextPushMs": 215
}
```

A run's summary (5 Dec 2026, 12:26 UTC, a fast hour):

```json
{
  "run": "2026-12-05T12-26-52-196Z",
  "samples": 24,
  "wait": {"count": 24, "minSeconds": 0.4, "medianSeconds": 0.7, "maxSeconds": 2.9},
  "waitOnWarmInstances": {"count": 22, "minSeconds": 0.4, "medianSeconds": 0.7, "maxSeconds": 0.9},
  "waitByKind": {
    "latency-900s with concurrency key": {"count": 6, "minSeconds": 0.5, "medianSeconds": 0.8, "maxSeconds": 2.9},
    "latency-55s with concurrency key": {"count": 6, "minSeconds": 0.7, "medianSeconds": 0.7, "maxSeconds": 1.8},
    "latency-900s without concurrency key": {"count": 6, "minSeconds": 0.5, "medianSeconds": 0.7, "maxSeconds": 0.9},
    "latency-55s without concurrency key": {"count": 6, "minSeconds": 0.4, "medianSeconds": 0.7, "maxSeconds": 0.8}
  },
  "pushCall": {"count": 23, "minSeconds": 0.2, "medianSeconds": 0.2, "maxSeconds": 0.5},
  "coldStarts": 2
}
```

## What we expect

Delivery within a second or two at all times, as in the fast hours, or a documented upper
bound we can design for. A user who waits for a pushed event should not wait 30 to 70 seconds
before the work starts.

## Notes

- `pushedAt` and `startedAt` are read on different function instances. Their clocks agree
  to within milliseconds, far below the delays measured.
- Samples and summaries are kept in Forge storage for 7 days.
- The hourly run (`latency-hourly`) pushes 8 events, about 200 short invocations a day.

## Also in this repository: Forge LLM call speed

[`llm-speed/`](llm-speed/) compares the speed of Forge LLM calls with the same Claude
models on Amazon Bedrock and the Anthropic API. Forge LLM writes as fast as both and adds
about 0.4 s per call, so the waiting before a consumer starts, measured above, is the larger
delay.
