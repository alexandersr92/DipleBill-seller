import { expect, it } from 'vitest';
import { invoiceAmounts } from './invoiceAmounts';

it('mantiene el total facturado con descuento y resta el abono solo del saldo', () => {
  for (const initial of [0, 25.25, 50, 100]) {
    const result = invoiceAmounts({ total: 120, totalDiscount: 20, init_payment: initial });
    expect(result).toEqual({ grandTotal: 100, balance: 100 - initial });
  }
});
