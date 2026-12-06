# Forge LLM speed against our own Claude calls

Run 2026-12-01T23-46-53-945Z, 1 rounds. Median per path: time for the whole call, output tokens, output tokens per second.
- forge: Forge LLM from the llm-latency-test app on a Confluence Cloud test site

| Model | Prompt | forge time | forge tokens | forge tok/s |
| --- | --- | --- | --- | --- |
| Haiku 4.5 | short | 1.3 s | 4 | 3 |
| Haiku 4.5 | mermaid | 2.5 s | 347 | 137 |
| Haiku 4.5 | xml | 9.7 s | 2952 | 305 |
| Sonnet 5 | short | 1.1 s | 4 | 4 |
| Sonnet 5 | mermaid | 5.9 s | 582 | 99 |
| Sonnet 5 | xml | 26.7 s | 4196 | 157 |
| Opus 5 | short | 1.0 s | 4 | 4 |
| Opus 5 | mermaid | 9.3 s | 768 | 82 |
| Opus 5 | xml | 82.6 s | 8865 | 107 |

Forge proxy time (call time minus forge-proxy-upstream-latency): median 30 ms over 9 calls. Origin region eu-west-2.

Direct paths are timed from the machine running run.mjs; the forge path inside the Forge function, so the editor-to-resolver hop of the app is not in it.
