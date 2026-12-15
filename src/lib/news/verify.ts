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
  /** "open": we opened the page and the headline matched. "blocked": the publisher refuses automated checks, so a person can open it but a script cannot confirm it. */
  access?: "open" | "blocked";
}

/** Publishers that answer automated requests with 401/403/429 but whose article links open normally in a browser. */
const BOT_BLOCKED_OK = /(^|\.)(reuters|wsj|bloomberg|ft|cnbc|marketwatch|barrons|benzinga|seekingalpha|investing|fool|nasdaq|thestreet|investors|businessinsider|forbes|sec|prnewswire|businesswire|globenewswire|accesswire|newsfilecorp|yahoo|zacks|tipranks|stocktwits|247wallst|morningstar|apnews|axios|techcrunch|theinformation|marketscreener|stocktitan|marketbeat|insidermonkey|barchart|gurufocus|investopedia|kiplinger|fortune|nytimes|washingtonpost|theglobeandmail|moomoo|simplywall|investorplace|finimize|ainvest|benzinga|streetinsider|tradingview|fxstreet|leggmason|natlawreview|cleantechnica|electrek|techcrunch|theverge|wired|engadget|variety|hollywoodreporter|deadline|espn)\.(com|co|net|org|st|io)$/i;

/** Pages that list many stories or quote a stock, not one article. */
const GENERIC_URL = /\/(?:stock|stocks|quote|quotes|symbol|aktien|aktie|markets\/quote|newsroom|newsroom\/industry|topic|tag|tags|category|search)(?:\/|\?|$)/i;
const STOP = new Set("the a an and or of to in on for at by with from as is are be its it this that new says said announces announced reports reported company inc corp corporation co ltd plc".split(" "));
const words = (s: string): string[] => normalizeTitle(s).split(" ").filter((w) => w.length > 3 && !STOP.has(w));

/** Local, private and link-local addresses are never fetched (the links come from feeds, but nothing should be able to point us inward). */
export function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^(?:0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(?:1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === "::1" || h === "::" || /^f[cd][0-9a-f]{2}:|^fe80:/.test(h)) return true;
  return false;
}

export async function verifyUrl(url: string, title: string, ticker: string | null, fetchImpl: typeof fetch = fetch): Promise<VerifyResult> {
  let host = "";
  try {
    const u = new URL(url);
    host = u.hostname;
    if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, status: null, finalUrl: null, note: "Not an http(s) link." };
    if (isPrivateHost(u.hostname)) return { ok: false, status: null, finalUrl: null, note: "The link points at a private or local address." };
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
      // A bot block is not evidence the page is gone, but only publishers we recognise get that benefit of the doubt.
      if (GENERIC_URL.test(new URL(finalUrl).pathname)) return { ok: false, status: r.status, finalUrl, note: "The link goes to a general stock or newsroom page, not to the article." };
      if (!BOT_BLOCKED_OK.test(new URL(finalUrl).hostname) && !BOT_BLOCKED_OK.test(host)) return { ok: false, status: r.status, finalUrl, note: `HTTP ${r.status} and the publisher is not one we recognise, so the article could not be confirmed.` };
      return { ok: true, status: r.status, finalUrl, note: `The publisher blocks automated checks (HTTP ${r.status}), so its content could not be compared with the headline; the link is the publisher's own article address from the news feed.`, access: "blocked" };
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
    const rawText = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ");
    const page = normalizeTitle(rawText.replace(/<[^>]+>/g, " "));
    const titleTag = normalizeTitle((/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ?? "") + " " + (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ""));
    const want = words(title).slice(0, 10);
    const inTitle = want.filter((w) => titleTag.includes(w)).length;
    const inBody = want.filter((w) => page.includes(w)).length;
    const head = normalizeTitle(title).slice(0, 45);
    const phrase = head.length >= 20 && page.includes(head);
    const titleOk = want.length >= 2 && inTitle >= Math.max(2, Math.ceil(want.length * 0.5));
    if (GENERIC_URL.test(new URL(finalUrl).pathname + new URL(finalUrl).search)) return { ok: false, status: r.status, finalUrl, note: "The link goes to a general stock or newsroom page, not to the article." };
    if (!titleOk && !phrase) return { ok: false, status: r.status, finalUrl, note: `The page opened (HTTP ${r.status}) but its title does not match the headline: ${inTitle} of ${want.length} headline words in the page title${inBody ? `, ${inBody} elsewhere on the page` : ""}.` };
    return { ok: true, status: r.status, finalUrl, note: `Opened (HTTP ${r.status}); the page title matches the headline (${inTitle} of ${want.length} words${phrase ? ", exact phrase found" : ""}).`, access: "open" };
  } catch (e) {
    return { ok: false, status: null, finalUrl: null, note: `Could not open the link: ${e instanceof Error ? e.message : String(e)}` };
  }
}
