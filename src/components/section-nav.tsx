"use client";

import { useEffect, useState } from "react";

export function SectionNav({ items }: { items: { id: string; label: string }[] }) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (vis) setActive(vis.target.id);
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0 },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [items]);
  return (
    <nav className="secnav" aria-label="Sections of this page">
      <ul className="secnav__list">
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} className={`secnav__link ${active === i.id ? "is-active" : ""}`} aria-current={active === i.id ? "location" : undefined}>{i.label}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
