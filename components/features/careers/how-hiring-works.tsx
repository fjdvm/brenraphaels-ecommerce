import { eyebrowClass } from "@/components/features/about/section-heading";
import { Reveal } from "@/components/shared/reveal";

const steps = [
  { title: "Apply", text: "Send your profile and résumé for an open role." },
  { title: "Review", text: "Our team reviews your application and gets back to you." },
  { title: "Interview", text: "We'll message you to schedule a short interview." },
  { title: "Welcome", text: "Join the Bren Raphael's family!" },
];

/** The four hiring steps; the header's "How hiring works" link scrolls here. */
export function HowHiringWorks() {
  return (
    <section id="how-hiring-works" className="mx-auto w-full max-w-[1440px] scroll-mt-32 px-5 pb-[100px] sm:px-10">
      <Reveal>
        <div className="flex flex-col gap-2">
          <p className={eyebrowClass}>Your path to joining us</p>
          <h2 className="font-serif text-3xl leading-[1.2] text-primary sm:text-[32px]">How hiring works</h2>
        </div>
        <ol data-stagger className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((step, index) => (
            <li
              key={step.title}
              className="flex items-start gap-4 border-t-2 border-primary bg-surface-soft p-[30px] transition-colors hover:bg-lavender"
            >
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-medium tracking-[0.35px] text-white">
                {index + 1}
              </span>
              <div className="flex flex-col gap-1">
                <h3 className="font-serif text-lg leading-9 text-primary">{step.title}</h3>
                <p className="text-sm leading-normal tracking-[0.35px] text-body">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </Reveal>
    </section>
  );
}
