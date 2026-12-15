import { XMLParser } from "fast-xml-parser";
import { getEnv } from "../env";
import { cleanText, extractTickers, stripHtml } from "./text";
import { UNIVERSE } from "./universe";

export interface RawItem {
  sourceId: string;
  url: string;
  title: string;
  summary: string;
  publishedAt: Date | null;
  tickers: string[];
}

export interface SourceDef {
  id: string;
  name: string;
  kind: "newswire" | "wire-aggregator" | "regulator" | "company-feed" | "central-bank";
  homepage: string;
  /** Starting trust, expressed as Beta counts. 2/2 means "no opinion yet". Filings start a little higher. */
  priorAlpha: number;
  priorBeta: number;
  fetch: () => Promise<RawItem[]>;
}

const UA = "AnchorlinePilot/1.0 (paper-trading research client)";
const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", processEntities: true });

async function get(url: string, headers: Record<string, string> = {}, timeoutMs = 15000): Promise<string> {
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/xml,application/rss+xml,application/json,text/xml,*/*", ...headers }, signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
  if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).hostname}`);
  return r.text();
}

const arr = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const txt = (v: unknown): string => (typeof v === "string" ? v : v && typeof v === "object" && "#text" in v ? String((v as Record<string, unknown>)["#text"]) : v == null ? "" : String(v));

export function parseFeed(body: string, sourceId: string): RawItem[] {
  const j = xml.parse(body);
  const out: RawItem[] = [];
  const rssItems = arr(j?.rss?.channel?.item);
  for (const it of rssItems) {
    const title = cleanText(stripHtml(txt(it.title)), 400);
    const link = txt(it.link).trim();
    if (!title || !/^https?:\/\//i.test(link)) continue;
    const summary = cleanText(stripHtml(txt(it.description)), 1200);
    const d = it.pubDate ? new Date(txt(it.pubDate)) : null;
    out.push({ sourceId, url: link, title, summary, publishedAt: d && !Number.isNaN(d.getTime()) ? d : null, tickers: extractTickers(`${title} ${summary}`) });
  }
  for (const it of arr(j?.feed?.entry)) {
    const title = cleanText(stripHtml(txt(it.title)), 400);
    const link = txt(Array.isArray(it.link) ? it.link[0]?.["@_href"] : it.link?.["@_href"] ?? it.link).trim();
    if (!title || !/^https?:\/\//i.test(link)) continue;
    const summary = cleanText(stripHtml(txt(it.summary ?? it.content)), 1200);
    const d = new Date(txt(it.updated ?? it.published));
    out.push({ sourceId, url: link, title, summary, publishedAt: Number.isNaN(d.getTime()) ? null : d, tickers: extractTickers(`${title} ${summary}`) });
  }
  return out;
}

const feedSource = (id: string, name: string, kind: SourceDef["kind"], homepage: string, urls: string[], priorAlpha = 2, priorBeta = 2): SourceDef => ({
  id, name, kind, homepage, priorAlpha, priorBeta,
  async fetch() {
    const all: RawItem[] = [];
    const errors: string[] = [];
    await Promise.all(
      urls.map(async (u) => {
        try {
          all.push(...parseFeed(await get(u), id));
        } catch (e) {
          errors.push(e instanceof Error ? e.message : String(e));
        }
      }),
    );
    if (all.length === 0 && errors.length) throw new Error(errors[0]);
    return all;
  },
});

/** Alpaca's news API (Benzinga and others). Needs the paper account's key pair. Headlines arrive already tagged with symbols. */
const alpacaNews: SourceDef = {
  id: "alpaca_news",
  name: "Alpaca News (Benzinga)",
  kind: "wire-aggregator",
  homepage: "https://docs.alpaca.markets/docs/news-api",
  priorAlpha: 2,
  priorBeta: 2,
  async fetch() {
    const env = getEnv();
    if (!env.alpacaKeyId || !env.alpacaSecret) throw new Error("Alpaca keys not configured");
    const start = new Date(Date.now() - 36 * 3600_000).toISOString();
    const out: RawItem[] = [];
    let token = "";
    for (let page = 0; page < 6; page++) {
      const u = `${env.alpacaDataBase}/v1beta1/news?start=${encodeURIComponent(start)}&limit=50&sort=desc&include_content=false${token ? `&page_token=${encodeURIComponent(token)}` : ""}`;
      const body = await get(u, { "APCA-API-KEY-ID": env.alpacaKeyId, "APCA-API-SECRET-KEY": env.alpacaSecret, accept: "application/json" });
      const j = JSON.parse(body) as { news?: { headline: string; summary?: string; url: string; created_at: string; symbols?: string[]; source?: string }[]; next_page_token?: string | null };
      for (const n of j.news ?? []) {
        if (!n.url || !n.headline) continue;
        out.push({
          sourceId: "alpaca_news",
          url: n.url,
          title: cleanText(stripHtml(n.headline), 400),
          summary: cleanText(stripHtml(n.summary ?? ""), 1200),
          publishedAt: (() => { const d = new Date(n.created_at); return Number.isNaN(d.getTime()) ? null : d; })(),
          tickers: (n.symbols ?? []).filter((s) => /^[A-Z]{1,5}(\.[A-Z])?$/.test(s)),
        });
      }
      token = j.next_page_token ?? "";
      if (!token) break;
    }
    return out;
  },
};

const yahooBatches = (): string[] => {
  const batches: string[] = [];
  for (let i = 0; i < UNIVERSE.length; i += 25) batches.push(UNIVERSE.slice(i, i + 25).join(","));
  return batches.map((b) => `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${b}&region=US&lang=en-US`);
};

/** Yahoo Finance headlines per ticker. Items do not name their ticker, so we attach the ones the title mentions. */
const yahoo: SourceDef = {
  id: "yahoo_finance",
  name: "Yahoo Finance headlines",
  kind: "wire-aggregator",
  homepage: "https://finance.yahoo.com",
  priorAlpha: 2,
  priorBeta: 2.5,
  async fetch() {
    const all: RawItem[] = [];
    let ok = 0;
    await Promise.all(
      yahooBatches().slice(0, 4).map(async (u) => {
        try {
          const symbols = new URL(u).searchParams.get("s")?.split(",") ?? [];
          for (const it of parseFeed(await get(u), "yahoo_finance")) {
            // Only keep a ticker when the headline itself names it, as a word or a cashtag.
            const tick = symbols.filter((s) => new RegExp(`(?<![A-Za-z0-9])\\$?${s}(?![A-Za-z0-9])`).test(it.title));
            all.push({ ...it, tickers: [...new Set([...it.tickers, ...tick])] });
          }
          ok++;
        } catch {
          // one batch failing is fine
        }
      }),
    );
    if (!ok) throw new Error("Yahoo Finance feeds unavailable");
    return all;
  },
};

const prn = feedSource("prnewswire", "PR Newswire", "newswire", "https://www.prnewswire.com", [
  "https://www.prnewswire.com/rss/news-releases-list.rss",
  "https://www.prnewswire.com/rss/financial-services-latest-news/earnings-list.rss",
  "https://www.prnewswire.com/rss/health-latest-news/fda-approval-list.rss",
  "https://www.prnewswire.com/rss/automotive-transportation-latest-news/automotive-list.rss",
  "https://www.prnewswire.com/rss/financial-services-latest-news/mergers-and-acquisitions-list.rss",
  "https://www.prnewswire.com/rss/consumer-technology-latest-news/consumer-technology-list.rss",
], 2, 2);

const bw = feedSource("businesswire", "Business Wire", "newswire", "https://www.businesswire.com", [
  "https://feed.businesswire.com/rss/home/?rss=G1QFDERJXkJeEFpRWA==",
  "https://feed.businesswire.com/rss/home/?rss=G1QFDERJXkJeGVpYWA==",
], 2, 2);

const fed = feedSource("federal_reserve", "Federal Reserve press releases", "central-bank", "https://www.federalreserve.gov", ["https://www.federalreserve.gov/feeds/press_all.xml"], 3, 2);

const sec: SourceDef = {
  id: "sec_edgar",
  name: "SEC EDGAR 8-K filings",
  kind: "regulator",
  homepage: "https://www.sec.gov/edgar",
  priorAlpha: 3,
  priorBeta: 2,
  async fetch() {
    const contact = getEnv().smtpUser;
    if (!contact) throw new Error("SEC requires a contact address in the user agent; the project mailbox is not configured yet");
    const ua = `AnchorlineCapitalPilot paper-trading research ${contact}`;
    const body = await get("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=80&output=atom", { "user-agent": ua, accept: "application/atom+xml" });
    const tickers = await secTickerMap(ua);
    const out: RawItem[] = [];
    for (const it of parseFeed(body, "sec_edgar")) {
      const m = /^8-K\s*-\s*(.+?)\s*\((\d{10})\)/i.exec(it.title);
      if (!m) continue;
      const t = tickers.get(String(Number(m[2])));
      if (!t) continue;
      out.push({ ...it, title: `${m[1]} files Form 8-K (${t})`, tickers: [t] });
    }
    return out;
  },
};

let secMap: { at: number; map: Map<string, string> } | null = null;
async function secTickerMap(ua: string): Promise<Map<string, string>> {
  if (secMap && Date.now() - secMap.at < 12 * 3600_000) return secMap.map;
  const j = JSON.parse(await get("https://www.sec.gov/files/company_tickers.json", { "user-agent": ua, accept: "application/json" })) as Record<string, { cik_str: number; ticker: string }>;
  const map = new Map<string, string>();
  for (const v of Object.values(j)) map.set(String(v.cik_str), v.ticker.toUpperCase());
  secMap = { at: Date.now(), map };
  return map;
}

export const SOURCES: SourceDef[] = [alpacaNews, sec, prn, bw, yahoo, fed];
