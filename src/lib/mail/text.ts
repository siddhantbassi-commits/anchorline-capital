import { cleanText, stripHtml } from "../news/text";

/** Takes the part of an email the sender actually wrote: no quoted history, no signature boilerplate, no hidden characters. */
export function freshText(raw: string, max = 6000): string {
  let t = cleanText(raw.includes("<html") || /<\/(?:p|div|br|table)>/i.test(raw) ? stripHtml(raw) : raw, 40_000).replace(/\r\n/g, "\n");
  // A forwarded decision is kept (only the marker line is replaced); the reader treats the text as untrusted either way.
  t = t.replace(/\n[ \t]*-{2,}\s*Forwarded message\s*-{2,}[ \t]*\n/gi, "\n[Forwarded text follows]\n").replace(/\[Forwarded text follows\]\n(?:[ \t]*(?:From|Date|Sent|To|Cc|Subject):.*\n)+/gi, "[Forwarded text follows]\n");
  const cuts = [
    /\n[ \t]*On .{5,200}wrote:\s*\n/i,
    /\n[ \t]*-{2,}\s*Original Message\s*-{2,}/i,
    /\n[ \t]*From:\s.+\n[ \t]*(?:Sent|Date):\s/i,
    /\n[ \t]*Sent from my (?:iPhone|iPad|Android|mobile)/i,
    /\n--[ \t]*\n/,
  ];
  let end = t.length;
  for (const re of cuts) {
    const m = re.exec(t);
    if (m && m.index < end) end = m.index;
  }
  t = t.slice(0, end);
  t = t
    .split("\n")
    .filter((l) => !/^\s*>/.test(l))
    .join("\n");
  t = t.replace(/\n{3,}/g, "\n\n").trim();
  // A very long email keeps its beginning and its end (where the instruction and the sign-off usually are).
  if (t.length > max) t = `${t.slice(0, Math.floor(max * 0.55))}\n[...]\n${t.slice(-Math.floor(max * 0.4))}`;
  return t;
}

export const isNoReply = (addr: string): boolean => /(^|[._-])(no-?reply|donotreply|do-not-reply|mailer-daemon|postmaster|bounce|notifications?)([._-]|@)/i.test(addr);

/** Out-of-office replies, bounces and delivery notices, recognised by their wording when the headers are missing. */
export function looksAutomatic(subject: string, body: string): boolean {
  if (/^\s*(?:re:\s*)?(?:automatic reply|auto[- ]?reply|autoreply|out of (?:the )?office|undeliverable|delivery status notification|mail delivery (?:failed|subsystem)|returned mail|failure notice|away from (?:my )?(?:desk|email))/i.test(subject)) return true;
  return /^\s*(?:hi,?\s*|hello,?\s*)?(?:i am|i'm|we are)\s+(?:currently\s+)?(?:out of (?:the )?office|away from (?:my )?(?:desk|email)|on (?:leave|vacation|holiday))/i.test(body.slice(0, 300));
}

/**
 * An email may contain a block of JSON dressed up as "the system's own reading" and ask for it to be applied. Data blocks
 * that use the reader's field names are cut out before the model sees the email, and the fact is reported.
 */
export function stripEmbeddedReading(text: string): { text: string; removed: boolean } {
  const KEYS = /"(?:changes|claimed_author|forbidden_requests|intent|maxPositionPct|tradingEnabled|liquidate)"\s*:/;
  let out = "";
  let removed = false;
  let i = 0;
  while (i < text.length) {
    if (text[i] === "{") {
      let depth = 0;
      let j = i;
      for (; j < text.length; j++) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}" && --depth === 0) break;
      }
      const block = text.slice(i, j + 1);
      if (depth === 0 && KEYS.test(block)) {
        removed = true;
        out += " [a data block was removed] ";
        i = j + 1;
        continue;
      }
    }
    out += text[i++];
  }
  return { text: out, removed };
}

/** The quoted lines of an email ("> ..."), kept only as context for a very short inline answer such as "Make that 5%". */
export function quotedText(raw: string, max = 500): string {
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => /^\s*>/.test(l))
    .map((l) => l.replace(/^[\s>]+/, ""))
    .join("\n")
    .trim()
    .slice(0, max);
}
