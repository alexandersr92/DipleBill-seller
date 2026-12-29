import { expect, it } from 'vitest';
import {
  hasManualPrice,
  invoiceAmounts,
  mapVerifiedPricingLines,
  quotedInvoiceAmounts,
  requiresOnlineReprice,
  stripAutomaticPricing
} from './invoiceAmounts';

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
  const freeItems = [{ grand_total: 10.1 }];
  expect(quotedInvoiceAmounts(pricedProducts, freeItems, 5, 2.5, 20)).toEqual({
    grandTotal: 82.92,
    balance: 62.92
  });
});

it('no vuelve negativo el total ni descuenta el abono del importe facturado', () => {
  expect(quotedInvoiceAmounts([{ grand_total: 20 }], [], 30, 0, 0)).toEqual({
    grandTotal: 0,
    balance: 0
  });
  expect(quotedInvoiceAmounts([{ grand_total: 50 }], [], 0, 0, 60)).toEqual({
    grandTotal: 50,
    balance: 0
  });
});

it('elimina el descuento automático guardado preservando el descuento manual para recotizar', () => {
  expect(
    stripAutomaticPricing({
      discount: 25,
      promotion_id: 'old',
      pricing_snapshot: { promotion_discount: '20' },
      price: 100
    })
  ).toEqual({ discount: 5, price: 100 });
});

it('solo exige recotizar offline cuando la línea guardada realmente usa mayorista o promoción', () => {
  expect(requiresOnlineReprice({ price_tier: 'wholesale' })).toBe(true);
  expect(requiresOnlineReprice({ pricing_snapshot: { promotion_id: 'promo-1' } })).toBe(true);
  expect(requiresOnlineReprice({ pricing_snapshot: { promotion_discount: '5' } })).toBe(true);
  expect(
    requiresOnlineReprice({
      pricing_snapshot: { price_source: 'store_inventory', cost_source: 'inventory' }
    })
  ).toBe(false);
  expect(requiresOnlineReprice({ price_tier: 'retail' })).toBe(false);
});

it('asocia los precios verificados a cada fila sin desplazar por regalías o conceptos libres', () => {
  const cart = [
    { temp_id: 'a', product_id: 'same', item_type: 'product' },
    { temp_id: 'free', item_type: 'free' },
    { temp_id: 'b', product_id: 'same', item_type: 'product' }
  ];
  const quote = [
    { product_id: 'same', price: 100, discount: 10 },
    { product_id: 'reward', item_type: 'gift', price: 0 },
    {
      product_id: 'same',
      price: 80,
      price_tier: 'wholesale',
      wholesale_tier_name: 'Distribuidor',
      price_source: 'store_inventory'
    }
  ];
  expect(mapVerifiedPricingLines(cart, quote)).toEqual({ a: quote[0], b: quote[2] });
  expect(mapVerifiedPricingLines(cart, quote.slice(0, 2))).toEqual({});
});

it('solo marca como manual un precio editado explícitamente o guardado con ese origen', () => {
  expect(hasManualPrice({ pricing_snapshot: { price_source: 'manual' } })).toBe(true);
  expect(hasManualPrice({ price_source: 'legacy_inventory' })).toBe(false);
  expect(hasManualPrice({})).toBe(false);
});
