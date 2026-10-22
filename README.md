# VariantIQ

VariantIQ turns a weekly vehicle stock export into a ranked, explained list of which variants to **order, hold or clear**. The inventory manager approves each line.

It's built for the inventory manager of a Tata Motors dealership in India that sells passenger cars, EVs and commercial vehicles (Ace, Intra, Yodha). It's for internal use.

## Job to be done

> When I get this week's stock export, I want to see how much money per day is stuck in slow Tata variants and which variants to reorder before the next allocation, with a reason I can check, so I can make the order/hold/clear decision in minutes instead of digging through spreadsheets.

**Magic moment:** a manager drops in a raw export, and within a minute sees ₹/day tied up in slow variants plus the three variants to reorder now, each with its reason.

### The 3 tests

All test inputs are in [`test-data/`](test-data/).

| # | Input | Pass when |
|---|---|---|
| 1 | Tata CDMS export (`test1_*`, also built in as "Use the sample…"). It has codes like `CRTV+ PS 1.2T PET DCA` and `ACCOMP iCNG`, plus 2 sold rows still listed. The CDMS count is 49. | Under a minute, it shows ₹/day in slow variants, the 3 variants to reorder with reasons, 12 correctly matched variants, and a matching count check. |
| 2 | A different Tata export the app has never seen (`test2_*`). It has different headers, year-first and `28-Apr-26` dates, `₹ 17,45,000.00` prices, `DCA`/`AMT` gearbox codes and EVs. The CDMS count is 27. | Columns and the 8 variants are matched correctly, and the right 3 reorders appear: Nexon Pure AMT, Curvv Accomplished S DCA, Punch EV. |
| 3 | The wrong file: a customer enquiry list (`test3_*`) uploaded as the stock export, with a real sales file. The CDMS count is 49. | No action list is produced. The app stops and says why. |

**Last run (Oct 22, 2026, Tata data):** Test 1 passed (12/12 variants, 0 warnings) and Test 2 passed in 43s (8/8 variants, 0 warnings). Test 3 passed on the earlier data; its blocking logic is unchanged. The Test 3 caveat is listed under [known gaps](#known-gaps).

## Current workflow → future workflow

| Today | With VariantIQ |
|---|---|
| The manufacturer hands out build slots once a month based on past sales. The dealer accepts slow sellers to protect future allocation. | Unchanged, but the manager now takes variant-level evidence to the factory rep. |
| Reports are pulled from the CDMS and assembled by hand in Excel. | **Gone.** Upload the raw stock and sales CSVs. |
| Variant names differ between the CDMS stock export and billing (`CRTV+ PS 1.2T PET DCA` vs "Nexon Creative Plus PS DCT"), and get reconciled by eye. | **Gone.** AI maps the columns and names, and the manager confirms. |
| Days on lot are checked separately, often only for used cars. Aged stock is found late, sometimes only at the annual write-down. | **Gone.** Every variant gets age bands, days of supply and ₹/day holding cost. |
| Which variant to order, hold or clear is decided from gut feel and is undocumented. | **New:** a ranked order/hold/clear list with a reason and impact for each variant. |
| The manager decides. | **Stays human:** the manager approves or edits every line. |

## Architecture: Input → AI → Logic → Action → Output

```
INPUT (code)        Stock CSV + sales CSV + CDMS unit count + assumptions
                    → files that are empty, junk or have fewer than 3 columns are rejected
        │
AI call 1           Map columns and date order; match messy names to
(Gemini)            brand / model / variant / fuel / gearbox / segment
                    → the manager confirms, with example values and parsed dates shown
        │
LOGIC (code)        Age bands, days of supply, ₹/day holding cost, 60/90-day flags,
src/lib/metrics.ts  stockout risk, suggested order quantity
                    → BLOCK if the count ≠ CDMS, any inward date is unreadable, or 0 units
        │
AI call 2           Order / hold / clear + move + reason, from the calculated table only
(Gemini)            → code checks every row and shows a ⚠ for any problem
        │
OUTPUT              ₹/day in slow variants · units 60+ days · stock value · count check ·
                    "Reorder now" + "Clear these first" · stock-age chart ·
                    passenger vs commercial · action list (filter, Approve / Edit) · ageing table
```

The AI never computes a number. Every figure comes from `src/lib/metrics.ts`. The AI only maps names and explains the table.

### Where AI is used, and why

| Step | Who | Why not a simple rule |
|---|---|---|
| Map columns and date order | AI | Every system names columns differently ("GRN Date", "Receipt Date", "Inward Dt"). A lookup table breaks with every new export. |
| Match vehicle names | AI | "CRTV+ PS 1.2T PET DCA", "Nexon Creative+ PS Petrol DCA" and "Nexon Creative Plus PS 1.2 Turbo DCT" are one variant. Tata codes (CRTV, ACCOMP, DCA, iCNG, .ev, LR) change with every model year. |
| Ages, supply, cost, flags, quantities | Code | Maths has to be exact and repeatable. |
| Order / hold / clear and the reason | AI | It's a judgement call. A 75-day Intra V30 suits a fleet deal, while a 75-day Altroz needs a retail discount. One rule would treat them the same. |
| Safety checks | Code | These are fixed rules: count check, unreadable dates, numbers not in the table, actions that contradict the flags. |

### What stays human
- Confirming or fixing every column, the date order and every vehicle-name match.
- Entering the CDMS unit count and the assumptions: floor-plan interest, lead time and cover days.
- Approving or editing every action. The app places no orders and sends nothing.

### Why these tools

| Tool | Why |
|---|---|
| **Next.js + TypeScript** | One project holds the upload page, the API routes and the numbers script, and the same metrics code runs in the browser and on the server. |
| **Gemini 3.8 Flash via OpenRouter** | The AI key available for this hackathon is an OpenRouter key limited to Google models. Flash is fast enough for the one-minute goal, and it supports strict JSON output so each answer is checked against a schema. The original scope named Claude. |
| **Papaparse + Zod** | Reliable CSV parsing, and validation of every AI answer against a schema. |
| **GitHub + Vercel** | The code and versioned prompts (`src/prompts/index.ts`) live in GitHub, and every push redeploys on Vercel. |
| **No n8n (scope change)** | The scope put the maths and logging in n8n. For the MVP, the maths is a plain TypeScript module in the app, which is simpler to run and test. Logging decisions was cut because none of the 3 tests need it. |

### Failure cases and what the app does

| Failure | What happens |
|---|---|
| Empty file, headers only, junk or a renamed .xlsx | Rejected at upload with a plain message |
| A date column or the date order is wrong | The mapping screen shows "18-10-2026 → can't read · 32 of 53 unreadable" in red. Any unreadable inward date **blocks** the action list. |
| Sold units still listed, in-transit units missing, or no CDMS count | Count check: "51 counted · CDMS 53". The action list is **blocked**. |
| No cost column | Uses the fallback ₹/day, with a note saying how many vehicles that affects |
| AI matches names wrongly | Guesses are highlighted with a note. Code flags gearbox contradictions, and the variant count is shown. |
| AI invents or borrows a number | ⚠ on that row: "Numbers not in this variant's calculated row" |
| AI action contradicts the script (order a slow mover, clear a stockout) | ⚠ on that row |
| AI skips a variant | The row is still shown, marked "decide manually" with a ⚠ |
| AI is slow or down, rate limited, bad key, or out of credit | A clear message, and you can retry. There's a 55-second limit per call. |

### Known gaps
- When the action list is blocked, the headline cards and ageing table still show numbers calculated from the bad file.
- A wrong file (for example an enquiry list) is only flagged in the AI's note. The hard stops are the missing date column and the count check.
- Gemini's speed varies: a full run usually takes 25–60s.
- Holding cost is floor-plan interest only, at an editable assumed rate (10% a year by default).

## Run it locally

You need Node.js 20 or newer and an [OpenRouter](https://openrouter.ai) API key.

```bash
git clone https://github.com/akhileshbijjargi-a11y/variantiq-public.git
```

```bash
cd variantiq-public && npm install
```

```bash
cp .env.example .env.local
```

Open `.env.local` and paste your key after `OPENROUTER_API_KEY=`. The file is git-ignored, so it's never committed.

```bash
npm run dev
```

Open http://localhost:3000, click **"Use the sample Tata Motors exports"**, then **"Map columns and names"**. To run Tests 2 and 3, upload the files from `test-data/` instead.

| Variable | Purpose |
|---|---|
| `OPENROUTER_API_KEY` | Required |
| `AI_MODEL` | Optional. Defaults to `google/gemini-3.8-flash`. |

To regenerate the sample data, run `node scripts/make-sample.mjs`.
