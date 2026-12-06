# Forge LLM speed against our own Claude calls

Run 2026-12-02T07-19-56-808Z, 3 rounds. Median per path: time for the whole call, output tokens, output tokens per second.
- forge: Forge LLM from the llm-latency-test app on a Confluence Cloud test site

| Model | Prompt | forge time | forge tokens | forge tok/s |
| --- | --- | --- | --- | --- |
| Haiku 4.5 | short | 1.3 s | 4 | 3 |
| Haiku 4.5 | mermaid | 2.5 s | 341 | 152 |
| Haiku 4.5 | xml | 10.7 s | 3594 | 335 |
| Sonnet 5 | short | 1.2 s | 4 | 3 |
| Sonnet 5 | mermaid | 4.9 s | 470 | 97 |
| Sonnet 5 | xml | 27.4 s | 4224 | 155 |
| Opus 5 | short | 1.0 s | 4 | 4 |
| Opus 5 | mermaid | 8.4 s | 683 | 81 |
| Opus 5 | xml | 80.9 s | 8934 | 110 |

Forge proxy time (call time minus forge-proxy-upstream-latency): median 14 ms over 27 calls. Origin region eu-west-2.

Direct paths are timed from the machine running run.mjs; the forge path inside the Forge function, so the editor-to-resolver hop of the app is not in it.
