# Forge LLM: call speed against direct Claude calls

This test sends the same prompts to the same Claude models in three ways, at the same
time, and compares how long each call takes:

- **forge:** [Forge LLM](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api/),
  called from a small Forge app (`forge-app/`) in a 900 s async events consumer. Each call
  is timed inside the function.
- **bedrock:** Claude on Amazon Bedrock in eu-central-1 with the EU inference profiles,
  using plain InvokeModel calls.
- **anthropic:** the Anthropic API.

## Result

**Forge LLM writes as fast as Bedrock and the Anthropic API on the same model. It adds
about 0.4 s to each call.** How long a call takes depends on how many tokens the model
writes and how fast that model writes them, whichever way it is called.

Runs of 2 December 2026, 3 rounds each. The figures are medians: time for the whole call,
and output tokens per second.

| Model | Prompt | forge | bedrock | anthropic | forge tok/s | bedrock tok/s | anthropic tok/s |
|---|---|---|---|---|---|---|---|
| Haiku 5.5 | one-word reply | 1.0 s | 0.6 s | 0.6 s | | | |
| Haiku 5.5 | Mermaid flowchart | 2.8 s | 2.3 s | 2.1 s | 178 | 215 | 207 |
| Haiku 5.5 | draw.io XML flowchart | 20.4 s | 21.7 s | 16.4 s | 274 | 293 | 283 |
| Opus 5.5 | one-word reply | 1.2 s | 0.8 s | 0.6 s | | | |
| Opus 5.5 | Mermaid flowchart | 6.4 s | 7.0 s | 7.2 s | 104 | 113 | 119 |
| Opus 5.5 | draw.io XML flowchart | 32.6 s | 32.0 s | 34.1 s | 148 | 150 | 151 |
| Haiku 4.5 | draw.io XML flowchart | 9.2 s | 10.6 s | 24.2 s | 322 | 353 | 141 |
| Sonnet 5 | draw.io XML flowchart | 27.3 s | 27.7 s | 32.3 s | 157 | 157 | 139 |
| Opus 5 | draw.io XML flowchart | 79.7 s | 71.5 s | 56.9 s | 111 | 111 | 106 |

- **Where the extra time goes:** every Forge LLM response has a
  `forge-proxy-upstream-latency` header. The call time minus that header was 14 to 30 ms
  (median per run), so the Forge proxy itself adds almost nothing. The rest of the extra
  0.3 to 0.8 s on a one-word reply is behind the proxy. The origin region was eu-west-2.
- **Differences in time come from differences in length:** for example, Opus 5 wrote
  8,943 tokens of XML on Forge and 5,914 on the Anthropic API, at about the same speed.
- **One stall:** one Haiku 4.5 one-word call (run `2026-12-02T16-13-35-536Z`, round 3)
  waited 15.5 s upstream. No other call stalled, and no call failed.

The full tables, with token counts and the ratio per path, are in `results/<run>/summary.md`,
with one line per call in `results.jsonl`:

| Run | Models | Paths |
|---|---|---|
| `2026-12-01T23-46-53-945Z` | Haiku 4.5, Sonnet 5, Opus 5, 1 round | forge |
| `2026-12-02T07-19-56-808Z` | Haiku 4.5, Sonnet 5, Opus 5 | forge |
| `2026-12-02T16-13-35-536Z` | Haiku 4.5, Sonnet 5, Opus 5 | forge, bedrock, anthropic |
| `2026-12-02T17-07-24-141Z` | Haiku 5.5, Opus 5.5 | forge, bedrock, anthropic |

The prompts are in `plan.mjs`:

- a one-word reply;
- "create a Flowchart of hiring a good chef" as Mermaid;
- the same flowchart as draw.io XML.

## What it does not measure

- **The hop to the Forge function:** the forge times start inside the Forge function, so
  the time from a Custom UI resolver to the function is not included. Delivery of async
  events can add far more than that; see the [main README](../README.md).
- **Effort and thinking settings:** Forge LLM accepts `output_config` (effort) and
  `thinking` but ignores them, even with nonsense values. Every call here uses the
  model's defaults.
- **Prompt caching:** Forge LLM has no prompt caching. These prompts are short, so it
  makes no difference here.

## Run it

You need the Forge CLI logged in, admin rights on a Confluence Cloud site, and keys for
the direct paths. A path without a key is skipped.

```sh
cd llm-speed
npm install
cd forge-app && npm install && forge register && cd ..
node run.mjs --dry-run
BEDROCK_API_KEY=... ANTHROPIC_API_KEY=... node run.mjs --site <your-site>.atlassian.net
```

The script deploys the app to its development environment, installs it on the site, runs
the calls on all paths at the same time, reads the Forge timings back from `forge logs`,
and uninstalls the app.

- **Keys:** `BEDROCK_API_KEY` is a Bedrock API key, which you can create in the Bedrock
  console. Keys come from the environment, or from a `KEY=value` file passed with
  `--dev-vars`. They are never printed.
- **Options:**
  - `--models "Haiku 5.5,Opus 5.5"` (default: all six in `plan.mjs`)
  - `--rounds <n>` (default 3)
  - `--skip forge|bedrock|anthropic`
  - `--keep-installed`
  - `--wait-min <minutes>`: how long to wait for the Forge results, default 60
  - `--summarize results/<run>`: prints a run's summary again
- **Security:** while the app is installed, anyone who has its web trigger URL can start
  Forge LLM calls on your site. Leave the uninstall on.
