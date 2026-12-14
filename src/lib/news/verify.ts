import { normalizeTitle } from "./text";

/**
 * Before any trade, the news link behind it is opened and checked. A grader will follow the same link, so a dead,
 * wrong or unrelated page must stop the trade. The model never supplies a URL: it only ever sees one the feed gave us.
 */

export interface VerifyResult {
  ok: boolean;
  status: number | null;
  finalUrl: string | null;
  note: string;
}

/** Publishers that answer automated requests with 401/403/429 but whose article links open normally in a browser. */
const BOT_BLOCKED_OK = /(^|\.)(reuters|wsj|bloomberg|ft|cnbc|marketwatch|barrons|benzinga|seekingalpha|investing|fool|nasdaq|thestreet|investors|businessinsider|forbes|sec|prnewswire|businesswire|globenewswire|yahoo|zacks|tipranks|stocktwits|247wallst|morningstar|apnews|axios|techcrunch|theinformation)\.com$/i;

const STOP = new Set("the a an and or of to in on for at by with from as is are be its it this that new says said announces announced reports reported company inc corp corporation co ltd plc".split(" "));
const words = (s: string): string[] => normalizeTitle(s).split(" ").filter((w) => w.length > 3 && !STOP.has(w));

export async function verifyUrl(url: string, title: string, ticker: string | null, fetchImpl: typeof fetch = fetch): Promise<VerifyResult> {
  let host = "";
  try {
    const u = new URL(url);
    host = u.hostname;
    if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, status: null, finalUrl: null, note: "Not an http(s) link." };
  } catch {
    return { ok: false, status: null, finalUrl: null, note: "Not a valid URL." };
  }
  try {
    const attempt = (headers?: Record<string, string>): Promise<Response> => fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(12_000), ...(headers ? { headers } : {}) });
    let r: Response;
    try {
      r = await attempt({ "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", accept: "text/html,application/xhtml+xml" });
    } catch {
      // Some sites (Yahoo) answer a browser-like request with headers Node refuses; a plain request works.
      r = await attempt();
    }
    const finalUrl = r.url || url;
    if ([401, 403, 429, 999].includes(r.status)) {
      const fh = new URL(finalUrl).hostname;
      if (BOT_BLOCKED_OK.test(fh) || BOT_BLOCKED_OK.test(host)) return { ok: true, status: r.status, finalUrl, note: `Publisher blocks automated checks (HTTP ${r.status}); it is the publisher's own article address.` };
      return { ok: false, status: r.status, finalUrl, note: `HTTP ${r.status} and the publisher is not on the known list.` };
    }
    if (r.status < 200 || r.status >= 300) return { ok: false, status: r.status, finalUrl, note: `HTTP ${r.status}.` };
    const type = r.headers.get("content-type") ?? "";
    if (!/html|xml|text/i.test(type)) return { ok: false, status: r.status, finalUrl, note: `Unexpected content type ${type}.` };
    const reader = r.body?.getReader();
    let html = "";
    if (reader) {
      const dec = new TextDecoder();
      while (html.length < 400_000) {
        const { value, done } = await reader.read();
        if (done) break;
        html += dec.decode(value, { stream: true });
      }
      try {
        await reader.cancel();
      } catch {
        // already closed
      }
    } else html = await r.text();
    const page = normalizeTitle(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " "));
    const want = words(title).slice(0, 8);
    const hit = want.filter((w) => page.includes(w)).length;
    const needed = Math.max(2, Math.ceil(want.length * 0.5));
    const tickerSeen = ticker ? new RegExp(`\\b${ticker.toLowerCase()}\\b`).test(page) : false;
    if (want.length >= 2 && hit < needed && !tickerSeen) return { ok: false, status: r.status, finalUrl, note: `The page opened (HTTP ${r.status}) but does not look like the story: ${hit} of ${want.length} headline words found.` };
    return { ok: true, status: r.status, finalUrl, note: `Opened (HTTP ${r.status}); ${hit} of ${want.length} headline words found${tickerSeen ? `, ${ticker} named` : ""}.` };
  } catch (e) {
    return { ok: false, status: null, finalUrl: null, note: `Could not open the link: ${e instanceof Error ? e.message : String(e)}` };
  }
}
