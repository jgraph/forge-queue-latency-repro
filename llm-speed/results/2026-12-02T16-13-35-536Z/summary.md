# Forge LLM speed against our own Claude calls

Run 2026-12-02T16-13-35-536Z, 3 rounds. Median per path: time for the whole call, output tokens, output tokens per second.
- forge: Forge LLM from the llm-latency-test app on a Confluence Cloud test site
- bedrock: InvokeModel with a Bedrock API key
- anthropic: Anthropic API (TypeScript SDK, streamed)

| Model | Prompt | forge time | forge tokens | forge tok/s | bedrock time | bedrock tokens | bedrock tok/s | anthropic time | anthropic tokens | anthropic tok/s | forge / bedrock | forge / anthropic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Haiku 4.5 | short | 1.3 s | 4 | 3 | 0.5 s | 4 | 8 | 0.6 s | 4 | 7 | 2.79x | 2.42x |
| Haiku 4.5 | mermaid | 2.3 s | 350 | 150 | 1.8 s | 353 | 196 | 3.4 s | 331 | 99 | 1.29x | 0.70x |
| Haiku 4.5 | xml | 9.2 s | 2755 | 322 | 10.6 s | 3818 | 353 | 24.2 s | 3407 | 141 | 0.87x | 0.38x |
| Sonnet 5 | short | 1.3 s | 4 | 3 | 1.0 s | 4 | 4 | 0.5 s | 4 | 8 | 1.29x | 2.53x |
| Sonnet 5 | mermaid | 4.9 s | 461 | 94 | 4.7 s | 475 | 100 | 5.3 s | 491 | 100 | 1.03x | 0.93x |
| Sonnet 5 | xml | 27.3 s | 4324 | 157 | 27.7 s | 4341 | 157 | 32.3 s | 4524 | 139 | 0.99x | 0.85x |
| Opus 5 | short | 1.1 s | 4 | 4 | 0.8 s | 4 | 5 | 1.5 s | 4 | 3 | 1.47x | 0.78x |
| Opus 5 | mermaid | 8.9 s | 729 | 82 | 9.9 s | 799 | 84 | 9.5 s | 671 | 78 | 0.90x | 0.94x |
| Opus 5 | xml | 79.7 s | 8943 | 111 | 71.5 s | 7981 | 111 | 56.9 s | 5914 | 106 | 1.11x | 1.40x |

Forge proxy time (call time minus forge-proxy-upstream-latency): median 19 ms over 27 calls. Origin region eu-west-2.

Direct paths are timed from the machine running run.mjs; the forge path inside the Forge function, so the editor-to-resolver hop of the app is not in it.
