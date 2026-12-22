import type { InvoiceFilters } from '../services/invoiceFilters';
import { IBillingProductsProductsState, IInvoiceListSummary } from '@diplebill/core';

export const initialState = {
  products: [],
  productsSelected: [],
  invoice: {
    client_id: null,
    store_id: '',
    invoice_number: '',
    invoice_date: '',
    invoice_note: '',
    client_name: 'EVENTUAL',
    total: 0,
    discount: 0,
    tax: 0,
    grand_total: 0,
    payment_method: '',
    payment_date: '',
    products: [],
    isCredit: false,
    init_payment: 0,
    seller_id: ''
  },
  invoices: [],
  lastNumberInvoice: 0,
  isLoading: false,
  error: null,
  status: 'idle',
  pagination: {
    currentPage: 1,
    totalPages: 1,
    totalItems: 0,
    itemsPerPage: 10
  },
  invoiceListSummary: null,
  listRevision: 0,
  isEditing: false,
  editingInvoiceId: null,
  editingInvoiceNumber: null
} as IBillingProductsProductsState & {
  invoiceListSummary: IInvoiceListSummary | null;
  listRevision: number;
  listRequest?: string;
  listResult?: string;
  listFailed?: boolean;
  listContext?: {
    key: string;
    view: 'invoices' | 'proformas' | 'drafts';
    invoices: InvoiceFilters;
    proformas: InvoiceFilters;
  };
};
