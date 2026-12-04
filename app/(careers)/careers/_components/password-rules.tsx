import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import { metPasswordRules, passwordRules } from "@/lib/validators/password-rules";

/** Live checklist of the password rules under a new Applicant password; each chip turns green once its rule is met. */
export function PasswordRules({ password }: { password: string }) {
  const met = metPasswordRules(password);
  return (
    <ul aria-label="Password rules" className="flex flex-wrap gap-2">
      {passwordRules.map((rule, index) => (
        <li
          key={rule.label}
          data-met={met[index]}
          className={cn(
            "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs tracking-[0.35px]",
            met[index] ? "bg-green-100 text-green-700" : "bg-surface-soft text-muted",
          )}
        >
          <Check aria-hidden className="size-3.5 shrink-0" />
          {rule.label}
          <span className="sr-only">{met[index] ? " (met)" : " (not met yet)"}</span>
        </li>
      ))}
    </ul>
  );
}
