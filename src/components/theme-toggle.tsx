"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

type Pref = "system" | "light" | "dark";
const KEY = "anchorline-theme";
const OPTIONS: { id: Pref; label: string; Icon: typeof Sun }[] = [
  { id: "system", label: "Match my device", Icon: Monitor },
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
];

const resolve = (p: Pref): "light" | "dark" => (p === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : p);

function apply(p: Pref): void {
  const r = document.documentElement;
  const t = resolve(p);
  r.dataset.theme = t;
  r.dataset.themePref = p;
  r.style.colorScheme = t;
}

/** System / light / dark. The choice is kept in localStorage; the inline script in layout.tsx applies it before the first paint. */
export function ThemeToggle() {
  const [pref, setPref] = useState<Pref>("system");

  useEffect(() => {
    const p = document.documentElement.dataset.themePref;
    setPref(p === "light" || p === "dark" ? p : "system");
  }, []);

  useEffect(() => {
    if (pref !== "system") return;
    const q = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => apply("system");
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, [pref]);

  const choose = (p: Pref) => {
    setPref(p);
    apply(p);
    try {
      if (p === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, p);
    } catch {
      // Private mode: the choice still applies for this visit.
    }
  };

  return (
    <div className="theme" role="group" aria-label="Colour theme">
      {OPTIONS.map(({ id, label, Icon }) => (
        <button key={id} type="button" className={`theme__btn ${pref === id ? "is-on" : ""}`} aria-pressed={pref === id} aria-label={label} title={label} onClick={() => choose(id)}>
          <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
