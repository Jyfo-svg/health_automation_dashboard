import { models, type Model } from "./config";

type Rates = { hit: number; miss: number; output: number };
type Bands = Record<"peak" | "off_peak",Rates>;
export type PriceBook = { version: string; rates: Record<Model,Bands> };
export const verifiedPrices: PriceBook = {
  version:"snapshot:2026-12-14",rates:{
    "deepseek-flash":{ peak:{hit:.006,miss:.30,output:1.20}, off_peak:{hit:.003,miss:.15,output:.60} },
    "deepseek-v4-pro":{ peak:{hit:.044,miss:1.32,output:3.96}, off_peak:{hit:.022,miss:.66,output:1.98} },
  },
};
const endpoint = "https://api-docs.deepseek.com/quick_start/pricing.md";
// Accept only a complete official rate table with the supported UTC schedule.
export function parsePrices(markdown: string, checked: Date): PriceBook {
  if (!/01:00\s*-\s*04:00 and 06:00\s*-\s*10:00 UTC, Monday through Friday, excluding Chinese public holidays/i.test(markdown))
    throw Error("unsupported_schedule");
  const rows = markdown.split(/\r?\n/).filter(l => l.startsWith("|")).map(l => l.slice(1,-1).split("|").map(s => s.trim()));
  const header = rows.find(r => r[0] === "MODEL");
  if (!header || !/^deepseek-flash(?:\(\d+\))?$/.test(header[3]) || header[4] !== "deepseek-v4-pro") throw Error("unsupported_models");
  const book = structuredClone(verifiedPrices);
  const seen = new Set<string>();
  for (const [tag,label,period,flash,pro] of rows) {
    if (!tag.startsWith("PRICING")) continue;
    const band = period === "PEAK" ? "peak" : period === "OFF-PEAK" ? "off_peak" : null;
    const key = label.includes("(CACHE HIT)") ? "hit" : label.includes("(CACHE MISS)") ? "miss" : label.includes("OUTPUT TOKENS") ? "output" : null;
    if (!band || !key || !label.startsWith("1M ") || seen.has(band+key)) throw Error("unsupported_rates");
    seen.add(band+key);
    for (const [i,value] of [flash,pro].entries()) {
      if (!/^\$\d+(\.\d+)?$/.test(value)) throw Error("unsupported_rates");
      book.rates[models[i]][band][key] = Number(value.slice(1));
    }
  }
  if (seen.size !== 6) throw Error("incomplete_rates");
  book.version = "official:" + checked.toISOString();
  return book;
}
export class PriceCache {
  private book = verifiedPrices;
  private next = 0;
  private pending?: Promise<PriceBook>;
  constructor(private fetchPage: typeof fetch = fetch) {}
  async current(): Promise<PriceBook> {
    if (Date.now() < this.next) return this.book;
    this.pending ??= this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }
  private async refresh() {
    try {
      const res = await this.fetchPage(endpoint,{redirect:"error",signal:AbortSignal.timeout(2500)});
      if (!res.ok) throw Error("price_page_unavailable");
      this.book = parsePrices(await res.text(),new Date());
      this.next = Date.now()+3600_000;
    } catch {
      this.next = Date.now()+300_000;
    }
    return this.book;
  }
}
