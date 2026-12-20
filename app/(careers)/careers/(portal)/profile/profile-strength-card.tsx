import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import type { profileStrength } from "./profile-strength";

export function ProfileStrengthCard({ percent, steps }: ReturnType<typeof profileStrength>) {
  return (
    <section className="order-first flex flex-col gap-3 bg-primary px-5 py-[22px] text-white sm:gap-[18px] sm:p-10 lg:order-none">
      <p className="text-xs font-medium uppercase leading-normal tracking-[0.15em] text-accent">Profile strength</p>
      <p className="font-serif text-[22px] leading-[1.3] sm:text-[40px] sm:leading-[1.2]">{percent}% complete</p>
      <div role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Profile strength" className="h-2 overflow-hidden bg-white">
        <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
      </div>
      <ul className="flex flex-col gap-[18px]">
        {steps.map((step) => (
          <li key={step.label} className="flex items-center gap-2.5 text-sm tracking-[0.35px]">
            <span aria-hidden className={cn("flex size-[22px] shrink-0 items-center justify-center rounded-full", step.done ? "bg-accent text-primary" : "border-[1.5px] border-white/40")}>
              {step.done ? <Check className="size-3" strokeWidth={2.5} /> : null}
            </span>
            {step.label}
            <span className="sr-only">{step.done ? " (done)" : " (to do)"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
