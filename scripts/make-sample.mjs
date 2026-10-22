// Generates messy demo exports in public/sample/.
// Run: node scripts/make-sample.mjs
import { writeFileSync, mkdirSync } from "node:fs";

let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const AS_OF = new Date(Date.UTC(2026, 9, 22));
const daysAgo = (n) => new Date(AS_OF.getTime() - n * 86400000);
const dmy = (d, sep) =>
  [d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCFullYear()]
    .map((x) => String(x).padStart(2, "0"))
    .join(sep);

// stock: [make, model desc, variant desc] as the CDMS writes it
// sales: [brand, vehicle] as the billing sheet writes it
// inStock: list of ages in days; sold: units sold in the last 180 days, weighted to recent
const VARIANTS = [
  { stock: ["TATA MOTORS", "NEXON", "XZ+ PET AMT"], sales: ["Tata", ["Nexon XZ+ (P) AMT", "Nexon XZ Plus Petrol AT"]], cost: 1215000, ages: [4, 9], sold: 38 },
  { stock: ["TATA MOTORS", "NEXON", "XZ+ PET MT"], sales: ["Tata", ["Nexon XZ+ (P) MT", "Nexon XZ Plus Petrol Manual"]], cost: 1140000, ages: [12, 25, 33, 41], sold: 20 },
  { stock: ["TATA MOTORS", "NEXON", "SMART DSL MT"], sales: ["Tata", ["Nexon Smart (D) MT"]], cost: 1065000, ages: [68, 77, 84, 96, 103, 118], sold: 3 },
  { stock: ["TATA MOTORS", "PUNCH", "ADVENTURE PET MT"], sales: ["Tata", ["Punch Adventure (P)", "Punch Adv Petrol MT"]], cost: 765000, ages: [6], sold: 33 },
  { stock: ["TATA MOTORS", "ACE GOLD", "DSL BS6 MT CV"], sales: ["TATA MOTORS CV", ["Ace Gold Diesel", "ACE GOLD DSL"]], cost: 595000, ages: [10, 18, 27, 35, 52], sold: 22 },
  { stock: ["TATA MOTORS", "INTRA V30", "DSL MT CV"], sales: ["TATA MOTORS CV", ["Intra V30 Diesel"]], cost: 812000, ages: [61, 66, 75, 75, 88, 92, 109], sold: 4 },
  { stock: ["M&M", "XUV700", "AX7 D AT 7STR"], sales: ["Mahindra", ["XUV 700 AX7 Diesel AT 7 Seater", "XUV700 AX7 (D) Auto"]], cost: 2395000, ages: [3], sold: 27 },
  { stock: ["M&M", "XUV700", "AX5 P MT 5STR"], sales: ["Mahindra", ["XUV 700 AX5 Petrol MT"]], cost: 1790000, ages: [55, 63, 71, 82, 94, 101], sold: 5 },
  { stock: ["M&M", "BOLERO PIK-UP", "1.7T DSL MT"], sales: ["Mahindra CV", ["Bolero Pikup 1.7 T", "Bolero Pik Up 1.7T Diesel"]], cost: 948000, ages: [8, 14, 22, 29, 37, 44], sold: 30 },
  { stock: ["M&M", "SCORPIO-N", "Z8 D MT 7STR"], sales: ["Mahindra", ["Scorpio N Z8 Diesel MT", "Scorpio-N Z8 (D)"]], cost: 2105000, ages: [15, 28, 39, 47], sold: 18 },
  { stock: ["M&M", "THAR", "LX P AT 4WD"], sales: ["Mahindra", ["Thar LX Petrol AT 4x4"]], cost: 1620000, ages: [36, 58, 64, 72], sold: 9 },
  { stock: ["M&M", "BOLERO NEO", "N10 D MT"], sales: ["Mahindra", ["Bolero Neo N10 Diesel"]], cost: 1098000, ages: [47, 79, 86, 93, 112], sold: 4 },
];

const BRANCHES = ["Pune-Wakad", "Pune-Hadapsar"];

const stock = [["Chassis No", "Make", "Model Desc", "Variant Desc", "GRN Date", "Inv Cost (Rs)", "Location", "Status"]];
let n = 0;
let inStock = 0;
for (const v of VARIANTS) {
  for (const age of v.ages) {
    n++;
    inStock++;
    stock.push([`MA${String(700000 + n * 37)}`, ...v.stock, dmy(daysAgo(age), "-"), v.cost + Math.round(rand() * 20) * 500, pick(BRANCHES), "In Stock"]);
  }
}
// Units sold but still on the export: the script must drop these
for (const v of [VARIANTS[0], VARIANTS[6]]) {
  n++;
  stock.push([`MA${String(700000 + n * 37)}`, ...v.stock, dmy(daysAgo(20), "-"), v.cost, BRANCHES[0], "Sold - Pending Delivery"]);
}

const sales = [["Inv Date", "Brand", "Vehicle", "Qty", "Customer Type"]];
const rows = [];
for (const v of VARIANTS) {
  for (let i = 0; i < v.sold; i++) {
    // 70% of sales in the last 90 days so recent pace is visible
    const d = rand() < 0.7 ? Math.floor(rand() * 90) : 90 + Math.floor(rand() * 90);
    rows.push([d, dmy(daysAgo(d), "/"), v.sales[0], pick(v.sales[1]), 1, rand() < 0.15 ? "Fleet" : "Retail"]);
  }
}
rows.sort((a, b) => b[0] - a[0]);
for (const r of rows) sales.push(r.slice(1));

const toCsv = (t) => t.map((r) => r.map((c) => (/[",]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";

mkdirSync("public/sample", { recursive: true });
writeFileSync("public/sample/stock_export.csv", toCsv(stock));
writeFileSync("public/sample/sales_history.csv", toCsv(sales));
console.log(`stock rows: ${stock.length - 1} (in stock: ${inStock}), sales rows: ${sales.length - 1}`);
