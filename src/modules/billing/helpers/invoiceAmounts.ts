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
    (total, item) => total + Number(item.grand_total ?? item.total ?? 0), 0
  );
  return invoiceAmounts({ total: sum + tax, totalDiscount: discount, init_payment: initialPayment });
}

export function stripAutomaticPricing<T extends { discount?: number; pricing_snapshot?: { promotion_discount?: number | string } | null; promotion_id?: string | null }>(product: T) {
  const { pricing_snapshot, promotion_id: _promotionId, ...rest } = product;
  return { ...rest, discount: Math.max(0, Number(product.discount || 0) - Number(pricing_snapshot?.promotion_discount || 0)) };
}
