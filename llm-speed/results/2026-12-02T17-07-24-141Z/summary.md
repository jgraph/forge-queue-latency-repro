# Forge LLM speed against direct Claude calls

Run 2026-12-02T17-07-24-141Z, 3 rounds. Median per path: time for the whole call, output tokens, output tokens per second.
- forge: Forge LLM from the llm-latency-test app on a Confluence Cloud test site
- bedrock: InvokeModel with a Bedrock API key
- anthropic: Anthropic API (TypeScript SDK, streamed)

| Model | Prompt | forge time | forge tokens | forge tok/s | bedrock time | bedrock tokens | bedrock tok/s | anthropic time | anthropic tokens | anthropic tok/s | forge / bedrock | forge / anthropic |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Haiku 4.5 | short |  |  |  |  |  |  |  |  |  |  |  |
| Haiku 4.5 | mermaid |  |  |  |  |  |  |  |  |  |  |  |
| Haiku 4.5 | xml |  |  |  |  |  |  |  |  |  |  |  |
| Sonnet 5 | short |  |  |  |  |  |  |  |  |  |  |  |
| Sonnet 5 | mermaid |  |  |  |  |  |  |  |  |  |  |  |
| Sonnet 5 | xml |  |  |  |  |  |  |  |  |  |  |  |
| Opus 5 | short |  |  |  |  |  |  |  |  |  |  |  |
| Opus 5 | mermaid |  |  |  |  |  |  |  |  |  |  |  |
| Opus 5 | xml |  |  |  |  |  |  |  |  |  |  |  |
| Haiku 5.5 | short | 1.0 s | 4 | 4 | 0.6 s | 4 | 7 | 0.6 s | 4 | 7 | 1.72x | 1.85x |
| Haiku 5.5 | mermaid | 2.8 s | 504 | 178 | 2.3 s | 474 | 215 | 2.1 s | 434 | 207 | 1.26x | 1.34x |
| Haiku 5.5 | xml | 20.4 s | 5586 | 274 | 21.7 s | 6336 | 293 | 16.4 s | 4657 | 283 | 0.94x | 1.24x |
| Sonnet 5.5 | short |  |  |  |  |  |  |  |  |  |  |  |
| Sonnet 5.5 | mermaid |  |  |  |  |  |  |  |  |  |  |  |
| Sonnet 5.5 | xml |  |  |  |  |  |  |  |  |  |  |  |
| Opus 5.5 | short | 1.2 s | 4 | 3 | 0.8 s | 4 | 5 | 0.6 s | 4 | 6 | 1.45x | 1.94x |
| Opus 5.5 | mermaid | 6.4 s | 662 | 104 | 7.0 s | 797 | 113 | 7.2 s | 889 | 119 | 0.92x | 0.89x |
| Opus 5.5 | xml | 32.6 s | 4878 | 148 | 32.0 s | 4807 | 150 | 34.1 s | 5195 | 151 | 1.02x | 0.96x |

Forge proxy time (call time minus forge-proxy-upstream-latency): median 15 ms over 18 calls. Origin region eu-west-2.

Direct paths are timed from the machine running run.mjs; the forge path inside the Forge function, so the editor-to-resolver hop of the app is not in it.
