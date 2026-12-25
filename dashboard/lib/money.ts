/** An amount in the currency of the home, such as "₹11.25". Null when the home has set no electricity price. */
export function money(
  amount: number | null | undefined,
  currency: string | null | undefined,
  digits = 2,
): string | null {
  if (amount == null || !currency) return null;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount);
}
