import axios from 'axios';
import { format } from 'date-fns';
import type { IInvoiceProduct } from '@diplebill/core';
import { db } from '@/modules/offline/db';
import axiosInstance from '@/helpers/axiosInstance';
import type { IInvoiceDraft } from '../types/draft';

type DraftInput = Omit<IInvoiceDraft, 'id' | 'created_at' | 'updated_at'> &
  Partial<Pick<IInvoiceDraft, 'id' | 'created_at' | 'updated_at'>>;

type Numeric = string | number;

interface ServerDraftDetail {
  id: string;
  item_type: 'product' | 'free' | 'gift';
  price_tier?: 'retail' | 'wholesale' | 'gift';
  promotion_id?: string | null;
  pricing_snapshot?: { promotion_discount?: Numeric } | null;
  description: string | null;
  product_id: string | null;
  product_name: string | null;
  inventory_id: string | null;
  sku: string | null;
  barcode: string | null;
  quantity: Numeric;
  price: Numeric;
  cost: Numeric;
  discount: Numeric;
  tax: Numeric;
  total: Numeric;
  grand_total: Numeric;
}

interface ServerDraft {
  id: string;
  store_id: string;
  seller_id: string | null;
  seller: string | null;
  client_id: string | null;
  client_name: string;
  invoice_note: string | null;
  invoice_number: string;
  reference_name: string | null;
  is_credit: boolean;
  sell_type: string | null;
  method: string | null;
  invoice_expiration: string | null;
  draft_version: string | null;
  discount: Numeric;
  tax: Numeric;
  grand_total: Numeric;
  total_items: Numeric;
  created_at: string;
  updated_at: string;
  invoice_details: ServerDraftDetail[];
}

const draftsEndpoint = '/v1/invoices/drafts';
const draftUrl = (id: string) => `${draftsEndpoint}/${encodeURIComponent(id)}`;
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

const toDraft = (data: ServerDraft): IInvoiceDraft => {
  const isCredit = data.is_credit || data.method === 'CREDIT';
  const products: IInvoiceProduct[] = data.invoice_details.map((detail) => ({
    id: detail.id,
    item_type: detail.item_type as IInvoiceProduct['item_type'],
    price_tier: detail.price_tier,
    promotion_id: detail.promotion_id,
    pricing_snapshot: detail.pricing_snapshot
      ? {
          ...detail.pricing_snapshot,
          promotion_discount:
            detail.pricing_snapshot.promotion_discount == null
              ? undefined
              : Number(detail.pricing_snapshot.promotion_discount)
        }
      : null,
    description: detail.description,
    product_id: detail.product_id,
    inventory_id: detail.inventory_id,
    sku: detail.sku ?? undefined,
    barcode: detail.barcode ?? undefined,
    name: detail.product_name ?? detail.description ?? 'Producto',
    quantity: Number(detail.quantity),
    price: Number(detail.price),
    cost: Number(detail.cost),
    discount: Number(detail.discount),
    tax: Number(detail.tax),
    total: Number(detail.total),
    grand_total: Number(detail.grand_total)
  }));

  return {
    id: data.id,
    store_id: data.store_id,
    seller_id: data.seller_id ?? undefined,
    seller_name: data.seller ?? undefined,
    client_id: data.client_id,
    client_name: data.client_name,
    invoice_note: data.invoice_note ?? undefined,
    invoice_number: data.invoice_number,
    reference_name: data.reference_name ?? undefined,
    isCredit,
    sell_type: data.sell_type ?? (isCredit ? 'credito' : 'contado'),
    payment_method: data.method && data.method !== 'DRAFT' ? data.method : undefined,
    invoice_expiration: data.invoice_expiration ?? undefined,
    products,
    total: products.reduce((sum, product) => sum + product.total, 0),
    discount: Number(data.discount),
    tax: Number(data.tax),
    grand_total: Number(data.grand_total),
    total_items: Number(data.total_items),
    created_at: data.created_at,
    updated_at: data.updated_at,
    is_shared: true,
    draft_version: data.draft_version
  };
};

// Conserva la versión original para un carrito local que se publique mientras está abierto.
const publishedVersions = new Map<string, string | null>();

export const getSharedDraftLink = (
  draft: Pick<IInvoiceDraft, 'id' | 'is_shared' | 'draft_version'>
) => {
  if (draft.is_shared) {
    return { draft_id: draft.id, draft_version: draft.draft_version ?? null };
  }

  if (publishedVersions.has(draft.id)) {
    return { draft_id: draft.id, draft_version: publishedVersions.get(draft.id) ?? null };
  }

  return undefined;
};

const persistDraft = async (
  draft: DraftInput & { id: string }
): Promise<{ saved: IInvoiceDraft; alreadyPublished: boolean }> => {
  const link = getSharedDraftLink(draft);
  const expiration = draft.invoice_expiration;
  const payload = {
    source: 'POS',
    store_id: draft.store_id,
    client_id: draft.client_id === '--' ? null : draft.client_id,
    client_name: draft.client_name,
    invoice_note: draft.invoice_note,
    invoice_date: format(new Date(), 'yyyy-MM-dd'),
    payment_method: draft.payment_method || 'CASH',
    payment_metadata: {
      draft: {
        reference_name: draft.reference_name,
        is_credit: draft.isCredit,
        sell_type: draft.sell_type,
        invoice_expiration:
          expiration && !dateOnly.test(expiration)
            ? format(new Date(expiration), 'yyyy-MM-dd')
            : expiration || null
      }
    },
    ...(link
      ? { draft_version: link.draft_version }
      : { draft_id: draft.id, seller_id: draft.seller_id }),
    discount: draft.discount,
    tax: draft.tax,
    grand_total: draft.grand_total,
    products: draft.products.map((product) => ({
      ...product,
      product_id: product.item_type === 'free' ? null : product.product_id,
      inventory_id: product.inventory_id || null
    }))
  };

  const response = link
    ? await axiosInstance.put<{ data: ServerDraft }>(draftUrl(draft.id), payload)
    : await axiosInstance.post<{ data: ServerDraft }>(draftsEndpoint, payload);

  const received = response.data.data;
  if (received.id !== draft.id || received.store_id !== draft.store_id) {
    throw new Error('La respuesta no corresponde al borrador enviado. Se conserva la copia local.');
  }
  return { saved: toDraft(response.data.data), alreadyPublished: !link && response.status === 200 };
};

const pendingPublications = new Map<string, Promise<void>>();
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Los navegadores sin Web Locks siguen usando el mismo draft_id en el servidor.
const withDraftLock = <T>(id: string, work: () => Promise<T>): Promise<T> =>
  globalThis.navigator?.locks ? navigator.locks.request('diplebill:draft:' + id, work) : work();

// Identidad estable incluso si dos pestañas recuperan un ID antiguo a la vez.
const normalizeId = async (store: string, id: string) => {
  if (uuidPattern.test(id)) return id;
  const bytes = new TextEncoder().encode(JSON.stringify(['diplebill-draft', store, id]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest.slice(0, 16), (n) => n.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '8' + hex.slice(13, 16),
    'a' + hex.slice(17, 20),
    hex.slice(20)
  ].join('-');
};

const sameContents = (draft: DraftInput, saved: IInvoiceDraft) => {
  const fields = (item: DraftInput) => [
    item.client_id === '--' ? null : item.client_id,
    item.client_name,
    item.reference_name || '',
    item.invoice_note || '',
    Boolean(item.isCredit),
    item.invoice_expiration?.slice(0, 10) || '',
    Number(item.grand_total),
    Number(item.discount),
    Number(item.tax),
    item.products.map((p) => [
      p.product_id || null,
      p.inventory_id || null,
      p.item_type === 'free' ? p.description || p.name : '',
      Number(p.quantity),
      Number(p.price),
      Number(p.cost || 0),
      Number(p.discount || 0),
      Number(p.tax || 0)
    ])
  ];
  return JSON.stringify(fields(draft)) === JSON.stringify(fields(saved));
};

const inFlight = new Map<string, Promise<IInvoiceDraft>>();
export const saveSharedDraft = async (
  draft: DraftInput,
  isOnline: boolean
): Promise<IInvoiceDraft> => {
  const original = draft.id || crypto.randomUUID();
  const id = await normalizeId(draft.store_id, original);
  const pending = { ...draft, id, sync_error: undefined };
  const current = inFlight.get(id);
  if (current) {
    const saved = await current;
    if (!sameContents(pending, saved))
      throw new Error('Hay cambios nuevos. Revisa el borrador antes de guardar.');
    return saved;
  }
  const saving = withDraftLock(id, async () => {
    const link = getSharedDraftLink(pending);
    if (isOnline) {
      try {
        const { saved, alreadyPublished } = await persistDraft(pending);
        if (alreadyPublished && !sameContents(pending, saved)) {
          throw new Error(
            'El borrador ya se sincronizó con otros datos. Revisa los cambios antes de continuar.'
          );
        }
        draftService.deleteDraft(id);
        if (original !== id) draftService.deleteDraft(original);
        return saved;
      } catch (error) {
        if (link || !axios.isAxiosError(error) || error.response) throw error;
      }
    }
    if (link) throw new Error('Conéctate a internet para actualizar este borrador compartido.');
    return draftService.saveDraft({ ...pending, is_shared: false }, original);
  });
  inFlight.set(id, saving);
  try {
    return await saving;
  } finally {
    inFlight.delete(id);
  }
};

export const shareDraftForCheckout = async (draft: IInvoiceDraft) => {
  const id = await normalizeId(draft.store_id, draft.id);
  return withDraftLock(id, async () => {
    const link = getSharedDraftLink({ ...draft, id });
    if (link) return link;
    const { saved, alreadyPublished } = await persistDraft({ ...draft, id });
    if (alreadyPublished && !sameContents(draft, saved)) {
      throw new Error('El borrador cambió en otra caja. Revisa los cambios antes de facturar.');
    }
    publishedVersions.set(id, saved.draft_version ?? null);
    draftService.deleteDraft(id);
    if (id !== draft.id) draftService.deleteDraft(draft.id);
    return getSharedDraftLink(saved);
  });
};

export const getDraftErrorMessage = (error: unknown, fallback: string): string => {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
};

export const publishPendingDrafts = (storeId: string): Promise<void> => {
  const publishing = pendingPublications.get(storeId);
  if (publishing) return publishing;

  const pending = Promise.resolve()
    .then(async () => {
      for (const draft of draftService.getDrafts(storeId)) {
        if (draft.is_shared || draft.sync_error) continue;
        const id = await normalizeId(storeId, draft.id);
        await withDraftLock(id, async () => {
          const current = draftService.getDraftById(draft.id);
          if (!current || current.store_id !== storeId || current.sync_error) return;
          const pendingDraft =
            current.id === id ? current : draftService.saveDraft({ ...current, id }, current.id);
          try {
            const { saved, alreadyPublished } = await persistDraft(pendingDraft);
            const latest = draftService.getDraftById(id);
            if (!latest) return;
            if (
              JSON.stringify(latest) !== JSON.stringify(pendingDraft) ||
              (alreadyPublished && !sameContents(pendingDraft, saved))
            ) {
              draftService.saveDraft({
                ...latest,
                sync_error: 'Hay cambios sin sincronizar. Revisa la copia local.'
              });
              return;
            }
            publishedVersions.set(id, saved.draft_version ?? null);
            draftService.deleteDraft(id, false);
          } catch (error) {
            const latest = draftService.getDraftById(id);
            if (
              latest &&
              axios.isAxiosError(error) &&
              [403, 409, 422].includes(error.response?.status ?? 0)
            ) {
              draftService.saveDraft({
                ...latest,
                sync_error: getDraftErrorMessage(
                  error,
                  'Revisa el borrador antes de volver a guardar.'
                )
              });
            }
          }
        });
      }
    })
    .finally(() => pendingPublications.delete(storeId));

  pendingPublications.set(storeId, pending);
  return pending;
};

export const getDrafts = async (storeId: string, isOnline: boolean): Promise<IInvoiceDraft[]> => {
  if (!isOnline) return draftService.getDrafts(storeId);

  // Consultar solo la tienda autorizada que usa esta caja y recorrer todas las páginas.
  await publishPendingDrafts(storeId);
  const serverDrafts = new Map<string, IInvoiceDraft>();
  let page = 1;
  let lastPage = 1;
  do {
    const response = await axiosInstance.get<{ data: ServerDraft[]; meta: { last_page: number } }>(
      draftsEndpoint,
      { params: { store_id: storeId, page, per_page: 50, sort_by: 'updated_at', order: 'desc' } }
    );
    for (const data of response.data.data) {
      if (data.store_id === storeId) serverDrafts.set(data.id, toDraft(data));
    }
    lastPage = response.data.meta.last_page;
    page++;
  } while (page <= lastPage);

  for (const local of draftService.getDrafts(storeId)) {
    if (!serverDrafts.has(local.id) || local.sync_error) serverDrafts.set(local.id, local);
  }
  return [...serverDrafts.values()];
};

export const getDraftById = async (
  id: string,
  storeId: string,
  isOnline: boolean
): Promise<IInvoiceDraft | null> => {
  if (isOnline) await pendingPublications.get(storeId);
  const local = draftService.getDraftById(id);
  if (local?.store_id === storeId && !publishedVersions.has(id)) return local;

  if (!isOnline) return null;
  const response = await axiosInstance.get<{ data: ServerDraft }>(draftUrl(id));
  const draft = toDraft(response.data.data);
  if (draft.store_id !== storeId)
    throw new Error('Selecciona la tienda del borrador para abrirlo.');

  return draft;
};

export const deleteDraft = async (id: string, isOnline: boolean): Promise<void> => {
  return withDraftLock(id, async () => {
    if (!draftService.getDraftById(id) || publishedVersions.has(id)) {
      if (!isOnline)
        throw new Error('Conéctate a internet para eliminar este borrador compartido.');
      await axiosInstance.delete(draftUrl(id));
    }

    draftService.deleteDraft(id);
  });
};

export const DRAFTS_UPDATED_EVENT = 'diplebill-drafts-updated';

export const draftService = {
  getDrafts: (storeId?: string): IInvoiceDraft[] => {
    try {
      const raw = localStorage.getItem('diplebill-drafts');
      const drafts = raw ? (JSON.parse(raw) as IInvoiceDraft[]) : [];
      const filtered = storeId ? drafts.filter((draft) => draft.store_id === storeId) : drafts;
      const ordered = filtered.sort(
        (a, b) =>
          new Date(b.updated_at || b.created_at).getTime() -
          new Date(a.updated_at || a.created_at).getTime()
      );
      const seen = new Set<string>();
      return ordered.filter(({ id }) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    } catch {
      return [];
    }
  },
  saveDraft: (draft: DraftInput, previousId?: string): IInvoiceDraft => {
    const drafts = draftService.getDrafts();
    const now = new Date().toISOString();
    const id =
      draft.id ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `draft-${Date.now()}`);

    const next: IInvoiceDraft = {
      ...draft,
      id,
      created_at: draft.created_at || drafts.find((item) => item.id === id)?.created_at || now,
      updated_at: now
    };

    const filtered = drafts.filter((item) => item.id !== next.id && item.id !== previousId);
    const updated = [next, ...filtered];

    localStorage.setItem('diplebill-drafts', JSON.stringify(updated));

    try {
      if (previousId && previousId !== id) void db.drafts.delete(previousId).catch(() => undefined);
      db.drafts
        .put({
          id: next.id,
          draft_number: next.reference_name || `BORR-${next.id.slice(0, 8)}`,
          store_id: next.store_id,
          client_id: next.client_id,
          client_name: next.client_name,
          invoice_note: next.invoice_note || '',
          total_items: next.total_items,
          total: next.total,
          discount: next.discount,
          grand_total: next.grand_total,
          created_at: next.created_at,
          updated_at: next.updated_at,
          products: next.products
        })
        .catch(() => undefined);
    } catch {
      // Ignorar fallos de Dexie en entornos sin soporte
    }

    window.dispatchEvent(new Event(DRAFTS_UPDATED_EVENT));
    return next;
  },
  deleteDraft: (id: string, notify = true) => {
    try {
      const filtered = draftService.getDrafts().filter((draft) => draft.id !== id);
      localStorage.setItem('diplebill-drafts', JSON.stringify(filtered));
    } catch (e) {
      if (import.meta.env.DEV) console.error(e);
    }

    try {
      db.drafts.delete(id).catch(() => undefined);
    } catch {
      // Ignorar fallos de Dexie en entornos sin soporte
    }

    if (notify) window.dispatchEvent(new Event(DRAFTS_UPDATED_EVENT));
  },
  getDraftById: (id: string): IInvoiceDraft | null => {
    const draft = draftService.getDrafts().find((d) => d.id === id);
    return draft || null;
  }
};
