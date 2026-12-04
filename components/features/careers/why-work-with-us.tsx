import { Flag, House, Sprout } from "lucide-react";

import { eyebrowClass } from "@/components/features/about/section-heading";
import { Reveal } from "@/components/shared/reveal";

const reasons = [
  { icon: House, title: "A family business", text: "Grow with a team built on family, faith and perseverance." },
  { icon: Flag, title: "Proudly Filipino", text: "Help bring authentic ube flavors closer to every home." },
  { icon: Sprout, title: "Real impact", text: "Support local communities and better income for Filipino farmers." },
];

/** The three reasons to work here, on a lavender band; the header's "Life at Bren Raphael's" link scrolls here. */
export function WhyWorkWithUs() {
  return (
    <section id="life" className="scroll-mt-6 bg-lavender-soft">
      <Reveal>
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-8 px-5 py-[100px] sm:px-10">
          <div className="flex flex-col gap-2">
            <p className={eyebrowClass}>Life at Bren Raphael&apos;s</p>
            <h2 className="font-serif text-3xl leading-[1.2] text-primary sm:text-[32px]">Why work with us</h2>
          </div>
          <ul data-stagger className="grid gap-5 md:grid-cols-3">
            {reasons.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-4 bg-white p-[30px] transition-colors hover:bg-lavender">
                <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-lavender text-primary">
                  <Icon className="size-[22px]" strokeWidth={1.5} />
                </span>
                <div className="flex flex-col gap-1">
                  <h3 className="font-serif text-lg leading-[44px] text-primary">{title}</h3>
                  <p className="text-[15px] leading-[23px] tracking-[0.35px] text-body">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Reveal>
    </section>
  );
}
