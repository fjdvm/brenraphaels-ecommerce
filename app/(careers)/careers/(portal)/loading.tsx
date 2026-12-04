import { CareersListSkeleton } from "@/app/(careers)/careers/_components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-hidden="true">
      <section className="flex min-h-[560px] items-center bg-gradient-to-br from-tertiary via-tertiary-container to-primary lg:min-h-[680px]">
        <div className="flex w-full flex-col gap-7 px-5 py-24 sm:px-10 lg:px-[72px] lg:py-[120px]">
          <Skeleton className="h-[339px] w-full max-w-[660px] bg-white/15" />
          <Skeleton className="h-[59px] w-[287px] rounded-full bg-white/15" />
        </div>
      </section>
      <section className="mx-auto w-full max-w-[1440px] px-5 pb-[100px] pt-[100px] sm:px-10">
        <CareersListSkeleton />
      </section>
    </div>
  );
}
