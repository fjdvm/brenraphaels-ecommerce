import {
  refundMethodLabels, refundMethods,
  type RefundDestinationErrors, type RefundDestinationValues, type RefundMethod,
} from "@/lib/returns/refund-destination";

const fieldClass = "w-full border border-line bg-white px-4 py-3 text-sm tracking-[0.35px] outline-none focus:ring-2 focus:ring-ring";
const labelClass = "text-[13px] font-medium tracking-[0.35px] text-ink";
const errorClass = "text-sm text-red-700";

/** Common banks offered as suggestions; any other bank can be typed. */
const BANKS = ["BDO", "BPI", "Security Bank", "UnionBank", "Metrobank", "Landbank"];

/**
 * The GCash, Maya or bank account a refund is sent to by hand (owner's decision, 2026-12-13). Shared by the account
 * link a refund email opens and the failed-delivery Request refund. `idPrefix` keeps the field ids unique on the page.
 */
export function RefundAccountFields({ values, errors, showErrors, onChange, idPrefix = "refund" }: {
  values: RefundDestinationValues;
  errors: RefundDestinationErrors;
  showErrors: boolean;
  onChange: (patch: Partial<RefundDestinationValues>) => void;
  idPrefix?: string;
}) {
  return (
    <>
      <div className="flex flex-col gap-2">
        <label className={labelClass} htmlFor={`${idPrefix}-method`}>Refund method</label>
        <select className={fieldClass} id={`${idPrefix}-method`} onChange={(event) => onChange({ method: event.target.value as RefundMethod | "" })} value={values.method}>
          <option value="">Choose a method</option>
          {refundMethods.map((value) => <option key={value} value={value}>{refundMethodLabels[value]}</option>)}
        </select>
        {showErrors && errors.method ? <p className={errorClass} role="alert">{errors.method}</p> : null}
      </div>
      {values.method === "bank-transfer" ? (
        <div className="flex flex-col gap-2">
          <label className={labelClass} htmlFor={`${idPrefix}-bank`}>Bank name</label>
          <input className={fieldClass} id={`${idPrefix}-bank`} list={`${idPrefix}-banks`} maxLength={100} onChange={(event) => onChange({ bankName: event.target.value })} value={values.bankName} />
          <datalist id={`${idPrefix}-banks`}>{BANKS.map((bank) => <option key={bank} value={bank} />)}</datalist>
          {showErrors && errors.bankName ? <p className={errorClass} role="alert">{errors.bankName}</p> : null}
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <label className={labelClass} htmlFor={`${idPrefix}-name`}>Account name</label>
        <input autoComplete="name" className={fieldClass} id={`${idPrefix}-name`} maxLength={100} onChange={(event) => onChange({ accountName: event.target.value })} value={values.accountName} />
        {showErrors && errors.accountName ? <p className={errorClass} role="alert">{errors.accountName}</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <label className={labelClass} htmlFor={`${idPrefix}-number`}>{values.method === "bank-transfer" ? "Account number" : "Mobile number"}</label>
        <input autoComplete="off" className={fieldClass} id={`${idPrefix}-number`} inputMode="numeric" maxLength={30} onChange={(event) => onChange({ accountNumber: event.target.value })} value={values.accountNumber} />
        {showErrors && errors.accountNumber ? <p className={errorClass} role="alert">{errors.accountNumber}</p> : null}
      </div>
    </>
  );
}
