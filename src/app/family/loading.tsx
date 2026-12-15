import { FamilyListSkeleton, PageHeadSkel } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="wrap page">
      <PageHeadSkel />
      <FamilyListSkeleton />
    </div>
  );
}
