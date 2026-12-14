import { cleanText, stripHtml } from "../news/text";

/** Takes the part of an email the sender actually wrote: no quoted history, no signature boilerplate, no hidden characters. */
export function freshText(raw: string, max = 6000): string {
  let t = cleanText(raw.includes("<html") || /<\/(?:p|div|br|table)>/i.test(raw) ? stripHtml(raw) : raw, 40_000).replace(/\r\n/g, "\n");
  const cuts = [
    /\n[ \t]*On .{5,200}wrote:\s*\n/i,
    /\n[ \t]*-{2,}\s*Original Message\s*-{2,}/i,
    /\n[ \t]*-{2,}\s*Forwarded message\s*-{2,}/i,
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
  return t.replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
}

export const isNoReply = (addr: string): boolean => /(^|[._-])(no-?reply|donotreply|do-not-reply|mailer-daemon|postmaster|bounce|notifications?)([._-]|@)/i.test(addr);
