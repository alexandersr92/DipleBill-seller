import 'fake-indexeddb/auto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { AxiosHeaders } from 'axios';
import { db } from '@/modules/offline/db';
import axiosInstance from '@/helpers/axiosInstance';
import {
  draftService,
  DRAFTS_UPDATED_EVENT,
  getDraftById,
  getDrafts,
  saveSharedDraft
} from './draftService';
import { IInvoiceProduct } from '@diplebill/core';

vi.mock('@/helpers/axiosInstance', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }
}));

// Polyfill localStorage & window events for the node vitest environment
const storageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value.toString();
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    }
  };
})();

if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storageMock,
    writable: true
  });
}

if (typeof globalThis.window === 'undefined') {
  const listeners: Record<string, ((event: Event) => void)[]> = {};
  Object.defineProperty(globalThis, 'window', {
    value: {
      addEventListener: (event: string, cb: (event: Event) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(cb);
      },
      removeEventListener: (event: string, cb: (event: Event) => void) => {
        if (!listeners[event]) return;
        listeners[event] = listeners[event].filter((fn) => fn !== cb);
      },
      dispatchEvent: (event: Event) => {
        const cbs = listeners[event.type] || [];
        cbs.forEach((fn) => fn(event));
        return true;
      }
    },
    writable: true
  });
}

const sampleProducts: IInvoiceProduct[] = [
  {
    id: 'prod-1',
    product_id: 'prod-1',
    sku: 'SKU-001',
    barcode: '741001',
    name: 'Cuaderno Universitario',
    price: 50,
    quantity: 2,
    discount: 10,
    total: 100,
    tax: 0,
    grand_total: 90,
    inventory_id: 'inv-1',
    image: '',
    cost: 30,
    min_stock: 5,
    unit_of_measure: 'UND',
    categories: [],
    tags: [],
    inventory: []
  }
];

const now = '2026-12-09T12:00:00Z';
const sharedDraft = {
  id: '78360efb-5349-46a2-bd34-2235623bfec1',
  store_id: 'store-1',
  seller_id: 'seller-1',
  seller: 'Vendedor A',
  client_id: 'client-1',
  client_name: 'Juan Pérez',
  invoice_number: 'DFT-260912',
  reference_name: 'Mostrador 2',
  is_credit: true,
  sell_type: 'credito',
  method: 'CASH',
  invoice_expiration: '2026-12-31',
  draft_version: '9286b535-66cb-4229-a6de-0f7f359df714',
  discount: '10.00',
  tax: '0.00',
  grand_total: '90.00',
  total_items: '2.00',
  created_at: now,
  updated_at: now,
  invoice_details: [
    {
      ...sampleProducts[0],
      item_type: 'product',
      product_name: 'Cuaderno Universitario',
      quantity: '2.00',
      price: '50.00'
    }
  ]
};

const draftInput = {
  store_id: 'store-1',
  seller_id: 'seller-1',
  client_id: 'client-1',
  client_name: 'Juan Pérez',
  sell_type: 'credito',
  isCredit: true,
  grand_total: 90,
  discount: 10,
  total: 100,
  tax: 0,
  total_items: 2,
  products: sampleProducts,
  reference_name: 'Mostrador 2'
};

const response = (data: unknown, status = 200) => ({
  status,
  data,
  statusText: '',
  headers: {},
  config: { headers: new AxiosHeaders() }
});

describe('draftService integration & contract', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await db.delete();
    await db.open();
  });

  afterEach(async () => {
    localStorage.clear();
    await db.delete();
  });

  it('guarda un borrador localmente sin afectar inventario ni caja', async () => {
    // 1. Simular producto en catálogo con stock
    await db.products.put({
      id: 'prod-1',
      product_id: 'prod-1',
      inventory_id: 'inv-1',
      inventory_name: 'Bodega Central',
      name: 'Cuaderno Universitario',
      quantity: 15,
      status: 'active',
      price: 50,
      barcode: '741001',
      sku: 'SKU-001',
      store_id: 'store-1',
      name_lower: 'cuaderno universitario',
      sku_lower: 'sku-001',
      barcode_lower: '741001'
    });

    const eventListener = vi.fn();
    window.addEventListener(DRAFTS_UPDATED_EVENT, eventListener);

    // 2. Guardar borrador
    const saved = draftService.saveDraft({
      store_id: 'store-1',
      seller_id: 'seller-1',
      seller_name: 'Cajero Test',
      client_id: 'cli-1',
      client_name: 'Juan Perez',
      invoice_note: 'Esperando confirmación',
      sell_type: 'contado',
      isCredit: false,
      products: sampleProducts,
      total: 100,
      discount: 10,
      tax: 0,
      grand_total: 90,
      total_items: 2,
      reference_name: 'Venta Juan'
    });

    expect(saved).toBeDefined();
    expect(saved.id).toBeDefined();
    expect(saved.reference_name).toBe('Venta Juan');
    expect(saved.grand_total).toBe(90);
    expect(eventListener).toHaveBeenCalled();

    // 3. Verificar que el inventario no se modificó
    const cachedProd = await db.products.get('prod-1');
    expect(cachedProd?.quantity).toBe(15); // NO descontó stock

    // 4. Verificar que no se encoló ninguna factura fiscal de caja
    const offlineInvoicesCount = await db.offline_invoices.count();
    expect(offlineInvoicesCount).toBe(0); // NO afectó caja

    window.removeEventListener(DRAFTS_UPDATED_EVENT, eventListener);
  });

  it('lista y filtra borradores por tienda respetando orden cronológico', () => {
    draftService.saveDraft({
      store_id: 'store-1',
      client_id: null,
      client_name: 'Borrador 1',
      sell_type: 'contado',
      isCredit: false,
      products: sampleProducts,
      total: 100,
      discount: 0,
      tax: 0,
      grand_total: 100,
      total_items: 2,
      reference_name: 'Ref 1'
    });

    draftService.saveDraft({
      store_id: 'store-2',
      client_id: null,
      client_name: 'Borrador Otra Tienda',
      sell_type: 'contado',
      isCredit: false,
      products: sampleProducts,
      total: 50,
      discount: 0,
      tax: 0,
      grand_total: 50,
      total_items: 1,
      reference_name: 'Ref Otra Tienda'
    });

    draftService.saveDraft({
      store_id: 'store-1',
      client_id: null,
      client_name: 'Borrador 2',
      sell_type: 'credito',
      isCredit: true,
      products: sampleProducts,
      total: 200,
      discount: 20,
      tax: 0,
      grand_total: 180,
      total_items: 4,
      reference_name: 'Ref 2'
    });

    const store1Drafts = draftService.getDrafts('store-1');
    expect(store1Drafts).toHaveLength(2);
    expect(store1Drafts[0].reference_name).toBe('Ref 2');
    expect(store1Drafts[1].reference_name).toBe('Ref 1');

    const store2Drafts = draftService.getDrafts('store-2');
    expect(store2Drafts).toHaveLength(1);
    expect(store2Drafts[0].reference_name).toBe('Ref Otra Tienda');
  });

  it('permite actualizar un borrador existente', () => {
    const initial = draftService.saveDraft({
      store_id: 'store-1',
      client_id: null,
      client_name: 'Cliente Original',
      sell_type: 'contado',
      isCredit: false,
      products: sampleProducts,
      total: 100,
      discount: 0,
      tax: 0,
      grand_total: 100,
      total_items: 2,
      reference_name: 'Mesa 1'
    });

    const updated = draftService.saveDraft({
      id: initial.id,
      created_at: initial.created_at,
      store_id: 'store-1',
      client_id: 'cli-99',
      client_name: 'Cliente Actualizado',
      sell_type: 'credito',
      isCredit: true,
      products: sampleProducts,
      total: 150,
      discount: 10,
      tax: 0,
      grand_total: 140,
      total_items: 3,
      reference_name: 'Mesa 1 - Modificado'
    });

    expect(updated.id).toBe(initial.id);
    expect(updated.client_name).toBe('Cliente Actualizado');
    expect(updated.reference_name).toBe('Mesa 1 - Modificado');

    const all = draftService.getDrafts('store-1');
    expect(all).toHaveLength(1);
    expect(all[0].reference_name).toBe('Mesa 1 - Modificado');
  });

  it('permite eliminar un borrador', () => {
    const saved = draftService.saveDraft({
      store_id: 'store-1',
      client_id: null,
      client_name: 'Por Eliminar',
      sell_type: 'contado',
      isCredit: false,
      products: sampleProducts,
      total: 100,
      discount: 0,
      tax: 0,
      grand_total: 100,
      total_items: 2
    });

    expect(draftService.getDrafts('store-1')).toHaveLength(1);

    draftService.deleteDraft(saved.id);

    expect(draftService.getDrafts('store-1')).toHaveLength(0);
    expect(draftService.getDraftById(saved.id)).toBeNull();
  });

  it('abre desde el servidor un borrador de otro vendedor aunque este equipo no tenga copia', async () => {
    vi.mocked(axiosInstance.get)
      .mockResolvedValueOnce(response({ data: [sharedDraft], meta: { last_page: 2 } }))
      .mockResolvedValueOnce(
        response({ data: [{ ...sharedDraft, id: 'next-draft' }], meta: { last_page: 2 } })
      )
      .mockResolvedValueOnce(response({ data: sharedDraft }));

    expect(draftService.getDraftById(sharedDraft.id)).toBeNull();
    const drafts = await getDrafts('store-1', true);
    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toMatchObject({
      reference_name: 'Mostrador 2',
      seller_name: 'Vendedor A',
      invoice_expiration: '2026-12-31',
      isCredit: true,
      is_shared: true,
      products: [{ name: 'Cuaderno Universitario', quantity: 2, price: 50 }]
    });
    expect(axiosInstance.get).toHaveBeenNthCalledWith(2, '/v1/invoices/drafts', {
      params: { store_id: 'store-1', page: 2, per_page: 50, sort_by: 'updated_at', order: 'desc' }
    });

    const loaded = await getDraftById(sharedDraft.id, 'store-1', true);
    expect(loaded).toEqual(drafts[0]);
    expect(axiosInstance.get).toHaveBeenLastCalledWith(`/v1/invoices/drafts/${sharedDraft.id}`);
    vi.mocked(axiosInstance.put).mockResolvedValueOnce(response({ data: sharedDraft }));
    await saveSharedDraft({ ...loaded!, invoice_note: 'Editado en otra caja' }, true);
    expect(axiosInstance.put).toHaveBeenCalledWith(
      `/v1/invoices/drafts/${sharedDraft.id}`,
      expect.objectContaining({
        draft_version: sharedDraft.draft_version,
        invoice_note: 'Editado en otra caja'
      })
    );
  });

  it('conserva un borrador offline si falla la publicación y lo comparte después con el mismo ID', async () => {
    const local = await saveSharedDraft({ ...draftInput, id: sharedDraft.id }, false);
    expect(local.is_shared).toBe(false);
    expect(axiosInstance.post).not.toHaveBeenCalled();
    vi.mocked(axiosInstance.post).mockRejectedValueOnce(new Error('Sin conexión'));
    vi.mocked(axiosInstance.get).mockResolvedValueOnce(
      response({ data: [], meta: { last_page: 1 } })
    );
    expect(await getDrafts('store-1', true)).toEqual([local]);

    vi.mocked(axiosInstance.post).mockResolvedValueOnce(response({ data: sharedDraft }, 201));
    vi.mocked(axiosInstance.get).mockResolvedValueOnce(
      response({ data: [sharedDraft], meta: { last_page: 1 } })
    );
    const synced = await getDrafts('store-1', true);
    expect(synced).toHaveLength(1);
    expect(synced[0].is_shared).toBe(true);
    expect(axiosInstance.post).toHaveBeenCalledTimes(2);
    expect(axiosInstance.post).toHaveBeenLastCalledWith(
      '/v1/invoices/drafts',
      expect.objectContaining({
        draft_id: local.id,
        payment_metadata: { draft: expect.objectContaining({ reference_name: 'Mostrador 2' }) }
      })
    );
    expect(draftService.getDraftById(local.id)).toBeNull();
  });
});

describe('reintentos de borradores', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetAllMocks();
  });

  it('comparte una petición por intención en 20 envíos dobles y conserva ventas idénticas', async () => {
    for (let i = 0; i < 20; i++) {
      const id = crypto.randomUUID();
      const input = { ...draftInput, id, invoice_expiration: '2026-12-31' };
      vi.mocked(axiosInstance.post).mockResolvedValueOnce(
        response({ data: { ...sharedDraft, id } }, 201)
      );
      const [first, second] = await Promise.all([
        saveSharedDraft(input, true),
        saveSharedDraft(input, true)
      ]);
      expect(first.id).toBe(id);
      expect(second.id).toBe(id);
    }
    expect(axiosInstance.post).toHaveBeenCalledTimes(20);
  });

  it('no pierde pendientes si cambia el ID devuelto ni publica dos veces al reconectar', async () => {
    const id = crypto.randomUUID();
    await saveSharedDraft({ ...draftInput, id }, false);
    vi.mocked(axiosInstance.post).mockResolvedValue(response({ data: sharedDraft }, 201));
    vi.mocked(axiosInstance.get).mockResolvedValue(response({ data: [], meta: { last_page: 1 } }));
    for (let i = 0; i < 10; i++) {
      const [list] = await Promise.all([getDrafts('store-1', true), getDrafts('store-1', true)]);
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe(id);
    }
    expect(axiosInstance.post).toHaveBeenCalledTimes(10);
    expect(draftService.getDraftById(id)).not.toBeNull();
  });

  it('mantiene la edición local si el servidor ya tenía otra versión y detiene reintentos', async () => {
    const id = crypto.randomUUID();
    await saveSharedDraft({ ...draftInput, id, reference_name: 'Edición reciente' }, false);
    vi.mocked(axiosInstance.post).mockResolvedValue(response({ data: { ...sharedDraft, id } }));
    vi.mocked(axiosInstance.get).mockResolvedValue(
      response({ data: [{ ...sharedDraft, id }], meta: { last_page: 1 } })
    );
    await getDrafts('store-1', true);
    const rows = await getDrafts('store-1', true);
    expect(rows).toHaveLength(1);
    expect(rows[0].reference_name).toBe('Edición reciente');
    expect(rows[0].sync_error).toBeTruthy();
    expect(axiosInstance.post).toHaveBeenCalledTimes(1);
  });

  it('asigna el mismo UUID a dos recuperaciones de una copia antigua', async () => {
    const old = { ...draftInput, id: 'draft-123' };
    const first = await saveSharedDraft(old, false);
    const second = await saveSharedDraft(old, false);
    expect(first.id).toBe(second.id);
    expect(first.id).not.toBe(old.id);
    expect(draftService.getDrafts('store-1')).toHaveLength(1);
  });

  it('deduplica IDs entre páginas sin eliminar borradores de contenido idéntico', async () => {
    const rows = Array.from({ length: 51 }, () => ({ ...sharedDraft, id: crypto.randomUUID() }));
    vi.mocked(axiosInstance.get)
      .mockResolvedValueOnce(response({ data: rows.slice(0, 50), meta: { last_page: 2 } }))
      .mockResolvedValueOnce(response({ data: rows.slice(49), meta: { last_page: 2 } }));
    expect(await getDrafts('store-1', true)).toHaveLength(51);
  });
});
