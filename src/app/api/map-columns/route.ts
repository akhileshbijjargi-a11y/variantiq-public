// AI call 1a: which column holds what.
import { askAI, AIError } from "@/lib/ai";
import { ColumnMappingSchema } from "@/lib/schemas";
import { MAP_COLUMNS_SYSTEM } from "@/prompts";

export const maxDuration = 60;

type FileSample = { headers: string[]; sample: Record<string, string>[] };

export async function POST(request: Request) {
  const { stock, sales } = (await request.json()) as { stock: FileSample; sales: FileSample };
  const describe = (label: string, f: FileSample) =>
    `${label}\nHeaders: ${JSON.stringify(f.headers)}\nSample rows:\n${f.sample.map((r) => JSON.stringify(r)).join("\n")}`;
  try {
    const mapping = await askAI({
      name: "column_mapping",
      system: MAP_COLUMNS_SYSTEM,
      user: `${describe("STOCK EXPORT", stock)}\n\n${describe("SALES HISTORY", sales)}`,
      schema: ColumnMappingSchema,
      effort: "low",
    });
    // Drop any header the AI returned that isn't really in the file
    for (const [part, headers] of [["stock", stock.headers], ["sales", sales.headers]] as const) {
      const fields = mapping[part] as Record<string, string | null>;
      for (const key of Object.keys(fields)) if (fields[key] && !headers.includes(fields[key]!)) fields[key] = null;
    }
    return Response.json({ mapping });
  } catch (error) {
    if (error instanceof AIError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
