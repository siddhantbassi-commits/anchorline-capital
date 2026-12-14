import type { z } from "zod";
import { getEnv } from "../env";
import type { Queryable } from "../db/port";

/**
 * One door to the model. Every call is logged with its token counts and an estimated cost, because the committee
 * wants to see what the system costs to run each day. Prices are list prices in USD per million tokens and are
 * ESTIMATES (the free tier may bill nothing); change them here if the provider's price page says otherwise.
 */
export const PRICING_USD_PER_M: { match: RegExp; input: number; output: number }[] = [
  { match: /flash-lite/i, input: 0.1, output: 0.4 },
  { match: /flash/i, input: 0.3, output: 2.5 },
  { match: /pro/i, input: 1.25, output: 10 },
];

export function estimateCost(model: string, promptTokens: number, outputTokens: number, thoughtTokens: number): number {
  const p = PRICING_USD_PER_M.find((x) => x.match.test(model)) ?? PRICING_USD_PER_M[1];
  return (promptTokens * p.input + (outputTokens + thoughtTokens) * p.output) / 1_000_000;
}

export const BULK_MODELS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.6-flash"];
export const CAREFUL_MODELS = ["gemini-3.6-flash", "gemini-flash-latest", "gemini-3.5-flash-lite"];

export interface GenOptions<T> {
  purpose: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  models?: string[];
  maxOutputTokens?: number;
  fetchImpl?: typeof fetch;
}

export interface GenResult<T> {
  data: T;
  model: string;
  costUsd: number;
}

export class LlmUnavailableError extends Error {}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    const c = t.indexOf("[");
    const d = t.lastIndexOf("]");
    if (c !== -1 && d > c && (a === -1 || c < a)) return JSON.parse(t.slice(c, d + 1));
    if (a !== -1 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("The model did not return JSON.");
  }
}

export async function generateJson<T>(q: Queryable | null, o: GenOptions<T>): Promise<GenResult<T>> {
  const env = getEnv();
  if (!env.geminiKey) throw new LlmUnavailableError("GEMINI_API_KEY is not configured.");
  const f = o.fetchImpl ?? fetch;
  const models = o.models ?? BULK_MODELS;
  let lastErr = "no attempt";
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const t0 = Date.now();
      try {
        const body = {
          systemInstruction: { parts: [{ text: o.system }] },
          contents: [{ role: "user", parts: [{ text: o.user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: o.maxOutputTokens ?? 4096 },
        };
        const r = await f(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": env.geminiKey, "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45_000),
        });
        if (!r.ok) {
          const msg = (await r.text()).replace(/\s+/g, " ").slice(0, 200);
          lastErr = `${model} HTTP ${r.status} ${msg}`;
          await log(q, o.purpose, model, 0, 0, 0, 0, Date.now() - t0, false, lastErr);
          if (r.status === 429 || r.status >= 500) {
            await sleep(800 * (attempt + 1));
            continue;
          }
          break; // 400/403/404: try the next model
        }
        const j = (await r.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
        };
        const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
        const u = j.usageMetadata ?? {};
        const cost = estimateCost(model, u.promptTokenCount ?? 0, u.candidatesTokenCount ?? 0, u.thoughtsTokenCount ?? 0);
        let parsed: T;
        try {
          parsed = o.schema.parse(extractJson(text));
        } catch (e) {
          lastErr = `${model} returned unusable output: ${e instanceof Error ? e.message.slice(0, 120) : "parse error"}`;
          await log(q, o.purpose, model, u.promptTokenCount ?? 0, u.candidatesTokenCount ?? 0, u.thoughtsTokenCount ?? 0, cost, Date.now() - t0, false, lastErr);
          continue;
        }
        await log(q, o.purpose, model, u.promptTokenCount ?? 0, u.candidatesTokenCount ?? 0, u.thoughtsTokenCount ?? 0, cost, Date.now() - t0, true, null);
        return { data: parsed, model, costUsd: cost };
      } catch (e) {
        lastErr = `${model} ${e instanceof Error ? e.message : String(e)}`;
        await log(q, o.purpose, model, 0, 0, 0, 0, Date.now() - t0, false, lastErr);
      }
    }
  }
  throw new LlmUnavailableError(`No model answered: ${lastErr}`);
}

async function log(q: Queryable | null, purpose: string, model: string, p: number, out: number, th: number, cost: number, ms: number, ok: boolean, err: string | null): Promise<void> {
  if (!q) return;
  try {
    await q.query("insert into anchor.llm_calls (purpose, model, prompt_tokens, output_tokens, thought_tokens, cost_usd, latency_ms, ok, error) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [purpose, model, p, out, th, cost, ms, ok, err]);
  } catch {
    // logging must never break a call
  }
}
