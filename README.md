# VariantIQ

Turns a weekly dealership stock export into a ranked, explained list of which vehicle variants to **order, hold or clear**, which the inventory manager approves.

1. **Upload** a stock CSV and a sales CSV straight from the dealer management system, or click "Use the sample…".
2. **Confirm the mapping.** The AI maps the messy columns and vehicle names, and the manager fixes anything wrong.
3. **Review actions.** A script calculates age bands, days of supply, holding cost per day, 60/90-day flags and stockout risk. The AI writes a reason for each order/hold/clear action from that table only. The manager approves or edits each row.

The AI never computes a number. Every figure comes from `src/lib/metrics.ts`, and code flags any number in an AI reason that isn't in the calculated table.

## Run locally

```bash
npm install
```

Create `.env.local` containing `OPENROUTER_API_KEY=<your key>`, then:

```bash
npm run dev
```

Open http://localhost:3000. For the sample data, the CDMS unit count is 51.

## Configuration

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Required. The AI calls go through OpenRouter. |
| `AI_MODEL` | Optional. Defaults to `google/gemini-3.8-flash`. |

Prompts are versioned in `src/prompts/index.ts`. To regenerate the sample data, run `node scripts/make-sample.mjs`.
