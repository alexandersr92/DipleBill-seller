import { describe, expect, it, vi } from 'vitest';
import type { IGetInvoiceResponse } from '@diplebill/core';
import { defaults, invoiceParams } from './invoiceFilters';
import { getAllInvoices } from './billingThunks';
import reducer from '../slices/billingSlice';
vi.mock('@/helpers/axiosInstance', () => ({ default: {} }));

describe('lista de facturas', () => {
  const today = '2026-12-22';
  const query = invoiceParams(
    { ...defaults('caja'), page: 2, search: ' 123 ', method: 'CARD' },
    'tienda',
    today,
    false,
    'caja'
  );
  it('mantiene el turno sin limitarlo a hoy y separa proformas', () => {
    expect(query).toMatchObject({
      search: '123',
      method: 'CARD',
      page: 2,
      store_id: 'tienda',
      cash_session_id: 'caja',
      include_summary: 1
    });
    expect(query.date_from).toBeUndefined();
    const proformas = invoiceParams(defaults('caja'), 'tienda', today, true, 'caja');
    expect(proformas.invoice_status).toBe('proforma');
    expect(proformas.cash_session_id).toBeUndefined();
    expect(proformas.include_summary).toBeUndefined();
    expect(proformas.date_from).toBe(today);
  });
  it('ignora respuestas y errores antiguos y admite servidores sin resumen', () => {
    const data = {
      data: [],
      meta: { current_page: 2, per_page: 2, last_page: 2, total: 4 },
      summary: {
        currency: 'C$',
        valid_amount: '600.00',
        valid_count: 3,
        canceled_amount: 90,
        canceled_count: 1
      }
    } as IGetInvoiceResponse;
    let state = reducer(undefined, getAllInvoices.pending('old', query));
    state = reducer(state, getAllInvoices.pending('new', query));
    state = reducer(state, getAllInvoices.fulfilled(data, 'new', query));
    state = reducer(state, getAllInvoices.rejected(null, 'old', query));
    state = reducer(state, getAllInvoices.fulfilled({ ...data, summary: undefined }, 'old', query));
    expect(state.invoiceListSummary?.valid_amount).toBe('600.00');
    expect(state.listFailed).toBe(false);
    state = reducer(state, getAllInvoices.pending('legacy', query));
    expect(state.invoiceListSummary).toBeNull();
    state = reducer(
      state,
      getAllInvoices.fulfilled({ ...data, summary: undefined }, 'legacy', query)
    );
    expect(state.pagination.totalItems).toBe(4);
    expect(state.invoiceListSummary).toBeNull();
  });
});

it('conserva producto y concepto independiente al agregar, editar y quitar', async () => {
  const {
    loadProductsToBilling,
    addProductsToBilling,
    updateFreeInvoiceItem,
    deleteSelectedProduct
  } = await import('../slices/billingSlice');
  const product = {
    id: 'p',
    product_id: 'p',
    quantity: 2,
    price: 100,
    total: 200,
    grand_total: 200
  };
  let state = reducer(
    undefined,
    loadProductsToBilling([product as Parameters<typeof addProductsToBilling>[0]])
  );
  const sum = () => state.productsSelected.reduce((n, item) => n + item.grand_total, 0);
  for (let i = 0; i < 20; i++) {
    state = reducer(
      state,
      addProductsToBilling({
        item_type: 'free',
        description: 'Envío',
        quantity: 1,
        price: 50,
        cost: 0
      } as Parameters<typeof addProductsToBilling>[0])
    );
    expect(sum()).toBe(250);
    const line = state.productsSelected[1];
    expect(line).toMatchObject({ product_id: null, inventory_id: null });
    state = reducer(
      state,
      updateFreeInvoiceItem({
        temp_id: line.temp_id!,
        description: 'Envío',
        quantity: 1,
        price: 60,
        cost: 0
      })
    );
    expect(sum()).toBe(260);
    state = reducer(state, deleteSelectedProduct(line.temp_id!));
    expect(sum()).toBe(200);
    expect(state.productsSelected[0]).toMatchObject(product);
  }
});

it('preserva el precio manual, recalcula el subtotal y permite volver al precio de catálogo', async () => {
  const { loadProductsToBilling, updateProductField, resetManualPrice } = await import('../slices/billingSlice');
  let state = reducer(undefined, loadProductsToBilling([{id:'p',product_id:'p',name:'Producto demo',quantity:1,price:485,total:485,grand_total:485,discount:0,tax:0}]));
  const id=state.productsSelected[0].temp_id!;
  state=reducer(state,updateProductField({id,field:'price',value:550}));
  expect(state.productsSelected[0]).toMatchObject({price:550,total:550,grand_total:550,pricing_snapshot:{price_source:'manual'}});
  state=reducer(state,updateProductField({id,field:'quantity',value:2}));
  expect(state.productsSelected[0]).toMatchObject({price:550,total:1100,grand_total:1100});
  state=reducer(state,updateProductField({id,field:'total',value:1000}));
  expect(state.productsSelected[0]).toMatchObject({price:500,total:1000,grand_total:1000});
  state=reducer(state,resetManualPrice(id));
  expect(state.productsSelected[0].pricing_snapshot?.price_source).toBeUndefined();
  expect(state.productsSelected[0].price_source).toBeUndefined();
  expect(state.productsSelected[0]).toMatchObject({price:485,total:970,grand_total:970});
});

it('suma una unidad y actualiza todos los totales al escanear el mismo producto', async () => {
  const {addProductsToBilling}=await import('../slices/billingSlice');
  const item={id:'detail-1',product_id:'p1',inventory_id:'w1',name:'Cuaderno',price:100,quantity:1,total:100,grand_total:100,discount:0,tax:0};
  let state=reducer(undefined,addProductsToBilling(item));
  state=reducer(state,addProductsToBilling(item));
  state=reducer(state,addProductsToBilling(item));
  expect(state.productsSelected).toHaveLength(1);
  expect(state.productsSelected[0]).toMatchObject({quantity:3,total:300,grand_total:300});
});
