import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Reveal } from "@/components/reveal";
import { FamilyListSkeleton } from "@/components/skeletons";
import { getFamilyDirectory } from "@/lib/views";
import { getData } from "../_lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Family views" };

async function FamilyList() {
  const fams = await getFamilyDirectory(await getData());
  return fams.length === 0 ? (
    <div className="empty"><p className="empty__title">No families are set up yet</p></div>
  ) : (
    <ul className="grid grid--4 famlist">
      {fams.map((f, i) => (
        <Reveal as="li" key={f.id} delay={i * 0.035}>
          <Link href={`/family/${f.token}`} className="card famcard">
            <span className="famcard__name">{f.name}</span>
            <span className="famcard__share num">{f.sharePct.toFixed(1)}% share</span>
            <ArrowRight size={16} aria-hidden="true" className="famcard__go" />
          </Link>
        </Reveal>
      ))}
    </ul>
  );
}

export default function FamilyIndex() {
  return (
    <div className="wrap page">
      <Reveal className="pagehead">
        <p className="eyebrow">For each family&rsquo;s point of contact</p>
        <h1>Family views</h1>
        <p className="lede">Every family has its own page showing its share of the practice portfolio. Choose a family to open it.</p>
      </Reveal>
      <Suspense fallback={<FamilyListSkeleton />}>
        <FamilyList />
      </Suspense>
    </div>
  );
}
