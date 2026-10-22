// The "script" step: every number VariantIQ shows is computed here, never by the AI.
// Pure functions so they run the same in the browser and on the server.
import type { ColumnMapping, NameMatch } from "./schemas";

export type Row = Record<string, string>;

export type Settings = {
  asOf: string; // YYYY-MM-DD
  interestRatePct: number; // annual floor-plan interest on invoice cost
  flatCostPerDay: number; // used only when the export has no cost column
  leadTimeDays: number; // order-to-delivery time from the manufacturer
  coverDays: number; // stock to hold after a reorder arrives
};

export const SALES_WINDOW_DAYS = 90;

export type VariantMetrics = {
  id: string;
  label: string; // model + variant, e.g. "Nexon Creative+ PS"
  spec: string; // e.g. "Petrol · Automatic"
  brand: string;
  model: string;
  variant: string;
  fuel: string;
  transmission: string;
  segment: string;
  units_in_stock: number;
  band_0_30: number;
  band_31_60: number;
  band_61_90: number;
  band_90_plus: number;
  units_aged_60_plus: number;
  avg_age_days: number | null;
  oldest_age_days: number | null;
  sold_last_30: number;
  sold_last_90: number;
  daily_sales_rate: number;
  days_of_supply: number | null; // null = stock but no sales in the window
  stock_value: number;
  holding_cost_per_day: number;
  holding_cost_per_day_aged_60_plus: number;
  saving_if_aged_cleared_10_days_sooner: number;
  suggested_order_qty: number;
  units_short_before_restock: number;
  flag_60: boolean;
  flag_90: boolean;
  flag_slow_mover: boolean;
  flag_stockout_risk: boolean;
};

export type Analysis = {
  variants: VariantMetrics[];
  totals: {
    units_in_stock: number;
    rows_excluded_as_sold: number;
    stock_bad_dates: number; // stock rows whose inward date couldn't be read
    sales_bad_dates: number; // sales rows skipped because the date couldn't be read
    cost_missing: number; // in-stock rows priced at the flat fallback cost
    holding_cost_per_day: number;
    holding_cost_per_day_slow: number;
    units_aged_60_plus: number;
  };
};

const SOLD_STATUS = /sold|deliver|invoiced|retail(ed)?\b|cancel/i;
const DAY = 86400000;

/** Build the raw name string for a row from whichever name columns are mapped. */
export function rawName(row: Row, cols: { brand: string | null; model: string | null; variant: string | null; fuel: string | null; transmission: string | null }): string {
  return [cols.brand, cols.model, cols.variant, cols.fuel, cols.transmission]
    .filter((c): c is string => !!c)
    .map((c) => (row[c] ?? "").trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .join(" | ");
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** Parse a date in the given order; returns UTC midnight ms, or null. */
export function parseDate(value: string | undefined, format: "DMY" | "MDY" | "YMD"): number | null {
  if (!value) return null;
  const parts = value.trim().split(/[\s\-/.,T]+/).filter(Boolean).slice(0, 3);
  if (parts.length < 3) return null;
  const nums = parts.map((p) => MONTHS[p.slice(0, 3).toLowerCase()] ?? Number(p));
  if (nums.some((x) => !Number.isFinite(x))) return null;
  let [d, m, y] = [0, 0, 0];
  if (format === "DMY") [d, m, y] = nums;
  else if (format === "MDY") [m, d, y] = nums;
  else [y, m, d] = nums;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, m - 1, d);
}

export function variantKey(n: Pick<NameMatch, "brand" | "model" | "variant" | "fuel" | "transmission" | "segment">): string {
  return [n.brand, n.model, n.variant, n.fuel, n.transmission, n.segment].map((s) => s.trim().toLowerCase()).join("|");
}

const round = (x: number, dp = 0) => Math.round(x * 10 ** dp) / 10 ** dp;
const parseMoney = (v: string | undefined) => {
  const n = Number((v ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function analyze(
  stockRows: Row[],
  salesRows: Row[],
  mapping: ColumnMapping,
  names: NameMatch[],
  s: Settings,
): Analysis {
  const asOf = Date.parse(s.asOf + "T00:00:00Z");
  const byRaw = new Map(names.map((n) => [n.raw, n]));
  const groups = new Map<string, { name: NameMatch; ages: number[]; costs: (number | null)[]; sold30: number; sold90: number }>();
  const group = (raw: string) => {
    const name = byRaw.get(raw);
    if (!name) return null;
    const key = variantKey(name);
    if (!groups.has(key)) groups.set(key, { name, ages: [], costs: [], sold30: 0, sold90: 0 });
    return groups.get(key)!;
  };

  let excluded = 0;
  let stockBadDates = 0;
  let salesBadDates = 0;
  let costMissing = 0;
  const sc = mapping.stock;
  for (const row of stockRows) {
    if (sc.status && SOLD_STATUS.test(row[sc.status] ?? "")) {
      excluded++;
      continue;
    }
    const g = group(rawName(row, sc));
    if (!g) continue;
    const inward = sc.inward_date ? parseDate(row[sc.inward_date], mapping.stock_date_format) : null;
    if (inward === null) stockBadDates++;
    g.ages.push(inward === null ? NaN : Math.max(0, Math.round((asOf - inward) / DAY)));
    const cost = sc.cost ? parseMoney(row[sc.cost]) : null;
    if (cost === null) costMissing++;
    g.costs.push(cost);
  }

  const lc = mapping.sales;
  for (const row of salesRows) {
    const g = group(rawName(row, lc));
    if (!g) continue;
    const sold = lc.sale_date ? parseDate(row[lc.sale_date], mapping.sales_date_format) : null;
    if (sold === null) {
      salesBadDates++;
      continue;
    }
    const daysAgo = (asOf - sold) / DAY;
    if (daysAgo < 0) continue;
    const qty = lc.quantity ? Number(row[lc.quantity]) || 1 : 1;
    if (daysAgo < 30) g.sold30 += qty;
    if (daysAgo < SALES_WINDOW_DAYS) g.sold90 += qty;
  }

  const dailyRate = s.interestRatePct / 100 / 365;
  const variants: VariantMetrics[] = [...groups.entries()].map(([id, g]) => {
    const ages = g.ages.filter((a) => Number.isFinite(a));
    const units = g.ages.length;
    const costPerDay = g.costs.map((c) => (c === null ? s.flatCostPerDay : c * dailyRate));
    const aged60Cost = g.ages.reduce((sum, a, i) => (a > 60 ? sum + costPerDay[i] : sum), 0);
    const rate = g.sold90 / SALES_WINDOW_DAYS;
    const dos = rate > 0 ? units / rate : units > 0 ? null : 0;
    const oldest = ages.length ? Math.max(...ages) : null;
    const needed = rate * (s.leadTimeDays + s.coverDays);
    const n = g.name;
    return {
      id,
      label: [n.model, n.variant].filter(Boolean).join(" "),
      spec: [n.fuel, n.transmission].filter((x) => x !== "unknown").map((x) => (x === "cng" ? "CNG" : x[0].toUpperCase() + x.slice(1))).join(" · "),
      brand: n.brand,
      model: n.model,
      variant: n.variant,
      fuel: n.fuel,
      transmission: n.transmission,
      segment: n.segment,
      units_in_stock: units,
      band_0_30: ages.filter((a) => a <= 30).length,
      band_31_60: ages.filter((a) => a > 30 && a <= 60).length,
      band_61_90: ages.filter((a) => a > 60 && a <= 90).length,
      band_90_plus: ages.filter((a) => a > 90).length,
      units_aged_60_plus: ages.filter((a) => a > 60).length,
      avg_age_days: ages.length ? round(ages.reduce((a, b) => a + b, 0) / ages.length) : null,
      oldest_age_days: oldest,
      sold_last_30: g.sold30,
      sold_last_90: g.sold90,
      daily_sales_rate: round(rate, 2),
      days_of_supply: dos === null ? null : round(dos),
      stock_value: round(g.costs.reduce<number>((a, c) => a + (c ?? 0), 0)),
      holding_cost_per_day: round(costPerDay.reduce((a, b) => a + b, 0)),
      holding_cost_per_day_aged_60_plus: round(aged60Cost),
      saving_if_aged_cleared_10_days_sooner: round(aged60Cost * 10),
      suggested_order_qty: rate > 0 ? Math.max(0, Math.ceil(needed - units)) : 0,
      units_short_before_restock: rate > 0 ? Math.max(0, Math.ceil(rate * s.leadTimeDays - units)) : 0,
      flag_60: oldest !== null && oldest > 60,
      flag_90: oldest !== null && oldest > 90,
      flag_slow_mover: units > 0 && (dos === null || dos > 90 || (oldest !== null && oldest > 90)),
      flag_stockout_risk: rate > 0 && dos !== null && dos < s.leadTimeDays,
    };
  });

  variants.sort((a, b) => b.holding_cost_per_day - a.holding_cost_per_day);
  return {
    variants,
    totals: {
      units_in_stock: variants.reduce((a, v) => a + v.units_in_stock, 0),
      rows_excluded_as_sold: excluded,
      stock_bad_dates: stockBadDates,
      sales_bad_dates: salesBadDates,
      cost_missing: costMissing,
      holding_cost_per_day: round(variants.reduce((a, v) => a + v.holding_cost_per_day, 0)),
      holding_cost_per_day_slow: round(variants.filter((v) => v.flag_slow_mover).reduce((a, v) => a + v.holding_cost_per_day, 0)),
      units_aged_60_plus: variants.reduce((a, v) => a + v.band_61_90 + v.band_90_plus, 0),
    },
  };
}

/**
 * Guard for the "the AI may cite only numbers from the calculated table" rule.
 * Returns numbers in `text` that don't match a value in this variant's row or the settings.
 */
export function unverifiedNumbers(text: string, row: VariantMetrics, s: Settings): string[] {
  const allowed: number[] = [0, 30, 31, 60, 61, 90, 10, s.interestRatePct, s.leadTimeDays, s.coverDays, s.flatCostPerDay, SALES_WINDOW_DAYS];
  for (const val of Object.values(row)) if (typeof val === "number") allowed.push(val);
  // Names like "XUV700", "1.7T" or "Z8" are not figures
  for (const word of [row.brand, row.model, row.variant].filter(Boolean)) {
    text = text.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "");
  }
  const out: string[] = [];
  const re = /(\d[\d,]*(?:\.\d+)?)\s*(lakh|lac|crore|cr|k)?/gi;
  for (const m of text.matchAll(re)) {
    let n = Number(m[1].replace(/,/g, ""));
    const unit = (m[2] ?? "").toLowerCase();
    if (unit.startsWith("la")) n *= 1e5;
    else if (unit.startsWith("cr")) n *= 1e7;
    else if (unit === "k") n *= 1e3;
    // Allow rounding to what a person would write (e.g. 12,150 for 12,149.6, or 1.2 lakh for 1,21,500)
    const tol = (v: number) => Math.max(0.51, Math.abs(v) * (unit ? 0.05 : 0.01));
    if (!allowed.some((v) => Math.abs(v - n) <= tol(v))) out.push(m[0].trim());
  }
  return out;
}
