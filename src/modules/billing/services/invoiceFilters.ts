import type { IMetaRequestParams } from '@diplebill/core';

export type InvoiceFilters = {
  scope: 'current_shift' | 'today' | 'all';
  from: string;
  to: string;
  method: string;
  status: string;
  search: string;
  page: number;
  size: number;
  sort: string;
  desc: boolean;
};
export const defaults = (shift?: string): InvoiceFilters => ({
  scope: shift ? 'current_shift' : 'today',
  from: '',
  to: '',
  method: '',
  status: '',
  search: '',
  page: 1,
  size: 10,
  sort: 'created_at',
  desc: true
});

export const invoiceParams = (
  f: InvoiceFilters,
  storeId: string,
  today: string,
  proformas: boolean,
  session?: string
): IMetaRequestParams & { cash_session_id?: string; include_summary?: number } => {
  const shift = !proformas && f.scope === 'current_shift' && session;
  const history = f.scope === 'all';
  return {
    store_id: storeId,
    search: f.search.trim(),
    search_by: 'invoice_number',
    page: f.page,
    per_page: f.size,
    order: f.desc ? 'desc' : 'asc',
    sort_by: f.sort,
    ...(shift
      ? { cash_session_id: shift }
      : {
          date_from: history ? f.from || undefined : today,
          date_to: history ? f.to || undefined : today
        }),
    ...(proformas
      ? { invoice_status: 'proforma' }
      : {
          include_summary: 1,
          method: f.method || undefined,
          invoice_status: f.status || undefined
        })
  };
};
