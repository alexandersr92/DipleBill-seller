import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { createBilling, getAllInvoices, replaceInvoice } from '../services/billingThunks';
import {
  IGetSingleInvoiceResponse,
  IInvoice,
  IInvoiceProduct,
  ISingleInvoice,
  IReplaceInvoiceResponse
} from '@diplebill/core';
import { initialState } from './initialState';

const generateUid = () => `${Date.now()}-${Math.floor(Math.random() * 1000000)}`;

export const billingSlice = createSlice({
  name: 'billing',
  initialState,
  reducers: {
    rememberInvoiceList: (state, action: PayloadAction<typeof initialState.listContext>) => {
      state.listContext = action.payload;
    },
    addProductsToBilling: (state, action: PayloadAction<IInvoiceProduct>) => {
      if (
        (action.payload as IInvoiceProduct & { product_usage?: string }).product_usage === 'supply'
      ) {
        state.error = 'Este producto es un insumo y no se puede vender.';
        return;
      }
      state.isLoading = true;
      state.error = null;
      state.status = 'pending';

      if (action.payload.item_type === 'free') {
        const rawPrice = action.payload.price ?? 0;
        const rawQuantity = action.payload.quantity ?? 1;
        const rawDiscount = action.payload.discount ?? 0;
        const rawTax = action.payload.tax ?? 0;
        const rawCost = action.payload.cost ?? 0;
        const cleanPrice = isNaN(parseFloat(rawPrice.toString())) ? 0 : parseFloat(rawPrice.toString());
        const cleanQty = isNaN(parseFloat(rawQuantity.toString())) ? 1 : parseFloat(rawQuantity.toString());
        const cleanDiscount = isNaN(parseFloat(rawDiscount.toString())) ? 0 : parseFloat(rawDiscount.toString());
        const cleanTax = isNaN(parseFloat(rawTax.toString())) ? 0 : parseFloat(rawTax.toString());
        const cleanCost = isNaN(parseFloat(rawCost.toString())) ? 0 : parseFloat(rawCost.toString());
        const total = +(cleanPrice * cleanQty).toFixed(2);
        const grandTotal = +(total - cleanDiscount + cleanTax).toFixed(2);

        state.productsSelected.push({
          ...action.payload,
          id: action.payload.id || generateUid(),
          name: action.payload.description || action.payload.name || 'Concepto libre',
          description: action.payload.description || action.payload.name || 'Concepto libre',
          item_type: 'free',
          product_id: null,
          inventory_id: null,
          price: cleanPrice,
          cost: cleanCost,
          quantity: cleanQty,
          total,
          tax: cleanTax,
          discount: cleanDiscount,
          grand_total: grandTotal,
          temp_id: action.payload.temp_id || generateUid()
        });

        state.isLoading = false;
        state.status = 'fulfilled';
        return;
      }

      const existProduct = state.productsSelected.find(
        (product) => product.id === action.payload.id
      );

      if (existProduct) {
        existProduct.quantity += 1;
        existProduct.total = +(existProduct.quantity * (existProduct.price || 0)).toFixed(2);
        existProduct.grand_total = +(existProduct.total - Number(existProduct.discount || 0) + Number(existProduct.tax || 0)).toFixed(2);
      } else {
        const rawPrice = action.payload.price ?? 0;
        const rawTotal = action.payload.total ?? 0;
        const rawDiscount = action.payload.discount ?? 0;

        const cleanPrice = isNaN(parseFloat(rawPrice.toString()))
          ? 0
          : parseFloat(rawPrice.toString());
        const cleanTotal = isNaN(parseFloat(rawTotal.toString()))
          ? 0
          : parseFloat(rawTotal.toString());
        const cleanDiscount = isNaN(parseFloat(rawDiscount.toString()))
          ? 0
          : parseFloat(rawDiscount.toString());

        state.productsSelected.push({
          ...action.payload,
          price: cleanPrice,
          quantity: action.payload.quantity ? 1 : 0,
          total: cleanTotal,
          grand_total: cleanTotal,
          discount: cleanDiscount,
          temp_id: generateUid()
        });
      }

      state.isLoading = false;
      state.status = 'fulfilled';
    },

    deleteSelectedProduct: (state, action: PayloadAction<string>) => {
      state.isLoading = true;
      state.error = null;
      state.status = 'pending';

      const existProduct = state.productsSelected.find(
        (product) => product.temp_id === action.payload
      );

      if (existProduct) {
        const index = state.productsSelected.indexOf(existProduct);
        state.productsSelected.splice(index, 1);
      }

      state.isLoading = false;
      state.status = 'fulfilled';
    },

    deleteSelectedProducts(state, action: PayloadAction<string[]>) {
      const productIdsToDelete = action.payload;
      state.productsSelected = state.productsSelected.filter(
        (product) => !productIdsToDelete.includes(product.temp_id ?? '')
      );
    },

    resetProductsInvoice: (state) => {
      state.productsSelected = [];
    },

    loadProductsToBilling: (state, action: PayloadAction<IInvoiceProduct[]>) => {
      state.productsSelected = action.payload.map((p) => ({
        ...p,
        temp_id: generateUid()
      }));
    },

    updateProductField: (
      state,
      action: PayloadAction<{ id: string; field: keyof IInvoiceProduct; value: number }>
    ) => {
      const { id, field, value } = action.payload;

      state.productsSelected = state.productsSelected.map((product) => {
        if (product.temp_id !== id) return product;

        const updatedProduct = { ...product, [field]: field === 'price' ? Math.max(0,value) : value };

        const currentQuantity = updatedProduct.quantity || 0;
        const currentPrice = updatedProduct.price || 0;
        const currentDiscount = updatedProduct.discount || 0;

        if ((field === 'price' || field === 'total') && product.item_type !== 'free') {
          // A change to either editable amount sets an explicit per-line retail override.
          // Keep any saved promotion_discount so submission can strip it, not apply twice.
          updatedProduct.price_source = 'manual';
          const prior = product.pricing_snapshot as (NonNullable<IInvoiceProduct['pricing_snapshot']> & { price_before_manual?: number }) | null | undefined;
          updatedProduct.pricing_snapshot = {
            ...prior,
            ...(prior?.price_source === 'manual' ? {} : { price_before_manual: Number(product.price || 0) }),
            price_source: 'manual'
          };
          updatedProduct.price_tier = 'retail';
        }
        if (field === 'total') {
          const total = +Math.max(0, value).toFixed(2);
          if (currentQuantity > 0) {
            updatedProduct.price = +(total / currentQuantity).toFixed(2);
          }
          updatedProduct.total = +(Number(updatedProduct.price || 0) * currentQuantity).toFixed(2);
          updatedProduct.grand_total = +(updatedProduct.total - currentDiscount + Number(updatedProduct.tax || 0)).toFixed(2);
        } else if (field === 'quantity' || field === 'price') {
          const total = +(currentQuantity * currentPrice).toFixed(2);
          updatedProduct.total = total;
          updatedProduct.grand_total = +(total - currentDiscount + Number(updatedProduct.tax || 0)).toFixed(2);
        } else if (field === 'discount') {
          const total = updatedProduct.total || 0;
          updatedProduct.grand_total = +(total - currentDiscount + Number(updatedProduct.tax || 0)).toFixed(2);
        }

        return updatedProduct;
      });
    },

    resetManualPrice: (state, action: PayloadAction<string>) => {
      const product = state.productsSelected.find((p) => p.temp_id === action.payload);
      if (product) {
        product.price_source = undefined;
        const snapshot = product.pricing_snapshot as (NonNullable<IInvoiceProduct['pricing_snapshot']> & { price_before_manual?: number }) | null | undefined;
        if (snapshot) {
          snapshot.price_source = undefined;
          if (snapshot.price_before_manual !== undefined) {
            product.price = snapshot.price_before_manual;
            product.total = +(product.price * product.quantity).toFixed(2);
            product.grand_total = +(product.total - Number(product.discount || 0) + Number(product.tax || 0)).toFixed(2);
            delete snapshot.price_before_manual;
          }
        }
      }
    },

    updateFreeInvoiceItem: (
      state,
      action: PayloadAction<{
        temp_id: string;
        description: string;
        quantity: number;
        cost: number;
        price: number;
        discount?: number;
        tax?: number;
      }>
    ) => {
      const { temp_id, description, quantity, cost, price, discount = 0, tax = 0 } = action.payload;
      const index = state.productsSelected.findIndex((p) => p.temp_id === temp_id);
      if (index !== -1) {
        const total = +(price * quantity).toFixed(2);
        const grandTotal = +(total - discount + tax).toFixed(2);
        state.productsSelected[index] = {
          ...state.productsSelected[index],
          name: description,
          description,
          quantity,
          cost,
          price,
          discount,
          tax,
          total,
          grand_total: grandTotal
        };
      }
    },

    updateInvoice: (state, action: PayloadAction<Partial<IInvoice>>) => {
      Object.assign(state.invoice, action.payload);
    },

    clearInvoice: (state) => {
      state.invoice = initialState.invoice;
    },

    cancelInvoiceById: (state, action: PayloadAction<string>) => {
      state.isLoading = true;
      state.error = null;
      state.status = 'pending';

      state.listRevision++;
      const invoiceId = action.payload;
      const invoice = state.invoices.find((invoice) => invoice.id === invoiceId);

      if (invoice) {
        invoice.invoice_status = 'canceled';
      }

      state.isLoading = false;
      state.status = 'fulfilled';
    },

    duplicateProduct: (state, action: PayloadAction<string>) => {
      state.isLoading = true;
      state.error = null;
      state.status = 'pending';

      const productId = action.payload;
      const productToDuplicate = state.productsSelected.find(
        (product) => product.temp_id === productId
      );

      if (productToDuplicate?.quantity && productToDuplicate?.quantity <= 1) {
        state.isLoading = false;
        state.status = 'fulfilled';
        return;
      }

      if (productToDuplicate) {
        const duplicatedProduct: IInvoiceProduct = {
          ...productToDuplicate,
          temp_id: generateUid(),
          quantity: 1,
          total: productToDuplicate.price || 0,
          grand_total: productToDuplicate.price || 0,
          discount: 0
        };
        state.productsSelected.push(duplicatedProduct);
      }

      state.isLoading = false;
      state.status = 'fulfilled';
    },

    startEditingInvoice: (state, action: PayloadAction<ISingleInvoice>) => {
      const invoice = action.payload;
      state.isEditing = true;
      state.editingInvoiceId = invoice.id || null;
      state.editingInvoiceNumber = invoice.invoice_number;

      // Ordenar por sort_order para mantener el orden original
      const details = invoice.invoice_details.filter((detail) => (detail.item_type as string) !== 'gift').sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
      );

      // Cargar productos seleccionados
      state.productsSelected = details.map((detail) => {
        const price = parseFloat(detail.price?.toString() || '0');
        const quantity = parseFloat(detail.quantity?.toString() || '0');
        const total = parseFloat(detail.total?.toString() || '0');
        const discount = parseFloat(detail.discount?.toString() || '0');
        const grand_total = parseFloat(
          detail.grand_total?.toString() || detail.total?.toString() || '0'
        );

        const isFree = detail.item_type === 'free' || (!detail.product_id && !detail.sku);
        return {
          price_tier: (detail as { price_tier?: string }).price_tier,
          promotion_id: (detail as { promotion_id?: string }).promotion_id,
          pricing_snapshot: (detail as { pricing_snapshot?: unknown }).pricing_snapshot,
          id: detail.product_id || detail.id,
          product_id: isFree ? null : detail.product_id,
          item_type: isFree ? 'free' : 'product',
          description: isFree ? (detail.description || detail.product_name) : null,
          sku: detail.sku,
          barcode: detail.barcode || '',
          name: detail.product_name || detail.description || 'Producto',
          image: '',
          cost: parseFloat(detail.cost?.toString() || '0'),
          price: price,
          quantity: quantity,
          min_stock: 0,
          unit_of_measure: '',
          categories: [],
          tags: [],
          inventory: [],
          discount: discount,
          total: total,
          grand_total: grand_total,
          temp_id: detail.id || generateUid(),
          inventory_id: detail.inventory_id
        } as unknown as IInvoiceProduct;
      });

      // Cargar campos del formulario de la factura
      state.invoice = {
        client_id: invoice.client_id,
        store_id: '',
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        invoice_note: invoice.invoice_note || '',
        client_name: invoice.client_name,
        total: invoice.total_items,
        discount: invoice.discount,
        tax: invoice.tax,
        grand_total: invoice.grand_total,
        payment_method: invoice.method || 'CASH',
        payment_date: invoice.invoice_date,
        products: [],
        isCredit: invoice.invoice_type === 'credit',
        init_payment: 0,
        seller_id: invoice.seller_id || ''
      };
    },

    cancelEditingInvoice: (state) => {
      state.isEditing = false;
      state.editingInvoiceId = null;
      state.editingInvoiceNumber = null;
      state.productsSelected = [];
      state.invoice = initialState.invoice;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(createBilling.pending, (state) => {
        state.isLoading = true;
        state.error = null;
        state.status = 'pending';
      })
      .addCase(
        createBilling.fulfilled,
        (state, action: PayloadAction<IGetSingleInvoiceResponse>) => {
          state.status = 'fulfilled';
          state.isLoading = false;

          const newInvoice = {
            ...action.payload.data
          };

          state.invoices.push(newInvoice);
        }
      )
      .addCase(createBilling.rejected, (state) => {
        state.isLoading = false;
        state.error = 'failed';
        state.status = 'rejected';
      })

      .addCase(getAllInvoices.pending, (state, action) => {
        state.listRequest = action.meta.requestId;
        state.listFailed = false;
        state.invoiceListSummary = null;
        state.invoices = [];
        state.isLoading = true;
        state.error = null;
        state.status = 'pending';
      })
      .addCase(getAllInvoices.fulfilled, (state, action) => {
        if (state.listRequest !== action.meta.requestId) return;
        state.listResult = action.meta.requestId;
        state.listRequest = undefined;
        state.isLoading = false;
        state.status = 'fulfilled';
        state.invoices = action.payload.data;
        state.invoiceListSummary = action.payload.summary ?? null;

        state.pagination = {
          currentPage: action.payload.meta.current_page,
          totalPages: action.payload.meta.last_page,
          totalItems: action.payload.meta.total,
          itemsPerPage: action.payload.meta.per_page
        };
      })
      .addCase(getAllInvoices.rejected, (state, action) => {
        if (state.listRequest !== action.meta.requestId) return;
        state.listRequest = undefined;
        state.listResult = action.meta.requestId;
        state.listFailed = true;
        state.isLoading = false;
        state.error = 'failed';
        state.status = 'rejected';
      })

      .addCase(replaceInvoice.pending, (state) => {
        state.isLoading = true;
        state.error = null;
        state.status = 'pending';
      })
      .addCase(
        replaceInvoice.fulfilled,
        (state, action: PayloadAction<IReplaceInvoiceResponse>) => {
          state.status = 'fulfilled';
          state.isLoading = false;

          const oldInvoice = state.invoices.find((inv) => inv.id === state.editingInvoiceId);
          if (oldInvoice) {
            oldInvoice.invoice_status = 'canceled';
          }

          const newInvoice = {
            ...action.payload.invoice
          };
          state.invoices.push(newInvoice);

          state.isEditing = false;
          state.editingInvoiceId = null;
          state.editingInvoiceNumber = null;
        }
      )
      .addCase(replaceInvoice.rejected, (state) => {
        state.isLoading = false;
        state.error = 'failed';
        state.status = 'rejected';
      });
  }
});

export const {
  rememberInvoiceList,
  addProductsToBilling,
  deleteSelectedProduct,
  deleteSelectedProducts,
  resetProductsInvoice,
  loadProductsToBilling,
  updateProductField,
  resetManualPrice,
  updateFreeInvoiceItem,
  updateInvoice,
  clearInvoice,
  cancelInvoiceById,
  duplicateProduct,
  startEditingInvoice,
  cancelEditingInvoice
} = billingSlice.actions;

export default billingSlice.reducer;
