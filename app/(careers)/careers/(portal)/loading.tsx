import { CareersListSkeleton } from "@/app/(careers)/careers/_components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <section className="mx-auto w-full max-w-[1440px] px-5 pb-[100px] pt-[60px] sm:px-10" aria-hidden="true">
      <div className="grid items-center gap-10 bg-gradient-to-br from-tertiary via-tertiary-container to-primary p-8 sm:p-12 lg:grid-cols-2 lg:gap-[60px] lg:px-[72px] lg:py-[88px]">
        <div className="flex flex-col gap-7">
          <Skeleton className="h-[339px] w-full bg-white/15" />
          <Skeleton className="h-[59px] w-[287px] rounded-full bg-white/15" />
        </div>
        <div className="grid grid-cols-3 gap-3 sm:gap-4">
          <Skeleton className="col-span-3 aspect-[16/10] bg-white/15" />
          <Skeleton className="aspect-[4/3] bg-white/15" />
          <Skeleton className="aspect-[4/3] bg-white/15" />
          <Skeleton className="aspect-[4/3] bg-white/15" />
        </div>
      </div>
      <div className="pt-20">
        <CareersListSkeleton />
      </div>
    </section>
  );
}
