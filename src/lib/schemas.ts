import { z } from "zod";

// Shapes the AI must return. Shared by the API routes (to validate output)
// and the browser (to type the data it receives).

const col = z.string().nullable().describe("Exact header from the file, or null if no column holds this");
const dateFormat = z.enum(["DMY", "MDY", "YMD"]);

export const ColumnMappingSchema = z.object({
  stock: z.object({
    brand: col,
    model: col,
    variant: col,
    fuel: col,
    transmission: col,
    inward_date: col,
    cost: col,
    status: col,
  }),
  sales: z.object({
    sale_date: col,
    brand: col,
    model: col,
    variant: col,
    fuel: col,
    transmission: col,
    quantity: col,
  }),
  stock_date_format: dateFormat,
  sales_date_format: dateFormat,
  notes: z.string().describe("One or two sentences on anything the manager should double-check"),
});
export type ColumnMapping = z.infer<typeof ColumnMappingSchema>;

export const NameMatchSchema = z.object({
  raw: z.string(),
  brand: z.string(),
  model: z.string(),
  variant: z.string(),
  fuel: z.enum(["petrol", "diesel", "cng", "electric", "unknown"]),
  transmission: z.enum(["manual", "automatic", "unknown"]),
  segment: z.enum(["passenger", "commercial"]),
  confidence: z.enum(["high", "low"]),
  note: z.string().describe("Empty if confident; otherwise why the manager should check it"),
});
export type NameMatch = z.infer<typeof NameMatchSchema>;

export const NameMappingSchema = z.object({ names: z.array(NameMatchSchema) });

export const ACTIONS = ["order", "hold", "clear"] as const;
export const IMPACT_METRICS = [
  "holding_cost_per_day",
  "saving_if_aged_cleared_10_days_sooner",
  "suggested_order_qty",
  "units_short_before_restock",
] as const;

export const ActionItemSchema = z.object({
  variant_id: z.string(),
  action: z.enum(ACTIONS),
  move: z.string().describe("Short concrete move, e.g. 'reorder now', 'discount', 'push in a fleet deal', 'keep current stock'"),
  reason: z.string().describe("One or two sentences citing only numbers from the table"),
  impact_metric: z.enum(IMPACT_METRICS).describe("Which table column best shows this action's impact"),
});
export type ActionItem = z.infer<typeof ActionItemSchema>;

/** An action after the server's checks; `warnings` are shown next to the row, never hidden. */
export type CheckedAction = ActionItem & { warnings: string[] };

export const ActionListSchema = z.object({
  actions: z.array(ActionItemSchema).describe("Every variant exactly once, most urgent first"),
});
