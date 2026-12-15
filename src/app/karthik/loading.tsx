import { KarthikSkeleton, PageHeadSkel } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="wrap page">
      <PageHeadSkel />
      <section className="section"><KarthikSkeleton /></section>
    </div>
  );
}
