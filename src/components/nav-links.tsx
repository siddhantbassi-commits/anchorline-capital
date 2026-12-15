"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/karthik", label: "Karthik" },
  { href: "/family", label: "Families" },
  { href: "/anand", label: "Mr Anand" },
  { href: "/how", label: "Rules" },
  { href: "/compliance", label: "Checks" },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {LINKS.map((l) => {
        const active = l.href === "/" ? path === "/" : path === l.href || path.startsWith(`${l.href}/`);
        // Default prefetch: the page shell and its loading skeleton are fetched ahead, so a click paints at once. (prefetch={true} would also cache live figures for minutes.)
        return (
          <Link key={l.href} href={l.href} prefetch="auto" className={`nav__link ${active ? "is-active" : ""}`} aria-current={active ? "page" : undefined}>
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
