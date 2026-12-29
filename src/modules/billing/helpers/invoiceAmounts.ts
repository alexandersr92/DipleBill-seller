// La API registra el abono por separado. Solo el saldo mostrado lo descuenta.
export function invoiceAmounts(summary: {
  total: number;
  totalDiscount: number;
  init_payment?: number;
}) {
  const grandTotal = Math.max(0, Math.round((summary.total - summary.totalDiscount) * 100)) / 100;
  const balance = Math.max(0, Math.round((grandTotal - (summary.init_payment ?? 0)) * 100)) / 100;
  return { grandTotal, balance };
}

// The quote includes line discounts and line tax; invoice-level discount/tax
// remain separate. Credit abonos reduce the balance, never the invoice total.
export function quotedInvoiceAmounts(
  items: Array<{ grand_total?: number | string; total?: number | string }>,
  freeItems: Array<{ grand_total?: number | string; total?: number | string }>,
  discount: number,
  tax: number,
  initialPayment: number
) {
  const sum = [...items, ...freeItems].reduce(
    (total, item) => total + Number(item.grand_total ?? item.total ?? 0),
    0
  );
  return invoiceAmounts({
    total: sum + tax,
    totalDiscount: discount,
    init_payment: initialPayment
  });
}

// A manual amount is a deliberate cashier edit, not just a stale catalog price.
export function hasManualPrice(product: {
  price_source?: string | null;
  pricing_snapshot?: { price_source?: string | null } | null;
}) {
  return product.pricing_snapshot?.price_source === 'manual' || product.price_source === 'manual';
}

export function stripAutomaticPricing<
  T extends {
    discount?: number;
    pricing_snapshot?: { promotion_discount?: number | string } | null;
    promotion_id?: string | null;
  }
>(product: T) {
  const rest = { ...product };
  const promotion_discount = Number(product.pricing_snapshot?.promotion_discount || 0);
  delete rest.pricing_snapshot;
  delete rest.promotion_id;
  return { ...rest, discount: Math.max(0, Number(product.discount || 0) - promotion_discount) };
}

export function requiresOnlineReprice(product: {
  price_tier?: 'retail' | 'wholesale' | 'promotion' | 'gift';
  promotion_id?: string | null;
  pricing_snapshot?: {
    promotion_id?: string | null;
    promotion_discount?: number | string;
    [key: string]: unknown;
  } | null;
}) {
  return (
    product.price_tier === 'wholesale' ||
    Boolean(
      product.promotion_id ||
        product.pricing_snapshot?.promotion_id ||
        Number(product.pricing_snapshot?.promotion_discount || 0) > 0
    )
  );
}

export type VerifiedPricingLine = {
  item_type?: string;
  product_id?: string | null;
  price?: number | string;
  discount?: number | string;
  grand_total?: number | string;
  tax?: number | string;
  total?: number | string;
  price_tier?: string;
  promotion_id?: string | null;
  wholesale_tier_id?: string | null;
  wholesale_tier_name?: string | null;
  price_source?: string | null;
  pricing_snapshot?: { promotion_discount?: number | string; [key: string]: unknown } | null;
};

// Quote results preserve paid-line order, but may insert a gift after its
// qualifying line. Don't let that shift the displayed price onto another row.
export function mapVerifiedPricingLines(
  cart: Array<{ temp_id?: string; item_type?: string; product_id?: string | null }>,
  quote: VerifiedPricingLine[]
): Record<string, VerifiedPricingLine> {
  const paid = quote.filter((line) => line.item_type !== 'gift' && line.item_type !== 'free');
  const products = cart.filter((line) => line.item_type !== 'gift' && line.item_type !== 'free');
  if (
    paid.length !== products.length ||
    paid.some((line, i) => line.product_id !== products[i].product_id)
  )
    return {};
  const mapped: Record<string, VerifiedPricingLine> = {};
  products.forEach((product, i) => {
    if (product.temp_id) mapped[product.temp_id] = paid[i];
  });
  return mapped;
}
