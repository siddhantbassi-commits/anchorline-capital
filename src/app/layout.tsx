import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import { Anchor } from "lucide-react";
import { ClockStrip } from "@/components/clock-strip";
import { NavLinks } from "@/components/nav-links";
import { Providers } from "@/components/providers";
import { ThemeToggle } from "@/components/theme-toggle";
import { TickerTape } from "@/components/ticker-tape";
import { getEnv } from "@/lib/env";
import { isSampleMode } from "@/lib/sample/seed";
import "./globals.css";

const display = Fraunces({ subsets: ["latin"], variable: "--font-display", axes: ["opsz"], display: "swap" });
const ui = Inter({ subsets: ["latin"], variable: "--font-ui", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Anchorline Capital Pilot", template: "%s | Anchorline Capital Pilot" },
  description: "A live paper-trading pilot for Anchorline Capital: an AI system that reads public news, trades a $100,000 practice account within strict rules and explains every decision.",
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1020" },
  ],
  colorScheme: "light dark",
  width: "device-width",
  initialScale: 1,
};

/** Runs before the first paint: reads the saved choice (system, light or dark), resolves it and sets data-theme on <html>, so there is no flash of the wrong theme. */
const THEME_SCRIPT = `(function(){try{var k='anchorline-theme',p=localStorage.getItem(k);if(p!=='light'&&p!=='dark')p='system';var d=p==='system'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):p,r=document.documentElement;r.dataset.theme=d;r.dataset.themePref=p;r.style.colorScheme=d}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const commit = getEnv().commit;
  const sample = isSampleMode();
  return (
    <html lang="en" className={`${display.variable} ${ui.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <Providers>
          {sample && (
            <div className="sample-banner" role="status">
              <strong>SAMPLE DATA</strong> Development preview only. Every trade, price and figure on this page is made up.
            </div>
          )}
          <TickerTape />
          <header className="topbar">
            <div className="wrap topbar__in">
              <Link href="/" className="brand" aria-label="Anchorline Capital Pilot, home">
                <span className="brand__mark"><Anchor size={18} strokeWidth={1.75} aria-hidden="true" /></span>
                <span className="brand__text"><span className="brand__name">Anchorline Capital</span><span className="brand__sub">Pilot</span></span>
              </Link>
              <NavLinks />
              <ThemeToggle />
            </div>
            <div className="wrap"><ClockStrip /></div>
          </header>
          <main id="main" tabIndex={-1} className="main">{children}</main>
          <footer className="footer">
            <div className="wrap footer__in">
              <p className="footer__legal">Paper trading only. No real money. A learning exercise, not investment advice.</p>
              <nav className="footer__links" aria-label="Footer">
                <Link href="/karthik">Karthik</Link>
                <Link href="/family">Families</Link>
                <Link href="/anand">Mr Anand</Link>
                <Link href="/how">How it decides</Link>
                <Link href="/compliance">Live checks</Link>
                <a href="/api/health">System health</a>
              </nav>
              <p className="footer__commit">Deployed commit <code>{commit ? commit.slice(0, 7) : "not set"}</code></p>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
