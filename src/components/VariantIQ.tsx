"use client";

import {
  AlertTriangle, ArrowLeft, ArrowRight, BarChart3, Calculator, CalendarDays, Car, Check, CheckCircle2, Clock, Columns3,
  FileSpreadsheet, Gauge, IndianRupee, Info, Layers, ListChecks, Loader2, PackagePlus, Pencil, Percent, RefreshCw,
  ShieldCheck, Sparkles, Tag, Timer, Truck, Upload, Wallet, type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import AgentChat from "@/components/AgentChat";
import { analyze, parseDate, rawName, variantKey, type Analysis, type Settings, type VariantMetrics } from "@/lib/metrics";
import { fileProblem, parseCsv, type ParsedFile } from "@/lib/csv";
import { ACTIONS, type ActionItem, type CheckedAction, type ColumnMapping, type NameMatch } from "@/lib/schemas";

type Step = "upload" | "mapping" | "results";
type RowState = { status: "pending" | "approved" | "edited"; action: ActionItem["action"]; move: string; reason: string; editing: boolean };

const SAMPLE_CDMS_COUNT = "49";
const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const lakh = (n: number) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : `₹${(n / 1e5).toFixed(1)} L`);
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
      setCdmsCount(SAMPLE_CDMS_COUNT);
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
    <div className="flex min-h-full flex-col">
      <header className="border-b border-white/10 bg-slate-950 text-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-sky-400 to-indigo-600 shadow-lg shadow-indigo-900/40">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <div className="text-lg font-semibold tracking-tight">VariantIQ</div>
              <div className="text-xs text-slate-400">Tata Motors dealership · Inventory intelligence</div>
            </div>
          </div>
          <Steps step={step} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {error && (
          <Banner tone="red" icon={AlertTriangle}>{error}</Banner>
        )}
        {busy && (
          <Banner tone="blue" icon={Loader2} spin>{busy}</Banner>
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
        {step === "results" && analysis && <AgentChat analysis={analysis} settings={settings} actions={actions} />}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-slate-500 sm:px-6">
          <span className="flex items-center gap-1.5"><Gauge className="h-3.5 w-3.5" /> VariantIQ · for internal use</span>
          <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" /> Every number is calculated by script. AI only maps names and explains. You approve every action.</span>
        </div>
      </footer>
    </div>
  );
}

// ---------- shared UI ----------

const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/60";
const input = "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100";
const btn = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const primary = `${btn} bg-indigo-600 text-white shadow-sm hover:bg-indigo-700`;
const secondary = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;

function Steps({ step }: { step: Step }) {
  const items: [Step, string, LucideIcon][] = [["upload", "Upload", Upload], ["mapping", "Confirm mapping", Columns3], ["results", "Review actions", ListChecks]];
  const at = items.findIndex(([s]) => s === step);
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs">
      {items.map(([s, label, Icon], i) => (
        <li key={s} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 ${i === at ? "bg-white text-slate-900" : i < at ? "bg-white/15 text-white" : "bg-white/5 text-slate-400"}`}>
          {i < at ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
          {label}
        </li>
      ))}
    </ol>
  );
}

function Banner({ tone, icon: Icon, spin, children }: { tone: "red" | "blue" | "amber"; icon: LucideIcon; spin?: boolean; children: React.ReactNode }) {
  const tones = {
    red: "border-red-200 bg-red-50 text-red-800",
    blue: "border-indigo-200 bg-indigo-50 text-indigo-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
  };
  return (
    <div className={`mb-4 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${tones[tone]}`}>
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${spin ? "animate-spin" : ""}`} />
      <div>{children}</div>
    </div>
  );
}

function SectionTitle({ icon: Icon, title, sub, tone = "slate" }: { icon: LucideIcon; title: string; sub?: React.ReactNode; tone?: "slate" | "emerald" | "orange" | "indigo" }) {
  const tones = { slate: "bg-slate-100 text-slate-700", emerald: "bg-emerald-100 text-emerald-700", orange: "bg-orange-100 text-orange-700", indigo: "bg-indigo-100 text-indigo-700" };
  return (
    <div className="mb-4 flex items-start gap-3">
      <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tones[tone]}`}><Icon className="h-4.5 w-4.5" /></div>
      <div>
        <h2 className="font-semibold text-slate-900">{title}</h2>
        {sub && <p className="text-sm text-slate-500">{sub}</p>}
      </div>
    </div>
  );
}

function NumberField({ icon: Icon, label, value, onChange, hint }: { icon: LucideIcon; label: string; value: number; onChange: (n: number) => void; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="flex items-center gap-1.5 font-medium text-slate-700"><Icon className="h-3.5 w-3.5 text-slate-400" />{label}</span>
      <input type="number" className={`${input} mt-1`} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

// ---------- step 1: upload ----------

function FileBox({ label, help, file, onFile }: { label: string; help: string; file: ParsedFile | null; onFile: (f: File | undefined) => void }) {
  return (
    <label className={`group block cursor-pointer rounded-xl border-2 border-dashed p-4 transition ${file ? "border-emerald-300 bg-emerald-50/50" : "border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40"}`}>
      <div className="flex items-center gap-3">
        <div className={`grid h-10 w-10 place-items-center rounded-lg ${file ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500 group-hover:bg-indigo-100 group-hover:text-indigo-600"}`}>
          {file ? <CheckCircle2 className="h-5 w-5" /> : <FileSpreadsheet className="h-5 w-5" />}
        </div>
        <div>
          <span className="block text-sm font-semibold text-slate-800">{label}</span>
          <span className="block text-xs text-slate-500">{help}</span>
        </div>
      </div>
      <input type="file" accept=".csv,text/csv" className="mt-3 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white" onChange={(e) => onFile(e.target.files?.[0])} />
      {file && <span className="mt-2 block text-xs font-medium text-emerald-700">{file.name}: {file.rows.length} rows, {file.headers.length} columns</span>}
    </label>
  );
}

const HOW_IT_WORKS: [LucideIcon, string, string][] = [
  [Upload, "Upload", "Drop in this week's stock and sales CSVs from your CDMS, exactly as exported."],
  [Sparkles, "AI maps it", "Gemini matches messy columns and Tata variant names. You confirm."],
  [Calculator, "Script calculates", "Age bands, days of supply and ₹/day holding cost for every variant."],
  [ListChecks, "You decide", "A ranked order / hold / clear list with reasons. Approve or edit each one."],
];

function UploadStep(p: {
  stock: ParsedFile | null; sales: ParsedFile | null; settings: Settings; setSettings: (s: Settings) => void;
  cdmsCount: string; setCdmsCount: (s: string) => void; onStock: (f?: File) => void; onSales: (f?: File) => void;
  onSample: () => void; onNext: () => void; busy: boolean;
}) {
  const s = p.settings;
  const set = (patch: Partial<Settings>) => p.setSettings({ ...s, ...patch });
  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 p-6 text-white shadow-xl sm:p-8">
        <div className="max-w-2xl">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs text-sky-200"><Sparkles className="h-3.5 w-3.5" /> Weekly stock review</span>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Know which Tata variants to order, hold or clear, in about a minute.</h1>
          <p className="mt-2 text-sm text-slate-300">See how much money per day is tied up in slow stock, and which variants will run out before the next allocation.</p>
        </div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {HOW_IT_WORKS.map(([Icon, title, text], i) => (
            <div key={title} className="rounded-2xl border border-white/10 bg-white/5 p-4">
              <div className="flex items-center gap-2">
                <div className="grid h-8 w-8 place-items-center rounded-lg bg-white/10"><Icon className="h-4 w-4 text-sky-300" /></div>
                <span className="text-xs text-slate-400">Step {i + 1}</span>
              </div>
              <div className="mt-2 text-sm font-semibold">{title}</div>
              <div className="mt-1 text-xs leading-relaxed text-slate-300">{text}</div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className={`${card} lg:col-span-2`}>
          <SectionTitle icon={Upload} tone="indigo" title="Upload this week's exports" sub="Raw CSVs straight from your CDMS. Messy column and vehicle names are fine." />
          <div className="grid gap-3 sm:grid-cols-2">
            <FileBox label="Stock export" help="One row per vehicle in stock" file={p.stock} onFile={p.onStock} />
            <FileBox label="Sales history" help="One row per vehicle sold, last 90+ days" file={p.sales} onFile={p.onSales} />
          </div>
          <button className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-900" onClick={p.onSample}>
            <Sparkles className="h-4 w-4" /> No files handy? Use the sample Tata Motors exports
          </button>
          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <label className="block max-w-xs text-sm">
              <span className="flex items-center gap-1.5 font-medium text-slate-700"><ShieldCheck className="h-4 w-4 text-emerald-600" /> Units in stock according to your CDMS</span>
              <input className={`${input} mt-1`} inputMode="numeric" value={p.cdmsCount} onChange={(e) => p.setCdmsCount(e.target.value)} placeholder={`e.g. ${SAMPLE_CDMS_COUNT}`} />
            </label>
            <p className="mt-1.5 text-xs text-slate-500">We check our count against this. A mismatch blocks the action list until it&apos;s fixed.</p>
          </div>
          <button className={`${primary} mt-5`} disabled={!p.stock || !p.sales || p.busy} onClick={p.onNext}>
            Map columns and names <ArrowRight className="h-4 w-4" />
          </button>
        </section>
        <section className={card}>
          <SectionTitle icon={Calculator} title="Assumptions" sub="Used by the calculation script." />
          <div className="space-y-3">
            <label className="block text-sm">
              <span className="flex items-center gap-1.5 font-medium text-slate-700"><CalendarDays className="h-3.5 w-3.5 text-slate-400" />As of date</span>
              <input type="date" className={`${input} mt-1`} value={s.asOf} onChange={(e) => set({ asOf: e.target.value })} />
              <span className="mt-1 block text-xs text-slate-500">Leave blank to use today</span>
            </label>
            <NumberField icon={Percent} label="Floor-plan interest (% a year)" value={s.interestRatePct} onChange={(n) => set({ interestRatePct: n })} hint="Holding cost per day = vehicle cost × rate ÷ 365" />
            <NumberField icon={IndianRupee} label="Fallback holding cost (₹/vehicle/day)" value={s.flatCostPerDay} onChange={(n) => set({ flatCostPerDay: n })} hint="Only used if the export has no cost column" />
            <NumberField icon={Timer} label="Tata lead time (days)" value={s.leadTimeDays} onChange={(n) => set({ leadTimeDays: n })} />
            <NumberField icon={Layers} label="Cover after restock (days)" value={s.coverDays} onChange={(n) => set({ coverDays: n })} />
          </div>
        </section>
      </div>
    </div>
  );
}

// ---------- step 2: mapping ----------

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
        <span className={unreadable ? "text-red-700" : "text-emerald-700"}>
          {first} → {ms === null ? "can't read" : showDate(ms)}
          {unreadable > 0 && ` · ${unreadable} of ${values.length} unreadable`}
        </span>
      );
    }
    return <span>e.g. {first}</span>;
  };

  const columnTable = (part: "stock" | "sales", file: ParsedFile, fields: [string, string][]) => (
    <div className="rounded-xl border border-slate-200 p-4">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800">
        <FileSpreadsheet className="h-4 w-4 text-slate-400" />
        {part === "stock" ? "Stock export" : "Sales history"} <span className="truncate font-normal text-slate-500">({file.name})</span>
      </h3>
      <table className="w-full text-sm">
        <tbody>
          {fields.map(([field, label]) => (
            <tr key={field} className="border-t border-slate-100">
              <td className="py-1.5 pr-3 text-slate-600">{label}</td>
              <td className="py-1.5">
                <select className={input} value={(p.mapping[part] as Record<string, string | null>)[field] ?? ""} onChange={(e) => p.setColumn(part, field, e.target.value)}>
                  <option value="">— none —</option>
                  {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
                <div className="mt-0.5 truncate text-xs text-slate-500">{preview(part, file, field)}</div>
              </td>
            </tr>
          ))}
          <tr className="border-t border-slate-100">
            <td className="py-1.5 pr-3 text-slate-600">Date order</td>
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
    <div className="space-y-6">
      <section className={card}>
        <SectionTitle icon={Columns3} tone="indigo" title="Columns Gemini found" sub="Check each column against the example value shown under it." />
        {p.mapping.notes && (
          <div className="mb-4 flex items-start gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm text-indigo-900">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" /> <span>Gemini&apos;s note: {p.mapping.notes}</span>
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          {columnTable("stock", p.stock, STOCK_FIELDS)}
          {columnTable("sales", p.sales, SALES_FIELDS)}
        </div>
        {p.namesStale && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <AlertTriangle className="h-4 w-4" /> You changed a name column, so the vehicle names need matching again.
            <button className={secondary} disabled={p.busy} onClick={p.onRematch}><RefreshCw className="h-4 w-4" /> Re-match names</button>
          </div>
        )}
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <SectionTitle icon={Car} tone="indigo" title="Vehicle names → variants" sub="Rows with the same model, variant, fuel, gearbox and segment count as one variant." />
          <div className="flex gap-2 text-xs">
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">{p.names.length} names → <b>{variants}</b> variants</span>
            {review > 0 && <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-800">{review} to review</span>}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="py-2 pr-2">Name in file</th><th className="pr-2">Model</th><th className="pr-2">Variant</th><th className="pr-2">Fuel</th><th className="pr-2">Gearbox</th><th>Segment</th></tr>
            </thead>
            <tbody>
              {sorted.map((n) => (
                <tr key={n.raw} className={`border-t border-slate-100 align-top ${n.confidence === "low" ? "bg-amber-50/70" : ""}`}>
                  <td className="py-2 pr-2 font-mono text-xs text-slate-700">
                    {n.raw}
                    {n.note && <div className="mt-1 flex items-start gap-1 font-sans text-amber-800"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {n.note}</div>}
                  </td>
                  <td className="py-1.5 pr-2"><input className={input} value={n.model} onChange={(e) => edit(n.raw, { model: e.target.value })} /></td>
                  <td className="py-1.5 pr-2"><input className={input} value={n.variant} onChange={(e) => edit(n.raw, { variant: e.target.value })} /></td>
                  <td className="py-1.5 pr-2">
                    <select className={input} value={n.fuel} onChange={(e) => edit(n.raw, { fuel: e.target.value as NameMatch["fuel"] })}>
                      {["petrol", "diesel", "cng", "electric", "unknown"].map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td className="py-1.5 pr-2">
                    <select className={input} value={n.transmission} onChange={(e) => edit(n.raw, { transmission: e.target.value as NameMatch["transmission"] })}>
                      {["manual", "automatic", "unknown"].map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td className="py-1.5">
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

      <div className="flex flex-wrap gap-3">
        <button className={secondary} onClick={p.onBack}><ArrowLeft className="h-4 w-4" /> Back</button>
        <button className={primary} disabled={p.busy || p.namesStale} onClick={p.onConfirm}>Confirm mapping and calculate <ArrowRight className="h-4 w-4" /></button>
      </div>
    </div>
  );
}

// ---------- step 3: results ----------

const IMPACT_LABEL: Record<ActionItem["impact_metric"], (v: VariantMetrics) => string> = {
  holding_cost_per_day: (v) => `${rupees(v.holding_cost_per_day)}/day holding cost`,
  saving_if_aged_cleared_10_days_sooner: (v) => `${rupees(v.saving_if_aged_cleared_10_days_sooner)} saved if 60+ day units go 10 days sooner`,
  suggested_order_qty: (v) => `Order ${v.suggested_order_qty} units`,
  units_short_before_restock: (v) => `${v.units_short_before_restock} units short before restock`,
};

const ACTION_STYLE: Record<ActionItem["action"], { chip: string; icon: LucideIcon }> = {
  order: { chip: "bg-emerald-100 text-emerald-800 ring-emerald-200", icon: PackagePlus },
  hold: { chip: "bg-slate-100 text-slate-700 ring-slate-200", icon: Clock },
  clear: { chip: "bg-orange-100 text-orange-800 ring-orange-200", icon: Tag },
};

function SegmentIcon({ segment, className }: { segment: string; className?: string }) {
  const Icon = segment === "commercial" ? Truck : Car;
  return <Icon className={className} />;
}

function ResultsStep(p: {
  analysis: Analysis; settings: Settings; cdmsCount: string; setCdmsCount: (s: string) => void;
  actions: CheckedAction[] | null; rows: Record<string, RowState>; updateRow: (id: string, patch: Partial<RowState>) => void;
  busy: boolean; onDraft: () => void; onBack: () => void;
}) {
  const { variants, totals } = p.analysis;
  const byId = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);
  const [filter, setFilter] = useState<"all" | ActionItem["action"]>("all");
  const countOk = String(totals.units_in_stock) === p.cdmsCount.trim();
  const blocked = blockers(p.analysis, p.cdmsCount);
  const actions = p.actions ?? [];
  const topOrders = actions.filter((a) => p.rows[a.variant_id]?.action === "order").slice(0, 3);
  const topClears = actions.filter((a) => p.rows[a.variant_id]?.action === "clear").slice(0, 3);
  const stockValue = variants.reduce((a, v) => a + v.stock_value, 0);
  const decided = Object.values(p.rows).filter((r) => r.status !== "pending").length;
  const shown = actions.filter((a) => filter === "all" || p.rows[a.variant_id]?.action === filter);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi icon={IndianRupee} tone="orange" label="Tied up in slow variants" value={`${rupees(totals.holding_cost_per_day_slow)}/day`} sub={`of ${rupees(totals.holding_cost_per_day)}/day total holding cost`} />
        <Kpi icon={Clock} tone="amber" label="Units aged 60+ days" value={String(totals.units_aged_60_plus)} sub={`of ${totals.units_in_stock} in stock`} />
        <Kpi icon={Wallet} tone="indigo" label="Stock value" value={lakh(stockValue)} sub={`${variants.length} variants`} />
        <Kpi
          icon={ShieldCheck} tone={countOk ? "emerald" : "red"} label="Unit count check"
          value={`${totals.units_in_stock} · CDMS ${p.cdmsCount || "?"}`}
          sub={(countOk ? "Matches" : "Doesn't match. Action list blocked.") + (totals.rows_excluded_as_sold > 0 ? ` · ${totals.rows_excluded_as_sold} sold rows excluded` : "")}
        />
      </div>

      {totals.sales_bad_dates > 0 && <Banner tone="amber" icon={Info}>{totals.sales_bad_dates} sales rows were skipped because their date couldn&apos;t be read, so sales speed may be understated. Check the date order on the mapping step.</Banner>}
      {totals.cost_missing > 0 && <Banner tone="amber" icon={Info}>{totals.cost_missing} vehicles have no readable cost, so their holding cost uses the fallback of {rupees(p.settings.flatCostPerDay)}/day.</Banner>}

      {blocked.length > 0 && (
        <section className={`${card} border-red-300 ring-4 ring-red-50`}>
          <SectionTitle icon={AlertTriangle} title="Fix this before acting. The action list is blocked." />
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{blocked.map((b) => <li key={b}>{b}</li>)}</ul>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="font-medium text-slate-700">CDMS units in stock</span>
              <input className={`${input} mt-1 w-32`} value={p.cdmsCount} onChange={(e) => p.setCdmsCount(e.target.value)} />
            </label>
            <button className={secondary} onClick={p.onBack}><ArrowLeft className="h-4 w-4" /> Back to mapping</button>
          </div>
        </section>
      )}

      {blocked.length === 0 && !p.actions && !p.busy && (
        <section className={`${card} flex flex-wrap items-center justify-between gap-3`}>
          <span className="flex items-center gap-2 text-sm text-slate-700"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> The checks pass.</span>
          <button className={primary} onClick={p.onDraft}><Sparkles className="h-4 w-4" /> Draft the action list</button>
        </section>
      )}

      {blocked.length === 0 && (topOrders.length > 0 || topClears.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          <HighlightList title="Reorder now" sub="Will run short before the next Tata allocation" icon={PackagePlus} tone="emerald" items={topOrders} rows={p.rows} byId={byId} />
          <HighlightList title="Clear these first" sub="Aged stock costing the most interest" icon={Tag} tone="orange" items={topClears} rows={p.rows} byId={byId} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <AgeingChart variants={variants} />
        <SegmentSplit variants={variants} />
      </div>

      {p.actions && blocked.length === 0 && (
        <section className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionTitle icon={ListChecks} tone="indigo" title="Action list" sub="Most urgent first. Nothing happens until you approve." />
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700">{decided} of {actions.length} decided</span>
              <div className="flex rounded-lg border border-slate-200 p-0.5 text-xs">
                {(["all", ...ACTIONS] as const).map((f) => (
                  <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-3 py-1 capitalize ${filter === f ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                    {f} {f !== "all" && `(${actions.filter((a) => p.rows[a.variant_id]?.action === f).length})`}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="space-y-3">
            {shown.map((a) => (
              <ActionRow key={a.variant_id} rank={actions.indexOf(a) + 1} a={a} v={byId.get(a.variant_id)!} r={p.rows[a.variant_id]} update={(patch) => p.updateRow(a.variant_id, patch)} />
            ))}
          </div>
        </section>
      )}

      <section className={card}>
        <SectionTitle icon={BarChart3} title="Ageing by variant" sub={`Every number comes from the calculation script. Sales speed uses the last 90 days; holding cost uses ${p.settings.interestRatePct}% a year floor-plan interest.`} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-2">Variant</th><th className="pr-2 text-right">Stock</th><th className="pr-2 text-right">0–30</th><th className="pr-2 text-right">31–60</th>
                <th className="pr-2 text-right">61–90</th><th className="pr-2 text-right">90+</th><th className="pr-2 text-right">Oldest</th><th className="pr-2 text-right">Sold 90d</th>
                <th className="pr-2 text-right">Days supply</th><th className="pr-2 text-right">Holding/day</th><th>Flags</th>
              </tr>
            </thead>
            <tbody>
              {variants.map((v) => (
                <tr key={v.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="py-2 pr-2">
                    <div className="flex items-center gap-2">
                      <SegmentIcon segment={v.segment} className="h-4 w-4 shrink-0 text-slate-400" />
                      <div><div className="font-medium text-slate-900">{v.label}</div><div className="text-xs text-slate-500">{v.spec}</div></div>
                    </div>
                  </td>
                  <td className="pr-2 text-right font-medium">{v.units_in_stock}</td>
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

function Kpi({ icon: Icon, tone, label, value, sub }: { icon: LucideIcon; tone: "orange" | "amber" | "indigo" | "emerald" | "red"; label: string; value: string; sub: string }) {
  const tones = {
    orange: ["bg-orange-100 text-orange-700", "text-orange-800"],
    amber: ["bg-amber-100 text-amber-700", "text-slate-900"],
    indigo: ["bg-indigo-100 text-indigo-700", "text-slate-900"],
    emerald: ["bg-emerald-100 text-emerald-700", "text-slate-900"],
    red: ["bg-red-100 text-red-700", "text-red-800"],
  }[tone];
  return (
    <div className={`${card} ${tone === "red" ? "border-red-300 bg-red-50/60" : ""}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</span>
        <div className={`grid h-8 w-8 place-items-center rounded-lg ${tones[0]}`}><Icon className="h-4 w-4" /></div>
      </div>
      <div className={`mt-2 text-2xl font-semibold tracking-tight ${tones[1]}`}>{value}</div>
      <div className="mt-0.5 text-xs text-slate-500">{sub}</div>
    </div>
  );
}

function HighlightList({ title, sub, icon, tone, items, rows, byId }: {
  title: string; sub: string; icon: LucideIcon; tone: "emerald" | "orange"; items: CheckedAction[]; rows: Record<string, RowState>; byId: Map<string, VariantMetrics>;
}) {
  const accent = tone === "emerald" ? "text-emerald-700" : "text-orange-700";
  return (
    <section className={card}>
      <SectionTitle icon={icon} tone={tone} title={title} sub={sub} />
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing here this week.</p>
      ) : (
        <ol className="space-y-3">
          {items.map((a, i) => {
            const v = byId.get(a.variant_id)!;
            return (
              <li key={a.variant_id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-900 text-xs font-semibold text-white">{i + 1}</span>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{v.label}</div>
                      <div className="text-xs text-slate-500">{v.spec} · {v.units_in_stock} in stock</div>
                    </div>
                  </div>
                  <span className={`shrink-0 text-right text-xs font-semibold ${accent}`}>{IMPACT_LABEL[a.impact_metric](v)}</span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{rows[a.variant_id].reason}</p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function AgeingChart({ variants }: { variants: VariantMetrics[] }) {
  const bands = [
    { label: "0–30 days", n: variants.reduce((a, v) => a + v.band_0_30, 0), color: "bg-emerald-500" },
    { label: "31–60 days", n: variants.reduce((a, v) => a + v.band_31_60, 0), color: "bg-sky-500" },
    { label: "61–90 days", n: variants.reduce((a, v) => a + v.band_61_90, 0), color: "bg-amber-500" },
    { label: "90+ days", n: variants.reduce((a, v) => a + v.band_90_plus, 0), color: "bg-red-500" },
  ];
  const total = bands.reduce((a, b) => a + b.n, 0) || 1;
  const max = Math.max(...bands.map((b) => b.n), 1);
  return (
    <section className={`${card} lg:col-span-2`}>
      <SectionTitle icon={BarChart3} title="Stock age" sub="Vehicles in stock by days since inward. Floor-plan charges rise after 60 and 90 days." />
      <div className="mb-5 flex h-3 overflow-hidden rounded-full bg-slate-100">
        {bands.map((b) => b.n > 0 && <div key={b.label} className={b.color} style={{ width: `${(b.n / total) * 100}%` }} />)}
      </div>
      <div className="space-y-3">
        {bands.map((b) => (
          <div key={b.label} className="grid grid-cols-[104px_1fr_76px] items-center gap-3 text-sm">
            <span className="flex items-center gap-2 whitespace-nowrap text-slate-600"><span className={`h-2.5 w-2.5 rounded-full ${b.color}`} />{b.label}</span>
            <div className="h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${b.color}`} style={{ width: `${(b.n / max) * 100}%` }} /></div>
            <span className="text-right font-medium text-slate-900">{b.n} <span className="font-normal text-slate-500">({Math.round((b.n / total) * 100)}%)</span></span>
          </div>
        ))}
      </div>
    </section>
  );
}

function SegmentSplit({ variants }: { variants: VariantMetrics[] }) {
  const seg = (s: string) => {
    const vs = variants.filter((v) => v.segment === s);
    return {
      units: vs.reduce((a, v) => a + v.units_in_stock, 0),
      perDay: vs.reduce((a, v) => a + v.holding_cost_per_day, 0),
      slow: vs.filter((v) => v.flag_slow_mover).length,
      short: vs.filter((v) => v.flag_stockout_risk).length,
      variants: vs.length,
    };
  };
  const parts: [string, LucideIcon, ReturnType<typeof seg>][] = [["Passenger", Car, seg("passenger")], ["Commercial", Truck, seg("commercial")]];
  return (
    <section className={card}>
      <SectionTitle icon={Layers} title="Passenger vs commercial" />
      <div className="space-y-3">
        {parts.map(([name, Icon, s]) => (
          <div key={name} className="rounded-xl border border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Icon className="h-4 w-4 text-slate-500" />{name}</span>
              <span className="text-xs text-slate-500">{s.variants} variants</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <div><div className="text-slate-500">In stock</div><div className="text-base font-semibold text-slate-900">{s.units}</div></div>
              <div><div className="text-slate-500">Holding/day</div><div className="text-base font-semibold text-slate-900">{rupees(s.perDay)}</div></div>
              <div><div className="text-slate-500">Slow variants</div><div className="font-semibold text-orange-700">{s.slow}</div></div>
              <div><div className="text-slate-500">Stockout risk</div><div className="font-semibold text-emerald-700">{s.short}</div></div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function ActionRow({ rank, a, v, r, update }: { rank: number; a: CheckedAction; v: VariantMetrics; r: RowState; update: (patch: Partial<RowState>) => void }) {
  const style = ACTION_STYLE[r.action];
  const decided = r.status !== "pending";
  return (
    <div className={`rounded-xl border p-4 transition ${decided ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 hover:border-slate-300"}`}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)_auto] lg:items-start">
        <div className="flex items-start gap-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">{rank}</span>
          <div>
            <div className="flex items-center gap-1.5 font-semibold text-slate-900"><SegmentIcon segment={v.segment} className="h-4 w-4 text-slate-400" />{v.label}</div>
            <div className="text-xs text-slate-500">{v.spec} · {v.units_in_stock} in stock</div>
            <div className="mt-2 text-xs font-medium text-slate-700">{IMPACT_LABEL[a.impact_metric](v)}</div>
          </div>
        </div>

        <div>
          {r.editing ? (
            <div className="space-y-2">
              <div className="flex gap-2">
                <select className={`${input} w-32`} value={r.action} onChange={(e) => update({ action: e.target.value as ActionItem["action"] })}>
                  {ACTIONS.map((x) => <option key={x}>{x}</option>)}
                </select>
                <input className={input} value={r.move} onChange={(e) => update({ move: e.target.value })} />
              </div>
              <textarea className={`${input} h-20`} value={r.reason} onChange={(e) => update({ reason: e.target.value })} />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ring-1 ${style.chip}`}><style.icon className="h-3.5 w-3.5" />{r.action}</span>
                <span className="text-xs text-slate-500">{r.move}</span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700">{r.reason}</p>
            </>
          )}
          {a.warnings.length > 0 && (
            <ul className="mt-2 space-y-0.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
              {a.warnings.map((w) => <li key={w} className="flex items-start gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}. Check before approving.</li>)}
            </ul>
          )}
        </div>

        <div className="flex gap-2 lg:justify-end">
          {r.editing ? (
            <button className={primary} onClick={() => update({ editing: false, status: "edited" })}><Check className="h-4 w-4" /> Save</button>
          ) : !decided ? (
            <>
              <button className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`} onClick={() => update({ status: "approved" })}><Check className="h-4 w-4" /> Approve</button>
              <button className={secondary} onClick={() => update({ editing: true })}><Pencil className="h-4 w-4" /> Edit</button>
            </>
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" />{r.status === "edited" ? "Edited & approved" : "Approved"}</span>
              <button className="text-slate-500 underline" onClick={() => update({ editing: true })}>change</button>
            </div>
          )}
        </div>
      </div>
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

function Chip({ tone, children }: { tone: "red" | "amber" | "orange" | "emerald"; children: React.ReactNode }) {
  const tones = { red: "bg-red-100 text-red-800", amber: "bg-amber-100 text-amber-800", orange: "bg-orange-100 text-orange-800", emerald: "bg-emerald-100 text-emerald-800" };
  return <span className={`rounded-full px-2 py-0.5 text-xs ${tones[tone]}`}>{children}</span>;
}
