/**
 * Every environment variable the app reads, in one place, read lazily (the build never needs a secret).
 * Names only are documented in docs/ENVIRONMENT.md. Values live in .env.local, Vercel and GitHub secrets.
 */

export const PAPER_HOST = "paper-api.alpaca.markets";

export interface Env {
  databaseUrl: string;
  geminiKey: string;
  alpacaKeyId: string;
  alpacaSecret: string;
  alpacaBase: string;
  alpacaDataBase: string;
  cronSecret: string;
  appUrl: string;
  smtpUser: string;
  smtpPass: string;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  mailFromName: string;
  /** Where the daily reports go. */
  reportTo: string;
  /** The only address whose emails can change the pilot's conditions. */
  authorizedSender: string;
  mailMode: "live" | "sandbox";
  killSwitch: boolean;
  tradingMode: "live-paper" | "dry-run";
  pilotStart: string;
  pilotEnd: string;
  isProduction: boolean;
  onVercel: boolean;
  commit: string;
}

const bool = (v: string | undefined): boolean => /^(1|true|yes|on)$/i.test((v ?? "").trim());
const str = (v: string | undefined, d = ""): string => (v ?? d).trim();

export function getEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return {
    databaseUrl: str(source.DATABASE_URL),
    geminiKey: str(source.GEMINI_API_KEY),
    alpacaKeyId: str(source.ALPACA_KEY_ID),
    alpacaSecret: str(source.ALPACA_SECRET_KEY),
    alpacaBase: str(source.ALPACA_BASE_URL, `https://${PAPER_HOST}`).replace(/\/+$/, ""),
    alpacaDataBase: str(source.ALPACA_DATA_URL, "https://data.alpaca.markets").replace(/\/+$/, ""),
    cronSecret: str(source.CRON_SECRET),
    appUrl: str(source.APP_URL).replace(/\/+$/, ""),
    smtpUser: str(source.SMTP_USER),
    smtpPass: str(source.SMTP_APP_PASSWORD).replace(/\s+/g, ""),
    smtpHost: str(source.SMTP_HOST, "smtp.gmail.com"),
    smtpPort: Number(str(source.SMTP_PORT, "465")) || 465,
    imapHost: str(source.IMAP_HOST, "imap.gmail.com"),
    imapPort: Number(str(source.IMAP_PORT, "993")) || 993,
    mailFromName: str(source.MAIL_FROM_NAME, "Anchorline Pilot Desk"),
    reportTo: str(source.REPORT_TO, "squad_1@pg27.mesaschool.co").toLowerCase(),
    authorizedSender: str(source.AUTHORIZED_SENDER, "squad_1@pg27.mesaschool.co").toLowerCase(),
    mailMode: str(source.MAIL_MODE, "live") === "sandbox" ? "sandbox" : "live",
    killSwitch: bool(source.TRADING_KILL_SWITCH),
    tradingMode: str(source.TRADING_MODE, "live-paper") === "dry-run" ? "dry-run" : "live-paper",
    pilotStart: str(source.PILOT_START_DATE, "2026-12-15"),
    pilotEnd: str(source.PILOT_END_DATE, "2026-12-20"),
    isProduction: source.NODE_ENV === "production",
    onVercel: Boolean(source.VERCEL),
    commit: str(source.VERCEL_GIT_COMMIT_SHA || source.COMMIT_SHA || source.NEXT_PUBLIC_COMMIT_SHA),
  };
}

/** Hard guard: this system only ever talks to the Alpaca PAPER trading host. Anything else is refused before any request. */
export function assertPaperBase(url: string): void {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw new Error(`Refusing to trade: ALPACA_BASE_URL is not a valid URL.`);
  }
  if (host !== PAPER_HOST) {
    throw new Error(`Refusing to trade: only the Alpaca paper host (${PAPER_HOST}) is allowed, got "${host}". This build never touches a live account.`);
  }
}
