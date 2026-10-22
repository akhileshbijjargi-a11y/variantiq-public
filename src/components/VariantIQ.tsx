"use client";

import { useMemo, useState } from "react";
import { analyze, parseDate, rawName, variantKey, type Analysis, type Settings, type VariantMetrics } from "@/lib/metrics";
import { fileProblem, parseCsv, type ParsedFile } from "@/lib/csv";
import { ACTIONS, type ActionItem, type CheckedAction, type ColumnMapping, type NameMatch } from "@/lib/schemas";

type Step = "upload" | "mapping" | "results";
type RowState = { status: "pending" | "approved" | "edited"; action: ActionItem["action"]; move: string; reason: string; editing: boolean };

const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const today = () => new Date().toISOString().slice(0, 10);

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const showDate = (ms: number) => { const d = new Date(ms); return `${d.getUTCDate()} ${MONTH[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? `Server error ${res.status}`);
  return data as T;
}

const STOCK_FIELDS: [keyof ColumnMapping["stock"], string][] = [
  ["brand", "Brand"], ["model", "Model"], ["variant", "Variant / description"], ["fuel", "Fuel"], ["transmission", "Transmission"],
  ["inward_date", "Inward date"], ["cost", "Cost per vehicle"], ["status", "Status"],
];
const SALES_FIELDS: [keyof ColumnMapping["sales"], string][] = [
  ["brand", "Brand"], ["model", "Model"], ["variant", "Variant / description"], ["fuel", "Fuel"], ["transmission", "Transmission"],
  ["sale_date", "Sale date"], ["quantity", "Quantity"],
];
const NAME_FIELDS = new Set(["brand", "model", "variant", "fuel", "transmission"]);

export default function VariantIQ() {
  const [step, setStep] = useState<Step>("upload");
  const [stock, setStock] = useState<ParsedFile | null>(null);
  const [sales, setSales] = useState<ParsedFile | null>(null);
  const [settings, setSettings] = useState<Settings>({ asOf: "", interestRatePct: 10, flatCostPerDay: 500, leadTimeDays: 30, coverDays: 30 });
  const [cdmsCount, setCdmsCount] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [names, setNames] = useState<NameMatch[]>([]);
  const [namesStale, setNamesStale] = useState(false);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [actions, setActions] = useState<CheckedAction[] | null>(null);
  const [rows, setRows] = useState<Record<string, RowState>>({});

  const rawNames = (m: ColumnMapping, s: ParsedFile, l: ParsedFile) =>
    [...new Set([...s.rows.map((r) => rawName(r, m.stock)), ...l.rows.map((r) => rawName(r, m.sales))].filter(Boolean))].sort();

  async function useSample() {
    setError("");
    try {
      const [s, l] = await Promise.all(
        ["stock_export.csv", "sales_history.csv"].map(async (f) => {
          const res = await fetch(`/sample/${f}`);
          if (!res.ok) throw new Error();
          return res.text();
        }),
      );
      setStock(parseCsv("stock_export.csv (sample)", s));
      setSales(parseCsv("sales_history.csv (sample)", l));
      setSettings((x) => ({ ...x, asOf: "2026-10-22" }));
      setCdmsCount("51");
    } catch {
      setError("The sample files couldn't be loaded. Check your connection and try again.");
    }
  }

  async function loadFile(file: File | undefined, set: (f: ParsedFile | null) => void, label: string) {
    if (!file) return;
    set(null);
    if (!/\.csv$/i.test(file.name)) return setError(`${label}: please upload a CSV file. In Excel, use File → Save As → CSV.`);
    let parsed: ParsedFile;
    try {
      parsed = parseCsv(file.name, await file.text());
    } catch {
      return setError(`${label} "${file.name}" couldn't be read. Try exporting it again.`);
    }
    const problem = fileProblem(parsed, label);
    if (problem) return setError(problem);
    setError("");
    set(parsed);
  }

  async function matchNames(m: ColumnMapping) {
    if (!stock || !sales) return;
    const list = rawNames(m, stock, sales);
    if (list.length === 0) throw new Error("No vehicle names found. Check the brand, model and variant columns.");
    setBusy(`Gemini is cleaning and matching ${list.length} vehicle names…`);
    const { names } = await postJson<{ names: NameMatch[] }>("/api/match-names", { names: list });
    setNames(names);
    setNamesStale(false);
  }

  async function startMapping() {
    if (!stock || !sales) return;
    setError("");
    try {
      setBusy("Gemini is reading your column headers…");
      const sample = (f: ParsedFile) => ({ headers: f.headers, sample: f.rows.slice(0, 6) });
      const { mapping } = await postJson<{ mapping: ColumnMapping }>("/api/map-columns", { stock: sample(stock), sales: sample(sales) });
      setMapping(mapping);
      await matchNames(mapping);
      setStep("mapping");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function rematch() {
    if (!mapping) return;
    setError("");
    try {
      await matchNames(mapping);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  function setColumn(part: "stock" | "sales", field: string, value: string) {
    if (!mapping) return;
    setMapping({ ...mapping, [part]: { ...mapping[part], [field]: value || null } });
    if (NAME_FIELDS.has(field)) setNamesStale(true);
  }

  async function confirmMapping() {
    if (!stock || !sales || !mapping) return;
    if (!mapping.stock.inward_date || !mapping.sales.sale_date) return setError("Pick the inward date and sale date columns first.");
    if (names.length === 0) return setError("No vehicle names were matched. Check the name columns and re-match.");
    setError("");
    const asOf = settings.asOf || today();
    setSettings({ ...settings, asOf });
    const result = analyze(stock.rows, sales.rows, mapping, names, { ...settings, asOf });
    setAnalysis(result);
    setActions(null);
    setRows({});
    setStep("results");
    if (blockers(result, cdmsCount).length === 0) await draftActions(result, { ...settings, asOf });
  }

  async function draftActions(result: Analysis, s: Settings = settings) {
    setError("");
    setBusy("Gemini is drafting the action list from the calculated table…");
    try {
      const { actions } = await postJson<{ actions: CheckedAction[] }>("/api/actions", { table: result.variants, settings: s });
      setActions(actions);
      setRows(Object.fromEntries(actions.map((a) => [a.variant_id, { status: "pending", action: a.action, move: a.move, reason: a.reason, editing: false }])));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const updateRow = (id: string, patch: Partial<RowState>) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <header className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">VariantIQ</h1>
          <p className="text-sm text-zinc-600">Weekly stock export in, ranked order / hold / clear list out.</p>
        </div>
        <Steps step={step} />
      </header>

      {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {busy && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-300 border-t-blue-700" />
          {busy}
        </div>
      )}

      {step === "upload" && (
        <UploadStep
          stock={stock} sales={sales} settings={settings} setSettings={setSettings} cdmsCount={cdmsCount} setCdmsCount={setCdmsCount}
          onStock={(f) => loadFile(f, setStock, "Stock export")} onSales={(f) => loadFile(f, setSales, "Sales history")} onSample={useSample}
          onNext={startMapping} busy={!!busy}
        />
      )}

      {step === "mapping" && mapping && stock && sales && (
        <MappingStep
          mapping={mapping} stock={stock} sales={sales} names={names} setNames={setNames} setColumn={setColumn}
          setDateFormat={(part, v) => setMapping({ ...mapping, [`${part}_date_format`]: v })}
          namesStale={namesStale} onRematch={rematch} onBack={() => setStep("upload")} onConfirm={confirmMapping} busy={!!busy}
        />
      )}

      {step === "results" && analysis && (
        <ResultsStep
          analysis={analysis} settings={settings} cdmsCount={cdmsCount} setCdmsCount={setCdmsCount}
          actions={actions} rows={rows} updateRow={updateRow} busy={!!busy}
          onDraft={() => draftActions(analysis)} onBack={() => setStep("mapping")}
        />
      )}
    </div>
  );
}

function Steps({ step }: { step: Step }) {
  const items: [Step, string][] = [["upload", "1 Upload"], ["mapping", "2 Confirm mapping"], ["results", "3 Review actions"]];
  return (
    <ol className="flex gap-2 text-xs">
      {items.map(([s, label]) => (
        <li key={s} className={`rounded-full px-3 py-1 ${s === step ? "bg-zinc-900 text-white" : "bg-zinc-200 text-zinc-600"}`}>{label}</li>
      ))}
    </ol>
  );
}

const card = "rounded-xl border border-zinc-200 bg-white p-5 shadow-sm";
const input = "w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm focus:border-zinc-900 focus:outline-none";
const btn = "rounded-md px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";
const primary = `${btn} bg-zinc-900 text-white hover:bg-zinc-700`;
const secondary = `${btn} border border-zinc-300 bg-white hover:bg-zinc-100`;

function NumberField({ label, value, onChange, hint }: { label: string; value: number; onChange: (n: number) => void; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="font-medium">{label}</span>
      <input type="number" className={`${input} mt-1`} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

function FileBox({ label, help, file, onFile }: { label: string; help: string; file: ParsedFile | null; onFile: (f: File | undefined) => void }) {
  return (
    <label className="block cursor-pointer rounded-lg border-2 border-dashed border-zinc-300 p-4 hover:border-zinc-500">
      <span className="block text-sm font-medium">{label}</span>
      <span className="block text-xs text-zinc-500">{help}</span>
      <input type="file" accept=".csv,text/csv" className="mt-3 block w-full text-sm" onChange={(e) => onFile(e.target.files?.[0])} />
      {file && <span className="mt-2 block text-xs text-emerald-700">✓ {file.name}: {file.rows.length} rows, {file.headers.length} columns</span>}
    </label>
  );
}

function UploadStep(p: {
  stock: ParsedFile | null; sales: ParsedFile | null; settings: Settings; setSettings: (s: Settings) => void;
  cdmsCount: string; setCdmsCount: (s: string) => void; onStock: (f?: File) => void; onSales: (f?: File) => void;
  onSample: () => void; onNext: () => void; busy: boolean;
}) {
  const s = p.settings;
  const set = (patch: Partial<Settings>) => p.setSettings({ ...s, ...patch });
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section className={`${card} lg:col-span-2`}>
        <h2 className="mb-1 font-semibold">Upload this week&apos;s exports</h2>
        <p className="mb-4 text-sm text-zinc-600">Raw CSVs straight from your dealer management system. Column names and vehicle names can be messy; Gemini maps them and you confirm.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <FileBox label="Stock export" help="One row per vehicle in stock" file={p.stock} onFile={p.onStock} />
          <FileBox label="Sales history" help="One row per vehicle sold, last 90+ days" file={p.sales} onFile={p.onSales} />
        </div>
        <button className="mt-3 text-sm text-blue-700 underline" onClick={p.onSample}>No files handy? Use the sample Tata + Mahindra dealership exports</button>
        <label className="mt-5 block max-w-xs text-sm">
          <span className="font-medium">Units in stock according to your CDMS</span>
          <input className={`${input} mt-1`} inputMode="numeric" value={p.cdmsCount} onChange={(e) => p.setCdmsCount(e.target.value)} placeholder="e.g. 51" />
          <span className="mt-1 block text-xs text-zinc-500">We check our count against this. A mismatch blocks the action list until it&apos;s fixed.</span>
        </label>
        <button className={`${primary} mt-5`} disabled={!p.stock || !p.sales || p.busy} onClick={p.onNext}>Map columns and names →</button>
      </section>
      <section className={card}>
        <h2 className="mb-1 font-semibold">Assumptions</h2>
        <p className="mb-4 text-xs text-zinc-500">Used by the calculation script. Edit to match your floor plan.</p>
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="font-medium">As of date</span>
            <input type="date" className={`${input} mt-1`} value={s.asOf} onChange={(e) => set({ asOf: e.target.value })} />
            <span className="mt-1 block text-xs text-zinc-500">Leave blank to use today</span>
          </label>
          <NumberField label="Floor-plan interest (% a year)" value={s.interestRatePct} onChange={(n) => set({ interestRatePct: n })} hint="Holding cost per day = vehicle cost × rate ÷ 365" />
          <NumberField label="Fallback holding cost (₹/vehicle/day)" value={s.flatCostPerDay} onChange={(n) => set({ flatCostPerDay: n })} hint="Only used if the export has no cost column" />
          <NumberField label="Manufacturer lead time (days)" value={s.leadTimeDays} onChange={(n) => set({ leadTimeDays: n })} />
          <NumberField label="Cover after restock (days)" value={s.coverDays} onChange={(n) => set({ coverDays: n })} />
        </div>
      </section>
    </div>
  );
}

function MappingStep(p: {
  mapping: ColumnMapping; stock: ParsedFile; sales: ParsedFile; names: NameMatch[]; setNames: (n: NameMatch[]) => void;
  setColumn: (part: "stock" | "sales", field: string, value: string) => void;
  setDateFormat: (part: "stock" | "sales", v: ColumnMapping["stock_date_format"]) => void;
  namesStale: boolean; onRematch: () => void; onBack: () => void; onConfirm: () => void; busy: boolean;
}) {
  const variants = new Set(p.names.map(variantKey)).size;
  const review = p.names.filter((n) => n.confidence === "low").length;
  const sorted = [...p.names].sort((a, b) => (a.confidence === b.confidence ? variantKey(a).localeCompare(variantKey(b)) : a.confidence === "low" ? -1 : 1));
  const edit = (raw: string, patch: Partial<NameMatch>) => p.setNames(p.names.map((n) => (n.raw === raw ? { ...n, ...patch, confidence: "high", note: "" } : n)));

  // Show what the chosen column actually holds, so a wrong pick is visible before confirming
  const preview = (part: "stock" | "sales", file: ParsedFile, field: string) => {
    const col = (p.mapping[part] as Record<string, string | null>)[field];
    if (!col) return null;
    const values = file.rows.map((r) => (r[col] ?? "").trim());
    const first = values.find(Boolean);
    if (!first) return <span className="text-red-700">column is empty</span>;
    if (field === "inward_date" || field === "sale_date") {
      const format = p.mapping[`${part}_date_format`];
      const unreadable = values.filter((v) => parseDate(v, format) === null).length;
      const ms = parseDate(first, format);
      return (
        <span className={unreadable ? "text-red-700" : ""}>
          {first} → {ms === null ? "can't read" : showDate(ms)}
          {unreadable > 0 && ` · ${unreadable} of ${values.length} unreadable`}
        </span>
      );
    }
    return <span>e.g. {first}</span>;
  };

  const columnTable = (part: "stock" | "sales", file: ParsedFile, fields: [string, string][]) => (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{part === "stock" ? "Stock export" : "Sales history"} <span className="font-normal text-zinc-500">({file.name})</span></h3>
      <table className="w-full text-sm">
        <tbody>
          {fields.map(([field, label]) => (
            <tr key={field} className="border-t border-zinc-100">
              <td className="py-1.5 pr-3 text-zinc-600">{label}</td>
              <td className="py-1.5">
                <select className={input} value={(p.mapping[part] as Record<string, string | null>)[field] ?? ""} onChange={(e) => p.setColumn(part, field, e.target.value)}>
                  <option value="">— none —</option>
                  {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
                <div className="mt-0.5 truncate text-xs text-zinc-500">{preview(part, file, field)}</div>
              </td>
            </tr>
          ))}
          <tr className="border-t border-zinc-100">
            <td className="py-1.5 pr-3 text-zinc-600">Date order</td>
            <td className="py-1.5">
              <select className={input} value={p.mapping[`${part}_date_format`]} onChange={(e) => p.setDateFormat(part, e.target.value as ColumnMapping["stock_date_format"])}>
                <option value="DMY">Day-Month-Year</option>
                <option value="MDY">Month-Day-Year</option>
                <option value="YMD">Year-Month-Day</option>
              </select>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-4">
      <section className={card}>
        <h2 className="mb-1 font-semibold">Columns Gemini found</h2>
        {p.mapping.notes && <p className="mb-4 text-sm text-zinc-600">Gemini&apos;s note: {p.mapping.notes}</p>}
        <div className="grid gap-6 md:grid-cols-2">
          {columnTable("stock", p.stock, STOCK_FIELDS)}
          {columnTable("sales", p.sales, SALES_FIELDS)}
        </div>
        {p.namesStale && (
          <div className="mt-4 flex items-center gap-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
            You changed a name column, so the vehicle names need matching again.
            <button className={secondary} disabled={p.busy} onClick={p.onRematch}>Re-match names</button>
          </div>
        )}
      </section>

      <section className={card}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Vehicle names → variants</h2>
          <p className="text-sm text-zinc-600">{p.names.length} raw names matched to <b>{variants}</b> variants{review > 0 && <> · <span className="text-amber-700">{review} to review</span></>}</p>
        </div>
        <p className="mb-3 text-xs text-zinc-500">Rows with the same brand, model, variant, fuel, gearbox and segment are treated as one variant. Fix anything wrong before confirming.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs uppercase text-zinc-500">
              <tr><th className="py-2 pr-2">Raw name in file</th><th className="pr-2">Brand</th><th className="pr-2">Model</th><th className="pr-2">Variant</th><th className="pr-2">Fuel</th><th className="pr-2">Gearbox</th><th>Segment</th></tr>
            </thead>
            <tbody>
              {sorted.map((n) => (
                <tr key={n.raw} className={`border-t border-zinc-100 align-top ${n.confidence === "low" ? "bg-amber-50" : ""}`}>
                  <td className="py-1.5 pr-2 font-mono text-xs">
                    {n.raw}
                    {n.note && <div className="mt-1 font-sans text-amber-800">⚠ {n.note}</div>}
                  </td>
                  <td className="pr-2"><input className={input} value={n.brand} onChange={(e) => edit(n.raw, { brand: e.target.value })} /></td>
                  <td className="pr-2"><input className={input} value={n.model} onChange={(e) => edit(n.raw, { model: e.target.value })} /></td>
                  <td className="pr-2"><input className={input} value={n.variant} onChange={(e) => edit(n.raw, { variant: e.target.value })} /></td>
                  <td className="pr-2">
                    <select className={input} value={n.fuel} onChange={(e) => edit(n.raw, { fuel: e.target.value as NameMatch["fuel"] })}>
                      {["petrol", "diesel", "cng", "electric", "unknown"].map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td className="pr-2">
                    <select className={input} value={n.transmission} onChange={(e) => edit(n.raw, { transmission: e.target.value as NameMatch["transmission"] })}>
                      {["manual", "automatic", "unknown"].map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td>
                    <select className={input} value={n.segment} onChange={(e) => edit(n.raw, { segment: e.target.value as NameMatch["segment"] })}>
                      {["passenger", "commercial"].map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex gap-3">
        <button className={secondary} onClick={p.onBack}>← Back</button>
        <button className={primary} disabled={p.busy || p.namesStale} onClick={p.onConfirm}>Confirm mapping and calculate →</button>
      </div>
    </div>
  );
}

const IMPACT_LABEL: Record<ActionItem["impact_metric"], (v: VariantMetrics) => string> = {
  holding_cost_per_day: (v) => `${rupees(v.holding_cost_per_day)}/day holding cost`,
  saving_if_aged_cleared_10_days_sooner: (v) => `${rupees(v.saving_if_aged_cleared_10_days_sooner)} saved if 60+ day units go 10 days sooner`,
  suggested_order_qty: (v) => `Order ${v.suggested_order_qty} units`,
  units_short_before_restock: (v) => `${v.units_short_before_restock} units short before restock`,
};

const ACTION_STYLE: Record<ActionItem["action"], string> = {
  order: "bg-emerald-100 text-emerald-800",
  hold: "bg-zinc-100 text-zinc-700",
  clear: "bg-orange-100 text-orange-800",
};

function ResultsStep(p: {
  analysis: Analysis; settings: Settings; cdmsCount: string; setCdmsCount: (s: string) => void;
  actions: CheckedAction[] | null; rows: Record<string, RowState>; updateRow: (id: string, patch: Partial<RowState>) => void;
  busy: boolean; onDraft: () => void; onBack: () => void;
}) {
  const { variants, totals } = p.analysis;
  const byId = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);
  const countOk = String(totals.units_in_stock) === p.cdmsCount.trim();
  const blocked = blockers(p.analysis, p.cdmsCount);
  const topOrders = (p.actions ?? []).filter((a) => p.rows[a.variant_id]?.action === "order").slice(0, 3);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Tied up in slow variants" value={`${rupees(totals.holding_cost_per_day_slow)}/day`} tone="orange" sub={`of ${rupees(totals.holding_cost_per_day)}/day total holding cost`} />
        <Stat label="Units aged 60+ days" value={String(totals.units_aged_60_plus)} sub="when floor-plan charges rise" />
        <div className={`${card} ${countOk ? "" : "border-red-300 bg-red-50"}`}>
          <div className="text-xs uppercase tracking-wide text-zinc-500">Unit count check</div>
          <div className="mt-1 text-lg font-semibold">{totals.units_in_stock} counted · CDMS {p.cdmsCount || "?"}</div>
          <div className={`text-xs ${countOk ? "text-emerald-700" : "text-red-700"}`}>
            {countOk ? "✓ Matches" : "✗ Doesn't match. Action list blocked."}
            {totals.rows_excluded_as_sold > 0 && <span className="text-zinc-500"> · {totals.rows_excluded_as_sold} sold rows excluded</span>}
          </div>
        </div>
      </div>
      {totals.sales_bad_dates > 0 && <Note>{totals.sales_bad_dates} sales rows were skipped because their date couldn&apos;t be read, so sales speed may be understated. Check the date order on the mapping step.</Note>}
      {totals.cost_missing > 0 && <Note>{totals.cost_missing} vehicles have no readable cost, so their holding cost uses the fallback of {rupees(p.settings.flatCostPerDay)}/day.</Note>}

      {blocked.length > 0 && (
        <section className={`${card} border-red-300`}>
          <h2 className="font-semibold text-red-800">Fix this before acting. The action list is blocked.</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-zinc-700">{blocked.map((b) => <li key={b}>{b}</li>)}</ul>
          <div className="mt-3 flex items-end gap-3">
            <label className="text-sm">
              <span className="font-medium">CDMS units in stock</span>
              <input className={`${input} mt-1 w-32`} value={p.cdmsCount} onChange={(e) => p.setCdmsCount(e.target.value)} />
            </label>
            <button className={secondary} onClick={p.onBack}>← Back to mapping</button>
          </div>
        </section>
      )}

      {blocked.length === 0 && !p.actions && !p.busy && (
        <section className={card}>
          <p className="text-sm">The checks pass. <button className={primary} onClick={p.onDraft}>Draft the action list</button></p>
        </section>
      )}

      {blocked.length === 0 && topOrders.length > 0 && (
        <section className={`${card} border-emerald-300 bg-emerald-50`}>
          <h2 className="mb-3 font-semibold text-emerald-900">Reorder now</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {topOrders.map((a) => {
              const v = byId.get(a.variant_id)!;
              return (
                <div key={a.variant_id} className="rounded-lg bg-white p-3 shadow-sm">
                  <div className="text-sm font-semibold">{v.label}</div>
                  <div className="mt-1 text-xs text-emerald-800">{IMPACT_LABEL[a.impact_metric](v)}</div>
                  <p className="mt-2 text-sm text-zinc-700">{p.rows[a.variant_id].reason}</p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {p.actions && blocked.length === 0 && (
        <section className={card}>
          <h2 className="mb-3 font-semibold">Action list <span className="font-normal text-zinc-500">· most urgent first · nothing happens until you approve</span></h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="text-left text-xs uppercase text-zinc-500">
                <tr><th className="py-2 pr-2">#</th><th className="pr-2">Variant</th><th className="pr-2">Action</th><th className="pr-2">Why</th><th className="pr-2">Impact (from script)</th><th>Decision</th></tr>
              </thead>
              <tbody>
                {p.actions.map((a, i) => {
                  const v = byId.get(a.variant_id)!;
                  const r = p.rows[a.variant_id];
                  return (
                    <tr key={a.variant_id} className="border-t border-zinc-100 align-top">
                      <td className="py-2 pr-2 text-zinc-500">{i + 1}</td>
                      <td className="py-2 pr-2">
                        <div className="font-medium">{v.label}</div>
                        <div className="text-xs text-zinc-500">{v.segment} · {v.units_in_stock} in stock</div>
                      </td>
                      <td className="py-2 pr-2">
                        {r.editing ? (
                          <div className="space-y-1">
                            <select className={input} value={r.action} onChange={(e) => p.updateRow(a.variant_id, { action: e.target.value as ActionItem["action"] })}>
                              {ACTIONS.map((x) => <option key={x}>{x}</option>)}
                            </select>
                            <input className={input} value={r.move} onChange={(e) => p.updateRow(a.variant_id, { move: e.target.value })} />
                          </div>
                        ) : (
                          <>
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold uppercase ${ACTION_STYLE[r.action]}`}>{r.action}</span>
                            <div className="mt-1 text-xs text-zinc-600">{r.move}</div>
                          </>
                        )}
                      </td>
                      <td className="max-w-sm py-2 pr-2">
                        {r.editing ? (
                          <textarea className={`${input} h-24`} value={r.reason} onChange={(e) => p.updateRow(a.variant_id, { reason: e.target.value })} />
                        ) : (
                          <p className="text-zinc-700">{r.reason}</p>
                        )}
                        {a.warnings.length > 0 && (
                          <ul className="mt-1 space-y-0.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
                            {a.warnings.map((w) => <li key={w}>⚠ {w}. Check before approving.</li>)}
                          </ul>
                        )}
                      </td>
                      <td className="py-2 pr-2 text-xs text-zinc-700">{IMPACT_LABEL[a.impact_metric](v)}</td>
                      <td className="py-2">
                        {r.editing ? (
                          <button className={primary} onClick={() => p.updateRow(a.variant_id, { editing: false, status: "edited" })}>Save</button>
                        ) : r.status === "pending" ? (
                          <div className="flex gap-2">
                            <button className={`${btn} bg-emerald-600 px-3 text-white hover:bg-emerald-700`} onClick={() => p.updateRow(a.variant_id, { status: "approved" })}>Approve</button>
                            <button className={`${secondary} px-3`} onClick={() => p.updateRow(a.variant_id, { editing: true })}>Edit</button>
                          </div>
                        ) : (
                          <div className="text-xs">
                            <span className="font-semibold text-emerald-700">✓ {r.status === "edited" ? "Edited & approved" : "Approved"}</span>
                            <button className="ml-2 text-zinc-500 underline" onClick={() => p.updateRow(a.variant_id, { editing: true })}>change</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className={card}>
        <h2 className="mb-1 font-semibold">Ageing by variant</h2>
        <p className="mb-3 text-xs text-zinc-500">Every number here comes from the calculation script. Sales speed uses the last 90 days; holding cost uses {p.settings.interestRatePct}% a year floor-plan interest.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs uppercase text-zinc-500">
              <tr>
                <th className="py-2 pr-2">Variant</th><th className="pr-2 text-right">Stock</th><th className="pr-2 text-right">0–30</th><th className="pr-2 text-right">31–60</th>
                <th className="pr-2 text-right">61–90</th><th className="pr-2 text-right">90+</th><th className="pr-2 text-right">Oldest</th><th className="pr-2 text-right">Sold 90d</th>
                <th className="pr-2 text-right">Days supply</th><th className="pr-2 text-right">Holding/day</th><th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {variants.map((v) => (
                <tr key={v.id} className="border-t border-zinc-100">
                  <td className="py-1.5 pr-2"><div className="font-medium">{v.label}</div><div className="text-xs text-zinc-500">{v.segment}</div></td>
                  <td className="pr-2 text-right">{v.units_in_stock}</td>
                  <td className="pr-2 text-right">{v.band_0_30 || "·"}</td>
                  <td className="pr-2 text-right">{v.band_31_60 || "·"}</td>
                  <td className={`pr-2 text-right ${v.band_61_90 ? "font-semibold text-amber-700" : ""}`}>{v.band_61_90 || "·"}</td>
                  <td className={`pr-2 text-right ${v.band_90_plus ? "font-semibold text-red-700" : ""}`}>{v.band_90_plus || "·"}</td>
                  <td className="pr-2 text-right">{v.oldest_age_days ?? "–"}{v.oldest_age_days !== null && "d"}</td>
                  <td className="pr-2 text-right">{v.sold_last_90}</td>
                  <td className="pr-2 text-right">{v.days_of_supply === null ? "no sales" : v.days_of_supply}</td>
                  <td className="pr-2 text-right">{rupees(v.holding_cost_per_day)}</td>
                  <td className="space-x-1 whitespace-nowrap">
                    {v.flag_90 ? <Chip tone="red">90+ days</Chip> : v.flag_60 && <Chip tone="amber">60+ days</Chip>}
                    {v.flag_slow_mover && <Chip tone="orange">slow</Chip>}
                    {v.flag_stockout_risk && <Chip tone="emerald">stockout risk</Chip>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Problems with the export that make the numbers untrustworthy. Any of these blocks the action list. */
function blockers(a: Analysis, cdmsCount: string): string[] {
  const out: string[] = [];
  const { units_in_stock, stock_bad_dates } = a.totals;
  if (units_in_stock === 0) out.push("The stock export has no vehicles in stock after removing sold rows. Check the file and the status column.");
  if (!cdmsCount.trim()) out.push("Enter the CDMS unit count so the export can be checked against it.");
  else if (String(units_in_stock) !== cdmsCount.trim())
    out.push(`The export gives ${units_in_stock} vehicles in stock but your CDMS says ${cdmsCount.trim()}. In-transit vehicles may be missing, or sold units may still be listed, so ages and supply would be off. Re-export, or correct the CDMS figure if it was mistyped.`);
  if (stock_bad_dates > 0) out.push(`${stock_bad_dates} vehicles have an inward date that couldn't be read, so their age is unknown. Check the date column and date order on the mapping step.`);
  return out;
}

function Note({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">{children}</div>;
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "orange" }) {
  return (
    <div className={`${card} ${tone === "orange" ? "border-orange-300 bg-orange-50" : ""}`}>
      <div className="text-xs uppercase tracking-wide text-zinc-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone === "orange" ? "text-orange-800" : ""}`}>{value}</div>
      {sub && <div className="text-xs text-zinc-500">{sub}</div>}
    </div>
  );
}

function Chip({ tone, children }: { tone: "red" | "amber" | "orange" | "emerald"; children: React.ReactNode }) {
  const tones = { red: "bg-red-100 text-red-800", amber: "bg-amber-100 text-amber-800", orange: "bg-orange-100 text-orange-800", emerald: "bg-emerald-100 text-emerald-800" };
  return <span className={`rounded-full px-2 py-0.5 text-xs ${tones[tone]}`}>{children}</span>;
}
