import type { CSSProperties } from "react";

/** Loading placeholders. They match the real layout's sizes so nothing jumps when the data arrives. */
export const Skel = ({ h = 16, w = "100%", r, className = "" }: { h?: number | string; w?: number | string; r?: number; className?: string }) => (
  <span className={`skel ${className}`} style={{ height: h, width: w, borderRadius: r } as CSSProperties} aria-hidden="true" />
);

export function SkelCard({ h = 160, children }: { h?: number; children?: React.ReactNode }) {
  return <div className="card skelcard" style={{ minHeight: h }} aria-hidden="true">{children ?? <><Skel h={14} w="40%" /><Skel h={28} w="62%" /><Skel h={12} w="80%" /></>}</div>;
}

export function Busy({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function PageHeadSkel() {
  return (
    <div className="pagehead" aria-hidden="true">
      <Skel h={12} w={150} />
      <Skel h={44} w="min(420px, 80%)" className="skel--mt" />
      <Skel h={16} w="min(620px, 100%)" className="skel--mt" />
    </div>
  );
}

export function KarthikSkeleton() {
  return (
    <Busy label="Loading the full picture">
      <div className="kpis" aria-hidden="true">{Array.from({ length: 5 }, (_, i) => <SkelCard key={i} h={104} />)}</div>
      <div className="split" aria-hidden="true"><SkelCard h={360} /><div className="stack"><SkelCard h={200} /><SkelCard h={240} /></div></div>
      <div className="section" aria-hidden="true"><SkelCard h={320} /></div>
    </Busy>
  );
}

export function AnandSkeleton() {
  return (
    <Busy label="Loading the summary">
      <div className="anand-hero" aria-hidden="true">
        <Skel h={34} w="min(520px, 90%)" />
        <Skel h={34} w="min(380px, 70%)" className="skel--mt" />
        <Skel h={110} w="min(420px, 80%)" className="skel--mt2" r={16} />
      </div>
      <SkelCard h={360} />
      <div className="tiles" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <SkelCard key={i} h={130} />)}</div>
    </Busy>
  );
}

export function FamilySkeleton() {
  return (
    <Busy label="Loading your family's share">
      <div className="family-hero" aria-hidden="true">
        <Skel h={12} w={140} />
        <Skel h={30} w="min(300px, 70%)" className="skel--mt" />
        <Skel h={96} w="min(480px, 90%)" className="skel--mt" r={16} />
      </div>
      <SkelCard h={320} />
      <div className="holds section section--calm" aria-hidden="true">{Array.from({ length: 3 }, (_, i) => <SkelCard key={i} h={72} />)}</div>
    </Busy>
  );
}

export function FamilyListSkeleton() {
  return (
    <Busy label="Loading the families">
      <ul className="grid grid--4 famlist" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <li key={i}><SkelCard h={92} /></li>)}</ul>
    </Busy>
  );
}

export function HomeHeadlineSkeleton() {
  return (
    <Busy label="Loading live figures">
      <div className="headline" aria-hidden="true"><div><Skel h={12} w={110} /><Skel h={52} w="70%" className="skel--mt" r={12} /><Skel h={18} w="55%" className="skel--mt" /></div><Skel h={60} w="100%" r={12} /></div>
    </Busy>
  );
}
