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
