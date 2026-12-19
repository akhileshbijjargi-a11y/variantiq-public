import { z } from "zod";

// AI calls go through OpenRouter, whose key for this project only allows Google models.
const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
export const MODEL = process.env.AI_MODEL || "google/gemini-3.8-flash";
export const MODEL_LABEL = "Gemini";

export class AIError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

/** One JSON-schema call to the model. Throws AIError with a message fit to show the manager. */
export async function askAI<T extends z.ZodType>(opts: {
  system: string;
  user: string;
  name: string;
  schema: T;
  effort: "low" | "medium" | "high";
}): Promise<z.infer<T>> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new AIError("The OpenRouter API key is missing. Set OPENROUTER_API_KEY.", 500);

  const body = {
    model: MODEL,
    max_tokens: 16000,
    reasoning: { effort: opts.effort },
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: opts.user },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: opts.name, strict: true, schema: z.toJSONSchema(opts.schema, { target: "draft-7" }) },
    },
  };

  // One retry covers the occasional malformed or truncated reply
  // ...but both attempts must fit inside the 60-second server limit
  const deadline = Date.now() + 55_000;
  let lastProblem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0 && deadline - Date.now() < 15_000) break;
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "VariantIQ" },
        body: JSON.stringify(body),
        // Time out ourselves so the manager gets a message, not a blank server failure
        signal: AbortSignal.timeout(deadline - Date.now()),
      });
    } catch {
      throw new AIError("The AI service didn't answer in time or couldn't be reached. Check your connection and try again.", 504);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const message = data?.error?.message ?? `HTTP ${res.status}`;
      if (res.status === 401) throw new AIError("The OpenRouter API key is invalid.", 500);
      if (res.status === 402) throw new AIError("The OpenRouter account is out of credit.", 402);
      if (res.status === 429) throw new AIError("The AI service is rate limited right now. Wait a minute and try again.", 429);
      if (res.status >= 500 && attempt === 0) continue;
      throw new AIError(`AI service error ${res.status}: ${message}`);
    }
    const choice = data?.choices?.[0];
    const text: string = choice?.message?.content ?? "";
    if (choice?.finish_reason === "length") {
      lastProblem = "The answer was cut off because the file has too many distinct names. Try a smaller export.";
      continue;
    }
    try {
      const parsed = opts.schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
      lastProblem = "The AI's answer didn't match the expected format.";
    } catch {
      lastProblem = "The AI's answer could not be read.";
    }
  }
  throw new AIError(`${lastProblem} Please try again.`);
}

/** Free-text chat call (no JSON schema) used by the assistant. */
export async function chatAI(opts: { system: string; messages: { role: "user" | "assistant"; content: string }[] }): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new AIError("The OpenRouter API key is missing. Set OPENROUTER_API_KEY.", 500);
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "VariantIQ" },
      body: JSON.stringify({ model: MODEL, max_tokens: 2000, reasoning: { effort: "low" }, messages: [{ role: "system", content: opts.system }, ...opts.messages] }),
      signal: AbortSignal.timeout(50_000),
    });
  } catch {
    throw new AIError("The AI service didn't answer in time. Try again.", 504);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new AIError(res.status === 429 ? "The AI service is rate limited right now. Wait a minute and try again." : `AI service error ${res.status}: ${data?.error?.message ?? ""}`);
  const text: string = data?.choices?.[0]?.message?.content ?? "";
  if (!text.trim()) throw new AIError("The AI returned an empty answer. Please try again.");
  return text.trim();
}
