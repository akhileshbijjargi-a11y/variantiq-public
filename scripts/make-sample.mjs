// Generates messy Tata Motors demo exports.
//   public/sample/        built-in sample (Test 1)
//   test-data/            inputs for the 3 tests
// Run: node scripts/make-sample.mjs
import { writeFileSync, mkdirSync, copyFileSync } from "node:fs";

let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const AS_OF = new Date(Date.UTC(2026, 9, 22));
const daysAgo = (n) => new Date(AS_OF.getTime() - n * 86400000);
const pad = (x) => String(x).padStart(2, "0");
const dmy = (d, sep) => [pad(d.getUTCDate()), pad(d.getUTCMonth() + 1), d.getUTCFullYear()].join(sep);
const ymd = (d) => d.toISOString().slice(0, 10);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dMonY = (d) => `${pad(d.getUTCDate())}-${MON[d.getUTCMonth()]}-${String(d.getUTCFullYear()).slice(2)}`;
const inr = (n) => "₹ " + n.toLocaleString("en-IN") + ".00";

const toCsv = (t, bom = false) =>
  (bom ? "﻿" : "") + t.map((r) => r.map((c) => (/[",]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";

/** Sales rows for `sold` units over 180 days, 70% in the last 90 so recent pace shows. */
function salesDates(sold) {
  return Array.from({ length: sold }, () => (rand() < 0.7 ? Math.floor(rand() * 90) : 90 + Math.floor(rand() * 90)));
}

// ---------- Test 1 / built-in sample: CDMS-style export, DMY dates ----------
// stock: [make, model desc, variant desc] as the CDMS writes it; sales: names as the billing sheet writes them
const T1 = [
  { stock: ["TATA MOTORS PV", "NEXON", "CRTV+ PS 1.2T PET DCA"], sales: ["Nexon Creative+ PS Petrol DCA", "Nexon Creative Plus PS 1.2 Turbo DCT"], cost: 1342000, ages: [4, 11], sold: 36 },
  { stock: ["TATA MOTORS PV", "NEXON", "SMART 1.5 DSL MT"], sales: ["Nexon Smart Diesel MT"], cost: 1061000, ages: [68, 77, 84, 96, 103, 118], sold: 3 },
  { stock: ["TATA MOTORS PV", "PUNCH", "ADVENTURE 1.2 PET MT"], sales: ["Punch Adventure Petrol", "Punch Adv 1.2 MT"], cost: 712000, ages: [6], sold: 33 },
  { stock: ["TATA MOTORS PV", "PUNCH", "ACCOMP iCNG MT"], sales: ["Punch Accomplished iCNG", "Punch Accomplished CNG MT"], cost: 845000, ages: [14, 22, 35, 41], sold: 12 },
  { stock: ["TATA MOTORS PV", "TIAGO", "XZ+ 1.2 PET AMT"], sales: ["Tiago XZ Plus AMT", "Tiago XZ+ Petrol AMT"], cost: 689000, ages: [9, 18, 26, 33, 47], sold: 17 },
  { stock: ["TATA MOTORS PV", "ALTROZ", "PURE 1.2 PET MT"], sales: ["Altroz Pure Petrol MT"], cost: 742000, ages: [55, 63, 71, 82, 94], sold: 4 },
  { stock: ["TATA MOTORS PV", "HARRIER", "FEARLESS+ 2.0 DSL AT"], sales: ["Harrier Fearless Plus AT", "Harrier Fearless+ Diesel Automatic"], cost: 2405000, ages: [3], sold: 24 },
  { stock: ["TATA MOTORS PV", "SAFARI", "ACCOMP+ 2.0 DSL AT 7STR"], sales: ["Safari Accomplished+ AT 7 Seater"], cost: 2541000, ages: [47, 66, 79, 88], sold: 5 },
  { stock: ["TATA MOTORS PV", "NEXON EV", "EMPOWERED+ 45 LR"], sales: ["Nexon.ev Empowered+ 45", "Nexon EV Empowered Plus LR"], cost: 1689000, ages: [15, 28, 39], sold: 10 },
  { stock: ["TATA MOTORS CV", "ACE GOLD", "PETROL CX BS6"], sales: ["Ace Gold Petrol", "ACE GOLD PET CX"], cost: 488000, ages: [10, 18, 27, 35, 52], sold: 22 },
  { stock: ["TATA MOTORS CV", "INTRA V30", "DSL BS6 MT"], sales: ["Intra V30 Diesel"], cost: 812000, ages: [61, 66, 75, 75, 88, 92, 109], sold: 4 },
  { stock: ["TATA MOTORS CV", "YODHA 2.0", "4X2 DSL CBC"], sales: ["Yodha 2.0 4x2", "Yodha 2.0 Diesel 4X2 Cab Chassis"], cost: 956000, ages: [8, 14, 22, 29, 37, 44], sold: 30 },
];

const BRANCHES = ["Pune-Wakad", "Pune-Hadapsar"];
const stock1 = [["Chassis No", "Make", "Model Desc", "Variant Desc", "GRN Date", "Inv Cost (Rs)", "Location", "Status"]];
let n = 0;
let inStock1 = 0;
for (const v of T1) {
  for (const age of v.ages) {
    n++;
    inStock1++;
    stock1.push([`MAT${600000 + n * 37}`, ...v.stock, dmy(daysAgo(age), "-"), v.cost + Math.round(rand() * 20) * 500, pick(BRANCHES), "In Stock"]);
  }
}
// Units sold but still on the export: the script must drop these
for (const v of [T1[0], T1[6]]) {
  n++;
  stock1.push([`MAT${600000 + n * 37}`, ...v.stock, dmy(daysAgo(20), "-"), v.cost, BRANCHES[0], "Sold - Pending Delivery"]);
}
const sales1 = [["Inv Date", "Brand", "Vehicle", "Qty", "Customer Type"]];
const rows1 = [];
for (const v of T1) {
  const cv = v.stock[0].endsWith("CV");
  for (const d of salesDates(v.sold)) rows1.push([d, dmy(daysAgo(d), "/"), cv ? "TATA MOTORS CV" : "Tata", pick(v.sales), 1, rand() < 0.15 ? "Fleet" : "Retail"]);
}
rows1.sort((a, b) => b[0] - a[0]);
for (const r of rows1) sales1.push(r.slice(1));

// ---------- Test 2: a different Tata export the app has never seen ----------
// Separate fuel/gearbox columns, YYYY-MM-DD and 28-Apr-26 dates, "₹ 17,45,000.00" prices, BOM, other models
const T2 = [
  { s: ["TATA MOTORS LTD", "CURVV", "ACCOMPLISHED S 1.2 GDi", "Petrol", "DCA"], l: ["Tata", "Curvv", "Accomplished S DCA", "P", "AT"], cost: 1745000, ages: [5], sold: 30 },
  { s: ["TATA MOTORS LTD", "HARRIER", "PURE 2.0 KRYOTEC", "Diesel", "Manual"], l: ["Tata", "Harrier", "Pure Kryotec", "D", "MT"], cost: 1690000, ages: [71, 84, 95, 102, 130], sold: 3 },
  { s: ["TATA MOTORS LTD", "ALTROZ", "ACCOMPLISHED 1.2 RTN", "Petrol", "Manual"], l: ["Tata", "Altroz", "Accomplished 1.2", "P", "MT"], cost: 945000, ages: [12, 26, 38, 44], sold: 11 },
  { s: ["TATA MOTORS LTD", "PUNCH.EV", "EMPOWERED+ LR", "Electric", "Automatic"], l: ["Tata", "Punch EV", "Empowered Plus Long Range", "EV", "AT"], cost: 1405000, ages: [], sold: 19 },
  { s: ["TATA MOTORS LTD", "TIAGO.EV", "XZ+ TECH LUX LR", "Electric", "Automatic"], l: ["Tata", "Tiago EV", "XZ+ Tech Lux LR", "EV", "AT"], cost: 1110000, ages: [64, 69, 77, 91], sold: 4 },
  { s: ["TATA MOTORS LTD", "NEXON", "PURE 1.2 PS AMT", "Petrol", "AMT"], l: ["Tata", "Nexon", "Pure AMT", "Petrol", "AMT"], cost: 1025000, ages: [2, 9], sold: 34 },
  { s: ["TATA MOTORS LTD", "NEXON", "PURE 1.2 PS", "Petrol", "Manual"], l: ["Tata", "Nexon", "Pure", "Petrol", "MT"], cost: 960000, ages: [8, 15, 21, 33, 40], sold: 14 },
  { s: ["TATA MOTORS LTD", "ACE EV", "1000 STD", "Electric", "Automatic"], l: ["Tata Motors CV", "Ace EV", "1000", "EV", "AT"], cost: 1060000, ages: [58, 66, 73, 88, 97, 104], sold: 2 },
];
const stock2 = [["Sr No", "VIN", "Brand", "Model Name", "Variant", "Fuel Type", "Transmission", "Receipt Date", "Purchase Price", "Stock Status"]];
let m = 0;
for (const v of T2) for (const a of v.ages) { m++; stock2.push([m, `MAT${81000 + m * 13}`, ...v.s, ymd(daysAgo(a)), inr(v.cost + Math.round(rand() * 10) * 1000), "Available"]); }
const sales2 = [["Invoice Dt", "Make", "Model", "Variant Name", "Fuel", "Gear", "Cust Name"]];
const rows2 = [];
for (const v of T2) for (const d of salesDates(v.sold)) rows2.push([d, dMonY(daysAgo(d)), ...v.l, pick(["R. Sharma", "A. Patil", "K. Iyer", "S. Khan", "M. Desai"])]);
rows2.sort((a, b) => b[0] - a[0]);
for (const r of rows2) sales2.push(r.slice(1));

// ---------- Test 3: the wrong file, a customer enquiry list ----------
const enquiries = [["Enquiry No", "Customer Name", "Mobile", "Model Interested", "Source", "Enquiry Date", "Follow-up"]];
for (let i = 1; i <= 25; i++) {
  enquiries.push([`ENQ-${3400 + i}`, pick(["R. Sharma", "A. Patil", "K. Iyer", "S. Khan"]), `98${Math.floor(10000000 + rand() * 89999999)}`,
    pick(["Nexon", "Punch", "Harrier", "Curvv"]), pick(["Walk-in", "Website", "Referral"]), dMonY(daysAgo(Math.floor(rand() * 30))), pick(["Hot", "Warm", "Cold"])]);
}

mkdirSync("public/sample", { recursive: true });
mkdirSync("test-data", { recursive: true });
writeFileSync("public/sample/stock_export.csv", toCsv(stock1));
writeFileSync("public/sample/sales_history.csv", toCsv(sales1));
copyFileSync("public/sample/stock_export.csv", "test-data/test1_tata_cdms_stock.csv");
copyFileSync("public/sample/sales_history.csv", "test-data/test1_tata_cdms_sales.csv");
writeFileSync("test-data/test2_tata_other_export_stock.csv", toCsv(stock2, true));
writeFileSync("test-data/test2_tata_other_export_sales.csv", toCsv(sales2, true));
writeFileSync("test-data/test3_wrong_file_enquiries.csv", toCsv(enquiries, true));
console.log(`Test 1: ${stock1.length - 1} stock rows (CDMS count ${inStock1}), ${sales1.length - 1} sales rows, ${T1.length} variants`);
console.log(`Test 2: ${stock2.length - 1} stock rows (CDMS count ${m}), ${sales2.length - 1} sales rows, ${T2.length} variants`);
console.log(`Test 3: ${enquiries.length - 1} enquiry rows`);
