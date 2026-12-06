/**
 * What the speed test sends: the same models and prompts on every path.
 *
 * Forge LLM names the models by its own ids (forge-llms-models page); Bedrock
 * needs the EU inference profile draw.io's generate service uses (eu.anthropic.*);
 * the Anthropic API takes the first-party id. Bedrock ids are checked by the
 * preflight before the run, so a wrong id shows up as a preflight failure.
 */
export const MODELS = [
  { name: 'Haiku 4.5', forge: 'claude-haiku-4-5-20251001', bedrock: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0', anthropic: 'claude-haiku-4-5' },
  { name: 'Sonnet 5', forge: 'claude-sonnet-5', bedrock: 'eu.anthropic.claude-sonnet-5', anthropic: 'claude-sonnet-5' },
  { name: 'Opus 5', forge: 'claude-opus-5', bedrock: 'eu.anthropic.claude-opus-5', anthropic: 'claude-opus-5' },
  // The models of draw.io's generate service (Haiku 5.5 for Mermaid, Opus 5.5 for draw.io XML), on Forge since Nov 2026.
  { name: 'Haiku 5.5', forge: 'claude-haiku-5-5', bedrock: 'eu.anthropic.claude-haiku-5-5', anthropic: 'claude-haiku-5-5' },
  { name: 'Sonnet 5.5', forge: 'claude-sonnet-5-5', bedrock: 'eu.anthropic.claude-sonnet-5-5', anthropic: 'claude-sonnet-5-5' },
  { name: 'Opus 5.5', forge: 'claude-opus-5-5', bedrock: 'eu.anthropic.claude-opus-5-5', anthropic: 'claude-opus-5-5' },
];

/** Keeps only the models named in a comma-separated list such as "Haiku 5.5,Opus 5.5" (case and spaces ignored). */
export function pickModels(list) {
  const norm = s => s.toLowerCase().replace(/\s+/g, '');
  const wanted = list.split(',').map(norm).filter(Boolean);
  const unknown = wanted.filter(w => !MODELS.some(m => norm(m.name) === w));
  if (unknown.length) throw new Error('--models takes ' + MODELS.map(m => m.name).join(', ') + '; unknown: ' + unknown.join(', '));
  MODELS.splice(0, MODELS.length, ...MODELS.filter(m => wanted.includes(norm(m.name))));
}

const ONLY_CODE = 'Produce valid and correct syntax. Respond with only the diagram code and ' +
  'nothing else: no preamble, explanations, checklists, markdown fences or validation notes.';

// mermaid and xml are the prompts of an earlier trial of Forge LLM in draw.io for Confluence,
// which first asked for draw.io XML and then for Mermaid.
export const PROMPTS = [
  { key: 'short', system: 'Reply with only the word OK.', user: 'Ping' },
  { key: 'mermaid', system: 'You are a helpful assistant that generates diagrams in MermaidJS format based on the given prompt. ' + ONLY_CODE,
    user: 'create a Flowchart of hiring a good chef' },
  { key: 'xml', system: 'You are a helpful assistant that generates diagrams in draw.io XML format based on the given prompt. ' + ONLY_CODE,
    user: 'create a Flowchart of hiring a good chef' },
];

// Opus 5 wrote up to 8,192 tokens of XML for this prompt on 1 Dec 2026, so 8,192 cut one off.
export const MAX_TOKENS = 16000;

/** One job per round and model, in the order both sides run them. */
export function jobs(rounds, models = MODELS, prompts = PROMPTS) {
  const list = [];
  for (let round = 1; round <= rounds; round++) {
    for (const m of models) {
      list.push({ round, model: m.name, forgeId: m.forge, prompts });
    }
  }
  return list;
}
