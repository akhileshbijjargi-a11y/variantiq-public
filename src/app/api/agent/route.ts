// The VariantIQ assistant: retrieves relevant variants + playbook notes from Pinecone, then answers with Gemini.
import { AIError, chatAI } from "@/lib/ai";
import { PLAYBOOK_NS, search } from "@/lib/pinecone";

export const maxDuration = 60;

const SYSTEM = `You are the VariantIQ assistant for the inventory manager of a Tata Motors dealership in India.
Answer questions about this week's stock using ONLY the context below: a digest, retrieved variant rows and playbook notes. All numbers were calculated by script.
Rules:
- Quote numbers exactly as they appear in the context. Never calculate, estimate or invent a number (no sums, averages, percentages).
- If the context doesn't contain the answer, say so and suggest what to look at in the app. Don't guess.
- You advise only; the manager approves every action. Write money as rupees with Indian commas. Be brief and plain, no database field names.`;

type Msg = { role: "user" | "assistant"; content: string };

export async function POST(request: Request) {
  try {
    const { runId, messages, digest } = (await request.json()) as { runId: string; messages: Msg[]; digest: string };
    if (!/^[\w-]{8,64}$/.test(runId ?? "") || !Array.isArray(messages) || messages.length === 0) return Response.json({ error: "Bad request." }, { status: 400 });
    const recent = messages.slice(-10).map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
    const question = [...recent].reverse().find((m) => m.role === "user")?.content ?? "";
    const [rows, notes] = await Promise.all([search(`run-${runId}`, question, 8), search(PLAYBOOK_NS, question, 3)]);
    const system = `${SYSTEM}\n\nDIGEST:\n${String(digest).slice(0, 4000)}\n\nRETRIEVED VARIANTS:\n${rows.join("\n") || "(none)"}\n\nPLAYBOOK:\n${notes.join("\n") || "(none)"}`;
    return Response.json({ answer: await chatAI({ system, messages: recent }) });
  } catch (error) {
    if (error instanceof AIError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
