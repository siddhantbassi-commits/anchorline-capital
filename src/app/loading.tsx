import { HomeHeadlineSkeleton, PageHeadSkel } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="wrap page home">
      <section className="hero">
        <div><PageHeadSkel /></div>
        <div className="card hero__card"><HomeHeadlineSkeleton /></div>
      </section>
    </div>
  );
}
