/** Sector names as people say them, mapped to one fixed list so "avoid pharma" blocks a stock the news reader called "healthcare". */
const SYNONYMS: Record<string, string[]> = {
  technology: ["tech", "technology", "software", "semiconductor", "semiconductors", "chips", "chip", "it", "information technology", "internet", "hardware", "ai"],
  healthcare: ["health", "healthcare", "health care", "pharma", "pharmaceutical", "pharmaceuticals", "biotech", "biotechnology", "medical", "medicine", "drug", "drugs", "life sciences"],
  financials: ["financial", "financials", "finance", "bank", "banks", "banking", "insurance", "insurers", "fintech", "brokerage"],
  energy: ["energy", "oil", "gas", "oil & gas", "oil and gas", "petroleum", "coal", "fuel", "renewables", "renewable energy", "solar"],
  consumer: ["consumer", "consumer discretionary", "consumer staples", "retail", "retailers", "restaurants", "restaurant", "food", "beverage", "beverages", "apparel", "leisure", "hospitality"],
  industrials: ["industrial", "industrials", "aerospace", "defense", "defence", "airline", "airlines", "transport", "transportation", "machinery", "construction", "logistics"],
  "real estate": ["real estate", "reit", "reits", "property", "properties"],
  utilities: ["utility", "utilities", "power", "electric"],
  materials: ["material", "materials", "mining", "metals", "chemicals", "steel", "gold"],
  communication: ["communication", "communications", "communication services", "telecom", "telecommunications", "media", "entertainment"],
};

/** The fixed sector a name belongs to, or the cleaned-up name itself when it is not one we know. */
export function canonSector(name: string): string {
  const s = name.toLowerCase().replace(/[-_/]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return s;
  for (const [canon, list] of Object.entries(SYNONYMS)) if (s === canon || list.includes(s)) return canon;
  for (const [canon, list] of Object.entries(SYNONYMS)) if (list.some((w) => w.length > 3 && new RegExp(`(?<![a-z])${w}(?![a-z])`).test(s))) return canon;
  return s;
}

/** Is this stock's sector one of the avoided ones? A stock whose sector is unknown counts as blocked while any sector is avoided. */
export function sectorBlocked(sector: string | null | undefined, excluded: string[]): { blocked: boolean; unknown: boolean } {
  if (excluded.length === 0) return { blocked: false, unknown: false };
  if (!sector || !sector.trim()) return { blocked: true, unknown: true };
  const cs = canonSector(sector);
  const ex = excluded.map(canonSector);
  return { blocked: ex.includes(cs) || ex.some((e) => e.length > 3 && (cs.includes(e) || e.includes(cs))), unknown: false };
}
