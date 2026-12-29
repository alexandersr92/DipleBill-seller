import { expect, it } from 'vitest';
import { invoiceAmounts, quotedInvoiceAmounts, stripAutomaticPricing } from './invoiceAmounts';

it('mantiene el total facturado con descuento y resta el abono solo del saldo', () => {
  for (const initial of [0, 25.25, 50, 100]) {
    const result = invoiceAmounts({ total: 120, totalDiscount: 20, init_payment: initial });
    expect(result).toEqual({ grandTotal: 100, balance: 100 - initial });
  }
});

it('calcula el mismo total para cobrar que el servidor con promociones, regalías y conceptos libres', () => {
  const pricedProducts = [
    { grand_total: '75.32', total: 100 }, // mayorista / descuento de línea incluido
    { grand_total: 0, total: 0 } // regalía
  ];
  const freeItems = [{ grand_total: 10.10 }];
  expect(quotedInvoiceAmounts(pricedProducts, freeItems, 5, 2.5, 20)).toEqual({
    grandTotal: 82.92,
    balance: 62.92
  });
});

it('no vuelve negativo el total ni descuenta el abono del importe facturado', () => {
  expect(quotedInvoiceAmounts([{ grand_total: 20 }], [], 30, 0, 0)).toEqual({ grandTotal: 0, balance: 0 });
  expect(quotedInvoiceAmounts([{ grand_total: 50 }], [], 0, 0, 60)).toEqual({ grandTotal: 50, balance: 0 });
});

it('elimina el descuento automático guardado preservando el descuento manual para recotizar', () => {
  expect(stripAutomaticPricing({ discount: 25, promotion_id: 'old', pricing_snapshot: { promotion_discount: '20' }, price: 100 })).toEqual({ discount: 5, price: 100 });
});
