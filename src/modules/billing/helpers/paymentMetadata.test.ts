import { expect, it } from 'vitest';
import { cashReceived } from './paymentMetadata';

it('muestra el efectivo recibido de comprobantes nuevos y anteriores sin perder ceros', () => {
  expect(cashReceived({ paid_in_nio: 100, paid_in_usd: 0 })).toEqual({ nio: 100, usd: 0 });
  expect(cashReceived({ paid_nio: '20', paid_usd: 5 })).toEqual({ nio: 20, usd: 5 });
  expect(cashReceived({ paid_in_nio: 0, paid_nio: 100 })).toEqual({ nio: 0, usd: 0 });
});
