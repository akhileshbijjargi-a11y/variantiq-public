"use client";

import { Loader2, MessageCircle, Send, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Analysis, Settings } from "@/lib/metrics";
import type { CheckedAction } from "@/lib/schemas";

type Msg = { role: "user" | "assistant"; content: string };
const SUGGESTIONS = ["Which variants should I clear first?", "What will run out before the next delivery?", "Why is holding cost high this week?"];

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
  if (!res.ok) throw new Error(data.error ?? `Server error ${res.status}`);
  return data as T;
}

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export default function AgentChat({ analysis, settings, actions }: { analysis: Analysis; settings: Settings; actions: CheckedAction[] | null }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [doneFor, setDoneFor] = useState<CheckedAction[] | null>(null);
  const [failedFor, setFailedFor] = useState<CheckedAction[] | null>(null);
  const [error, setError] = useState("");
  const runId = useMemo(() => crypto.randomUUID(), [analysis]); // eslint-disable-line react-hooks/exhaustive-deps
  const bottom = useRef<HTMLDivElement>(null);

  // Push the calculated table (and drafted actions) to Pinecone whenever they change
  useEffect(() => {
    if (!actions) return;
    let cancelled = false;
    post("/api/agent/index", { runId, table: analysis.variants, actions })
      .then(() => !cancelled && setDoneFor(actions))
      .catch((e) => { if (!cancelled) { setFailedFor(actions); setError((e as Error).message); } });
    return () => { cancelled = true; };
  }, [runId, analysis, actions]);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, busy]);

  const digest = useMemo(() => {
    const { variants: v, totals: t } = analysis;
    const top = (arr: typeof v, n = 5) => arr.slice(0, n).map((x) => x.label + " " + x.spec).join("; ");
    return [
      `As of ${settings.asOf}. Floor-plan interest ${settings.interestRatePct}% a year; lead time ${settings.leadTimeDays} days; cover ${settings.coverDays} days.`,
      `Totals: ${t.units_in_stock} units in stock across ${v.length} variants; ${t.units_aged_60_plus} units aged over 60 days; holding cost ${inr(t.holding_cost_per_day)}/day, of which ${inr(t.holding_cost_per_day_slow)}/day is slow movers.`,
      `Costliest to hold: ${top([...v].sort((a, b) => b.holding_cost_per_day - a.holding_cost_per_day))}.`,
      `Stockout risk: ${top(v.filter((x) => x.flag_stockout_risk), 8) || "none"}.`,
      `Slow movers: ${top(v.filter((x) => x.flag_slow_mover), 8) || "none"}.`,
    ].join("\n");
  }, [analysis, settings]);

  async function send(q: string) {
    const content = q.trim();
    if (!content || busy) return;
    const next: Msg[] = [...messages, { role: "user", content }];
    setMessages(next); setText(""); setBusy(true); setError("");
    try {
      const { answer } = await post<{ answer: string }>("/api/agent", { runId, messages: next, digest });
      setMessages([...next, { role: "assistant", content: answer }]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-full bg-indigo-600 px-4 py-3 text-sm font-medium text-white shadow-lg shadow-indigo-900/30 hover:bg-indigo-700">
        <MessageCircle className="h-4 w-4" /> Ask VariantIQ
      </button>
    );
  }

  const ready = !!actions && doneFor === actions;
  const failed = !!actions && failedFor === actions;
  return (
    <div className="fixed bottom-5 right-5 z-50 flex h-[32rem] max-h-[80vh] w-[22rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <div className="flex items-center justify-between bg-slate-950 px-4 py-3 text-white">
        <span className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-sky-400" /> VariantIQ assistant</span>
        <button onClick={() => setOpen(false)} aria-label="Close"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        {!actions && <p className="text-slate-500">Draft the action list first, then ask me about your stock.</p>}
        {actions && !ready && !failed && <p className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading this week&apos;s stock into memory…</p>}
        {ready && messages.length === 0 && (
          <div className="space-y-2">
            <p className="text-slate-600">Ask about this week&apos;s stock. I answer only from the calculated table.</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => send(s)} className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-slate-700 hover:bg-slate-50">{s}</button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-8 rounded-xl bg-indigo-600 px-3 py-2 text-white" : "mr-8 whitespace-pre-wrap rounded-xl bg-slate-100 px-3 py-2 text-slate-800"}>{m.content}</div>
        ))}
        {busy && <p className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Thinking…</p>}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{error}</p>}
        <div ref={bottom} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex gap-2 border-t border-slate-200 p-3">
        <input value={text} onChange={(e) => setText(e.target.value)} disabled={!ready} placeholder={ready ? "Ask about your stock…" : "Waiting for the action list…"}
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50" />
        <button disabled={!ready || busy || !text.trim()} className="rounded-lg bg-indigo-600 px-3 text-white disabled:opacity-50" aria-label="Send"><Send className="h-4 w-4" /></button>
      </form>
    </div>
  );
}
