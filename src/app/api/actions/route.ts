// AI call 2: reasons and actions, from the calculated table only.
import { askAI, AIError } from "@/lib/ai";
import { unverifiedNumbers, type Settings, type VariantMetrics } from "@/lib/metrics";
import { ActionListSchema, type ActionItem, type CheckedAction } from "@/lib/schemas";
import { ACTIONS_SYSTEM } from "@/prompts";

export const maxDuration = 60;

/** Script checks on one AI recommendation. Each problem becomes a warning shown on the row. */
function check(a: ActionItem, v: VariantMetrics, s: Settings): string[] {
  const warnings: string[] = [];
  const unverified = unverifiedNumbers(`${a.reason} ${a.move}`, v, s);
  if (unverified.length) warnings.push(`Numbers not in this variant's calculated row: ${unverified.join(", ")}`);
  if (a.action === "order" && v.flag_slow_mover) warnings.push("Says order, but the script flags this variant as a slow mover");
  if (a.action === "order" && v.daily_sales_rate === 0) warnings.push("Says order, but nothing sold in the last 90 days");
  if (a.action === "clear" && v.flag_stockout_risk) warnings.push("Says clear, but the script flags a stockout risk");
  if (a.action === "clear" && v.units_in_stock === 0) warnings.push("Says clear, but there is no stock");
  return warnings;
}

export async function POST(request: Request) {
  const { table, settings } = (await request.json()) as { table: VariantMetrics[]; settings: Settings };
  const settingsText = `Settings: floor-plan interest ${settings.interestRatePct}% a year; manufacturer lead time ${settings.leadTimeDays} days; cover after restock ${settings.coverDays} days; sales window 90 days; ageing flags at 60 and 90 days. Currency: rupees.`;
  try {
    const result = await askAI({
      name: "action_list",
      system: ACTIONS_SYSTEM,
      user: `${settingsText}\n\nCalculated table (${table.length} variants):\n${table.map((v) => JSON.stringify(v)).join("\n")}`,
      schema: ActionListSchema,
      effort: "low",
    });
    const byId = new Map(table.map((v) => [v.id, v]));
    const seen = new Set<string>();
    const actions: CheckedAction[] = [];
    for (const a of result.actions) {
      const v = byId.get(a.variant_id);
      if (!v || seen.has(a.variant_id)) continue;
      seen.add(a.variant_id);
      actions.push({ ...a, warnings: check(a, v, settings) });
    }
    // A variant the AI skipped still gets a row, clearly marked, so nothing silently drops off the list
    for (const v of table) {
      if (!seen.has(v.id)) {
        actions.push({
          variant_id: v.id, action: "hold", move: "decide manually", reason: "No recommendation from the AI for this variant.",
          impact_metric: "holding_cost_per_day", warnings: ["The AI skipped this variant. Decide it yourself from the ageing table."],
        });
      }
    }
    return Response.json({ actions });
  } catch (error) {
    if (error instanceof AIError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
