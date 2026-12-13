// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Minimal Ollama embedding client. The address is a parameter (OLLAMA_URL or --ollama-url), never a
// constant, so the harness runs on any machine that has an Ollama server and the model pulled.

export const DEFAULT_OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

/** @returns {Promise<number[][]>} one embedding per input, same order */
export async function embed(model, inputs, { url = DEFAULT_OLLAMA_URL, batch = 16, timeoutMs = 300_000 } = {}) {
  const out = [];
  for (let i = 0; i < inputs.length; i += batch) {
    const res = await fetch(`${url}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: inputs.slice(i, i + batch) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`ollama embed ${model} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    if (!Array.isArray(body.embeddings) || body.embeddings.length !== Math.min(batch, inputs.length - i)) {
      throw new Error(`ollama embed ${model} returned an unexpected number of embeddings`);
    }
    out.push(...body.embeddings);
  }
  return out;
}
