const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Centavos shown as pesos, always with 2 decimals: "₱219.00", "₱2,500.00" (owner's rule, 2026-12-09). */
export function formatPeso(amountInCentavos: number) {
  return pesos.format(amountInCentavos / 100);
}
