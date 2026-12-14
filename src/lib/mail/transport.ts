import { getEnv } from "../env";
import type { Queryable } from "../db/port";

/**
 * Mail in and out. Outgoing mail may only go to the committee address (the pilot's report recipient). Anything else is
 * refused here, whatever any email or news item asked for: this is the last line of defence against being talked
 * into mailing someone else.
 */

export interface InboundMail {
  uid: number;
  messageId: string | null;
  inReplyTo: string | null;
  from: string;
  fromName: string | null;
  to: string;
  subject: string;
  text: string;
  date: Date;
  autoSubmitted: boolean;
  authResults: string | null;
}

export interface OutMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  kind: string;
  inReplyTo?: string | null;
}

export function allowedRecipients(): string[] {
  const e = getEnv();
  return [...new Set([e.reportTo, e.authorizedSender].map((x) => x.toLowerCase()).filter(Boolean))];
}

export async function sendMail(q: Queryable, m: OutMail): Promise<{ sent: boolean; messageId: string | null; note: string }> {
  const env = getEnv();
  const to = m.to.trim().toLowerCase();
  if (!allowedRecipients().includes(to)) {
    await q.query("insert into anchor.emails (direction, kind, to_addr, subject, body, status, note) values ('out',$1,$2,$3,$4,'blocked','Recipient not on the allowed list')", [m.kind, to, m.subject, m.text]);
    return { sent: false, messageId: null, note: "Recipient not allowed." };
  }
  if (env.mailMode === "sandbox" || !env.smtpUser || !env.smtpPass) {
    await q.query("insert into anchor.emails (direction, kind, from_addr, to_addr, subject, body, html, status, note) values ('out',$1,$2,$3,$4,$5,$6,$7,$8)", [m.kind, env.smtpUser || "pilot-desk@local", to, m.subject, m.text, m.html ?? null, "stored", env.mailMode === "sandbox" ? "Sandbox mode: stored, not sent." : "Mail is not configured: stored, not sent."]);
    return { sent: false, messageId: null, note: "Stored only (sandbox or mail not configured)." };
  }
  const nodemailer = await import("nodemailer");
  const transport = nodemailer.createTransport({ host: env.smtpHost, port: env.smtpPort, secure: env.smtpPort === 465, auth: { user: env.smtpUser, pass: env.smtpPass }, connectionTimeout: 15_000, socketTimeout: 30_000 });
  try {
    const info = await transport.sendMail({
      from: `"${env.mailFromName}" <${env.smtpUser}>`,
      to,
      subject: m.subject,
      text: m.text,
      html: m.html,
      inReplyTo: m.inReplyTo ?? undefined,
      references: m.inReplyTo ?? undefined,
      headers: { "Auto-Submitted": "auto-generated", "X-Anchorline-Pilot": "report" },
    });
    await q.query("insert into anchor.emails (direction, kind, message_id, in_reply_to, from_addr, to_addr, subject, body, html, status) values ('out',$1,$2,$3,$4,$5,$6,$7,$8,'sent')", [m.kind, info.messageId ?? null, m.inReplyTo ?? null, env.smtpUser, to, m.subject, m.text, m.html ?? null]);
    return { sent: true, messageId: info.messageId ?? null, note: "Sent." };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await q.query("insert into anchor.emails (direction, kind, from_addr, to_addr, subject, body, html, status, note) values ('out',$1,$2,$3,$4,$5,$6,'failed',$7)", [m.kind, env.smtpUser, to, m.subject, m.text, m.html ?? null, msg.slice(0, 300)]);
    return { sent: false, messageId: null, note: msg };
  } finally {
    transport.close();
  }
}

/** Reads mail newer than `afterUid` (or, when null, from the last `sinceDays` days). Never marks anything as read or deletes it. */
export async function fetchNewMail(afterUid: number | null, sinceDays = 8): Promise<{ mails: InboundMail[]; maxUid: number }> {
  const env = getEnv();
  if (!env.smtpUser || !env.smtpPass) return { mails: [], maxUid: afterUid ?? 0 };
  const { ImapFlow } = await import("imapflow");
  const { simpleParser } = await import("mailparser");
  const client = new ImapFlow({ host: env.imapHost, port: env.imapPort, secure: true, auth: { user: env.smtpUser, pass: env.smtpPass }, logger: false, socketTimeout: 40_000 });
  const mails: InboundMail[] = [];
  let maxUid = afterUid ?? 0;
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      let uids: number[];
      if (afterUid == null) {
        const found = await client.search({ since: new Date(Date.now() - sinceDays * 86400_000) }, { uid: true });
        uids = found || [];
      } else {
        const found = await client.search({ uid: `${afterUid + 1}:*` }, { uid: true });
        uids = (found || []).filter((u) => u > afterUid);
      }
      for (const uid of uids.slice(0, 40)) {
        const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!msg || !msg.source) continue;
        const p = await simpleParser(msg.source);
        const from = p.from?.value?.[0];
        const auto = String(p.headers.get("auto-submitted") ?? "").toLowerCase();
        const precedence = String(p.headers.get("precedence") ?? "").toLowerCase();
        mails.push({
          uid,
          messageId: p.messageId ?? null,
          inReplyTo: (p.inReplyTo as string | undefined) ?? null,
          from: (from?.address ?? "").toLowerCase(),
          fromName: from?.name || null,
          to: (Array.isArray(p.to) ? p.to[0]?.text : p.to?.text) ?? "",
          subject: p.subject ?? "",
          text: p.text ?? "",
          date: p.date ?? new Date(),
          autoSubmitted: (!!auto && auto !== "no") || /bulk|junk|list|auto_reply/.test(precedence) || !!p.headers.get("x-autoreply") || !!p.headers.get("x-autorespond"),
          authResults: (p.headers.get("authentication-results") as string | undefined) ?? null,
        });
        maxUid = Math.max(maxUid, uid);
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return { mails, maxUid };
}
