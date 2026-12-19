// Stores this week's calculated variant table (plus the drafted actions) in Pinecone so the assistant can search it.
import { AIError } from "@/lib/ai";
import { PLAYBOOK_NS, search, upsert, type PineRecord } from "@/lib/pinecone";
import { PLAYBOOK } from "@/lib/playbook";
import type { VariantMetrics } from "@/lib/metrics";

export const maxDuration = 60;

type Act = { variant_id: string; action: string; move: string; reason: string };

function describe(v: VariantMetrics, a?: Act): string {
  const flags = [v.flag_slow_mover && "slow mover", v.flag_stockout_risk && "stockout risk", v.flag_90 && "oldest unit over 90 days", v.flag_60 && !v.flag_90 && "oldest unit over 60 days"].filter(Boolean).join(", ");
  return [
    `${v.label} (${v.spec}), ${v.segment} vehicle. id ${v.id}.`,
    `${v.units_in_stock} in stock; ${v.units_aged_60_plus} aged over 60 days; oldest ${v.oldest_age_days ?? "n/a"} days.`,
    `Sold ${v.sold_last_30} in last 30 days and ${v.sold_last_90} in last 90 days; daily rate ${v.daily_sales_rate}; days of supply ${v.days_of_supply ?? "none (no sales)"}.`,
    `Stock value ₹${Math.round(v.stock_value)}; holding cost ₹${Math.round(v.holding_cost_per_day)}/day; saving if aged stock cleared 10 days sooner ₹${Math.round(v.saving_if_aged_cleared_10_days_sooner)}.`,
    `Suggested order qty ${v.suggested_order_qty}; units short before restock ${v.units_short_before_restock}.`,
    flags ? `Flags: ${flags}.` : "No flags.",
    a ? `Recommended action: ${a.action} — ${a.move}. ${a.reason}` : "",
  ].join(" ");
}

export async function POST(request: Request) {
  try {
    const { runId, table, actions } = (await request.json()) as { runId: string; table: VariantMetrics[]; actions?: Act[] };
    if (!/^[\w-]{8,64}$/.test(runId ?? "") || !Array.isArray(table)) return Response.json({ error: "Bad request." }, { status: 400 });
    const byAction = new Map((actions ?? []).map((a) => [a.variant_id, a]));
    const records: PineRecord[] = table.map((v) => ({ _id: v.id, chunk_text: describe(v, byAction.get(v.id)), segment: v.segment }));
    await upsert(`run-${runId}`, records);
    // Seed the playbook once (idempotent: same ids overwrite). Skip if already present.
    const existing = await search(PLAYBOOK_NS, "holding cost", 1).catch(() => []);
    if (existing.length === 0) await upsert(PLAYBOOK_NS, PLAYBOOK.map((t, i) => ({ _id: `pb-${i}`, chunk_text: t })));
    return Response.json({ indexed: records.length });
  } catch (error) {
    if (error instanceof AIError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
