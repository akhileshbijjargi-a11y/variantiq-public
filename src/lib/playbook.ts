// What the numbers mean, taken from the app's own calculation rules. Seeded into Pinecone so the agent can explain them.
export const PLAYBOOK: string[] = [
  "Holding cost per day is the floor-plan interest on the invoice cost of the vehicles in stock, in rupees per day. It is the money a variant costs just by sitting in the yard.",
  "Ageing bands: 0-30, 31-60, 61-90 and over 90 days since the vehicle was received (inward date). Units over 60 days old are flagged; units over 90 days are flagged more strongly.",
  "Days of supply is units in stock divided by the daily sales rate over the last 90 days. If a variant has stock but nothing sold in 90 days, days of supply is blank and it is a slow mover.",
  "Slow mover: a variant with stock where days of supply is over 90, nothing sold in the window, or the oldest unit is over 90 days old.",
  "Stockout risk: a variant that sells and whose days of supply is below the manufacturer lead time, so it will run out before a new order arrives.",
  "Order action: the variant sells and may run out within the manufacturer lead time. Suggested order quantity covers the lead time plus the cover days after restock, minus what is in stock.",
  "Hold action: stock and demand are in balance, no change needed.",
  "Clear action: slow or aged stock is tying up money. Options are a retail discount, a fleet or institutional deal (especially commercial vehicles such as Ace, Intra, Yodha and Winger), or a push by the sales team.",
  "Saving if aged stock is cleared 10 days sooner equals the holding cost per day of units over 60 days old, times 10.",
  "Every number in VariantIQ is calculated by script from the uploaded CDMS exports. The manager approves or edits every recommended action.",
];
