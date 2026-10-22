// AI call 1b: clean and match model/variant names across brands and files.
import { askAI, AIError } from "@/lib/ai";
import { NameMappingSchema, type NameMatch } from "@/lib/schemas";
import { MATCH_NAMES_SYSTEM } from "@/prompts";

export const maxDuration = 60;

const AUTO = /\b(amt|at|dct|cvt|auto|automatic)\b/i;
const MANUAL = /\b(mt|manual)\b/i;

export async function POST(request: Request) {
  const { names } = (await request.json()) as { names: string[] };
  try {
    const result = await askAI({
      name: "name_mapping",
      system: MATCH_NAMES_SYSTEM,
      user: `Raw names (${names.length}):\n${names.map((n) => JSON.stringify(n)).join("\n")}`,
      schema: NameMappingSchema,
      effort: "low",
    });
    const byRaw = new Map(result.names.map((n) => [n.raw, n]));
    const checked: NameMatch[] = names.map((raw) => {
      const n = byRaw.get(raw);
      if (!n) {
        return { raw, brand: "", model: raw, variant: "", fuel: "unknown", transmission: "unknown", segment: "passenger", confidence: "low", note: "The AI did not return this name; please fill it in." };
      }
      // Script check on the AI's work: the raw text's gearbox must agree with the match
      const said = AUTO.test(raw) ? "automatic" : MANUAL.test(raw) ? "manual" : null;
      if (said && n.transmission !== said) {
        return { ...n, confidence: "low", note: `Name says ${said} but was matched as ${n.transmission}. ${n.note}`.trim() };
      }
      return n;
    });
    return Response.json({ names: checked });
  } catch (error) {
    if (error instanceof AIError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
