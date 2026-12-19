// Minimal Pinecone client (REST). The index uses Pinecone's hosted embedding model,
// so we send plain text and never need a separate embeddings provider.
import { AIError } from "@/lib/ai";

const CONTROL = "https://api.pinecone.io";
const VERSION = "2025-10";
export const INDEX_NAME = process.env.PINECONE_INDEX || "variantiq-knowledge";
export const PLAYBOOK_NS = "playbook";

function headers(extra: Record<string, string> = {}) {
  const key = process.env.PINECONE_API_KEY;
  if (!key) throw new AIError("The Pinecone API key is missing. Set PINECONE_API_KEY.", 500);
  return { "Api-Key": key, "X-Pinecone-API-Version": VERSION, ...extra };
}

let hostCache: string | null = null;

/** Index host, creating the index on first use if it doesn't exist yet. */
export async function indexHost(): Promise<string> {
  if (hostCache) return hostCache;
  let res = await fetch(`${CONTROL}/indexes/${INDEX_NAME}`, { headers: headers() });
  if (res.status === 404) {
    const created = await fetch(`${CONTROL}/indexes/create-for-model`, {
      method: "POST",
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        name: INDEX_NAME, cloud: "aws", region: "us-east-1",
        embed: { model: "llama-text-embed-v2", field_map: { text: "chunk_text" } },
      }),
    });
    if (!created.ok && created.status !== 409) throw new AIError(`Pinecone could not create the index (${created.status}).`);
    for (let i = 0; i < 20; i++) {
      res = await fetch(`${CONTROL}/indexes/${INDEX_NAME}`, { headers: headers() });
      if (res.ok && (await res.clone().json()).status?.ready) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  if (res.status === 401 || res.status === 403) throw new AIError("The Pinecone API key is invalid.", 500);
  if (!res.ok) throw new AIError(`Pinecone error ${res.status}.`);
  const host = (await res.json()).host as string | undefined;
  if (!host) throw new AIError("Pinecone index is not ready yet. Try again in a moment.", 503);
  return (hostCache = host);
}

export type PineRecord = { _id: string; chunk_text: string; [field: string]: string | number | boolean };

export async function upsert(namespace: string, records: PineRecord[]) {
  const host = await indexHost();
  // Pinecone accepts at most 96 records per upsert request for hosted-embedding indexes
  for (let i = 0; i < records.length; i += 90) {
    const body = records.slice(i, i + 90).map((r) => JSON.stringify(r)).join("\n");
    const res = await fetch(`https://${host}/records/namespaces/${encodeURIComponent(namespace)}/upsert`, {
      method: "POST", headers: headers({ "Content-Type": "application/x-ndjson" }), body,
    });
    if (!res.ok) throw new AIError(`Pinecone upsert failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
}

export async function search(namespace: string, text: string, topK: number): Promise<string[]> {
  const host = await indexHost();
  const res = await fetch(`https://${host}/records/namespaces/${encodeURIComponent(namespace)}/search`, {
    method: "POST", headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ query: { top_k: topK, inputs: { text } }, fields: ["chunk_text"] }),
  });
  if (!res.ok) throw new AIError(`Pinecone search failed (${res.status}).`);
  const data = await res.json();
  return (data?.result?.hits ?? []).map((h: { fields?: { chunk_text?: string } }) => h.fields?.chunk_text).filter(Boolean);
}
