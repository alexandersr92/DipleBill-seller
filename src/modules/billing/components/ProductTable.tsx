import { hasManualPrice, invoiceAmounts, type VerifiedPricingLine } from '../helpers/invoiceAmounts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { RefObject, useEffect, useRef, useState } from 'react';
import { calculateTotalDiscount, currencyFormatter, formatQuantity } from '../helpers';
import { Copy, Trash, PlusCircle, Edit2 } from 'lucide-react';
import CustomInputNumber from './CustomInputNumber';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { IInvoiceProduct } from '@diplebill/core';
import { SELL_TYPES } from '../types';
import CustomSearchInputSuggetions from './CustomSearchInputSuggetions';
import axiosInstance from '@/helpers/axiosInstance';
import { metadataKeys, getMetadata, setMetadata } from '@/modules/offline/db';
import { FreeInvoiceItemModal } from './FreeInvoiceItemModal';
import {
  addProductsToBilling,
  deleteSelectedProduct,
  deleteSelectedProducts,
  duplicateProduct,
  updateFreeInvoiceItem,
  updateInvoice,
  updateProductField,
  resetManualPrice
} from '../slices/billingSlice';
import { Input } from '@/components/ui/input';

interface IOrderSummary {
  totalQuantity: number;
  total: number;
  totalDiscount: number;
  init_payment?: number;
}

interface IProductTableProps {
  sellType: string;
  advancedPricing?: boolean;
  verifiedTotal?: number | null;
  verifiedLines?: Record<string, VerifiedPricingLine>;
  productSearchRef?: RefObject<HTMLInputElement>;
  headerContent?: React.ReactNode;
  children?: React.ReactNode;
  onScanPendingChange?: (pending:number)=>void;
  scannerBlocked?:boolean;
  scanResetKey?:number;
}

const ProductTable = ({
  sellType,
  advancedPricing = false,
  verifiedTotal,
  verifiedLines = {},
  productSearchRef,
  headerContent,
  children,
  onScanPendingChange,scannerBlocked,scanResetKey
}: IProductTableProps) => {
  const productsSelected = useAppSelector((state) => state.billingSlice.productsSelected);
  const isOnline = useAppSelector((state) => state.offlineSlice.isOnline);
  const dispatch = useAppDispatch();
  const quantityInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const priceInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const totalInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const [selectProducts, setSelectProducts] = useState<string[]>([]);
  const [pendingFocusProductId, setPendingFocusProductId] = useState<string | null>(null);
  const [allowFreeInvoiceItems, setAllowFreeInvoiceItems] = useState(false);
  const [isFreeModalOpen, setIsFreeModalOpen] = useState(false);
  const [editingFreeItem, setEditingFreeItem] = useState<IInvoiceProduct | null>(null);
  const orgId = useAppSelector((state) => state.userSlice.orgId);

  useEffect(() => {
    // 1. Intentar obtener vía API online
    axiosInstance
      .get('/v1/settings?key=allow_free_invoice_items')
      .then((res) => {
        const list = res.data?.data || res.data || [];
        if (list.length > 0) {
          const val = list[0].value === 'true' || list[0].value === true;
          setAllowFreeInvoiceItems(val);
          if (orgId) {
            setMetadata(metadataKeys.allowFreeInvoiceItems(orgId), val);
          }
        }
      })
      .catch(async () => {
        // 2. Si está offline, leer desde metadatos cacheados en Dexie
        if (orgId) {
          const cached = await getMetadata<boolean>(metadataKeys.allowFreeInvoiceItems(orgId));
          setAllowFreeInvoiceItems(Boolean(cached));
        }
      });
  }, [orgId]);

  const handleSaveFreeItem = (item: {
    description: string;
    quantity: number;
    cost: number;
    price: number;
    discount: number;
    tax: number;
    temp_id?: string;
  }) => {
    if (item.temp_id) {
      dispatch(
        updateFreeInvoiceItem({
          temp_id: item.temp_id,
          description: item.description,
          quantity: item.quantity,
          cost: item.cost,
          price: item.price,
          discount: item.discount,
          tax: item.tax
        })
      );
    } else {
      dispatch(
        addProductsToBilling({
          id: `free-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          name: item.description,
          description: item.description,
          item_type: 'free',
          product_id: null,
          inventory_id: null,
          quantity: item.quantity,
          cost: item.cost,
          price: item.price,
          discount: item.discount,
          tax: item.tax,
          total: +(item.quantity * item.price).toFixed(2),
          grand_total: +(item.quantity * item.price - item.discount + item.tax).toFixed(2)
        } as unknown as IInvoiceProduct)
      );
    }
    setEditingFreeItem(null);
  };

  const [discountInput, setDiscountInput] = useState('0');
  const [discountError, setDiscountError] = useState<string | null>(null);

  const [orderSummary, setOrderSummary] = useState<IOrderSummary>({
    totalQuantity: 0,
    total: 0,
    totalDiscount: 0,
    init_payment: 0
  });

  const { grandTotal, balance } = invoiceAmounts(orderSummary);
  const displayTotal = verifiedTotal ?? grandTotal;
  const displayBalance =
    verifiedTotal === null || verifiedTotal === undefined
      ? balance
      : Math.max(0, Math.round((verifiedTotal - (orderSummary.init_payment ?? 0)) * 100) / 100);

  const handleCheckboxChange = (productId: string) => {
    setSelectProducts((prevSelected) =>
      prevSelected.includes(productId)
        ? prevSelected.filter((temp_id) => temp_id !== productId)
        : [...prevSelected, productId]
    );
  };

  const handleSelectAll = () => {
    setSelectProducts(
      selectProducts.length === productsSelected.length
        ? []
        : productsSelected.map((product) => product.temp_id ?? '')
    );
  };

  const handleDeleteSelectedProducts = () => {
    dispatch(deleteSelectedProducts(selectProducts));
    setOrderSummary((prev) => ({ ...prev, totalDiscount: 0 }));
    setSelectProducts([]);
  };

  const handleDeleteAddedProduct = (id: string) => {
    dispatch(deleteSelectedProduct(id));
  };

  useEffect(() => {
    if (!productsSelected.length) {
      setDiscountInput('0');
      setDiscountError(null);
      return setOrderSummary({
        totalQuantity: 0,
        total: 0,
        totalDiscount: 0,
        init_payment: 0
      });
    }

    const updatedProducts = productsSelected.map((product) => ({
      product_id: product.product_id,
      inventory_id: product.inventory_id ?? '',
      quantity: product.quantity,
      price: product.price,
      discount: product.discount || 0,
      tax: product.tax || 0,
      total: product.price * product.quantity,
      grand_total: product.price * product.quantity - (product.discount || 0) + (product.tax || 0)
    }));

    dispatch(updateInvoice({ products: updatedProducts }));

    updateOrderSummary();
  }, [productsSelected, dispatch]);

  useEffect(() => {
    dispatch(
      updateInvoice({
        grand_total: grandTotal,
        init_payment: orderSummary.init_payment,
        total: orderSummary.total,
        discount: orderSummary.totalDiscount
      })
    );
  }, [orderSummary, grandTotal, dispatch]);

  useEffect(() => {
    if (!discountError) {
      setDiscountInput(orderSummary.totalDiscount.toString());
    }
  }, [orderSummary.totalDiscount, discountError]);

  useEffect(() => {
    setOrderSummary((prevOrderSummary) => {
      return {
        ...prevOrderSummary,
        init_payment: sellType === SELL_TYPES.CREDITO ? prevOrderSummary.init_payment : 0
      };
    });
  }, [sellType]);

  const handleInputChange = (id: string, field: keyof IInvoiceProduct, value: number) => {
    dispatch(updateProductField({ id, field, value }));
  };

  const focusProductSearch = () => {
    productSearchRef?.current?.focus();
    productSearchRef?.current?.select();
  };

  const focusPriceInput = (tempId: string) => {
    const input = priceInputRefs.current[tempId];
    input?.focus();
    input?.select();
  };

  const focusTotalInput = (tempId: string) => {
    const input = totalInputRefs.current[tempId];
    input?.focus();
    input?.select();
  };

  const updateOrderSummary = () => {
    const summary = productsSelected.reduce(
      (acc, product) => ({
        totalQuantity: acc.totalQuantity + (product.quantity || 0),
        grandTotal: acc.grandTotal + Number(product.grand_total ?? product.total ?? 0)
      }),
      { totalQuantity: 0, grandTotal: 0 }
    );

    setOrderSummary((prevOrderSummary) => ({
      totalQuantity: summary.totalQuantity,
      total: summary.grandTotal,
      totalDiscount: prevOrderSummary.totalDiscount,
      init_payment: prevOrderSummary.init_payment
    }));
  };

  const handleDiscountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (productsSelected.length === 0) return;

    const rawValue = e.target.value.trim();
    setDiscountInput(rawValue);

    if (!rawValue) {
      setDiscountError(null);
      setOrderSummary((prevOrderSummary) => ({
        ...prevOrderSummary,
        totalDiscount: 0
      }));
      return;
    }

    const value = parseFloat(rawValue);
    if (isNaN(value)) return;

    if (value > orderSummary.total) {
      setDiscountError('El descuento no puede ser mayor que el subtotal');
      return;
    }

    setDiscountError(null);
    setOrderSummary((prevOrderSummary) => {
      const { discount } = calculateTotalDiscount(value.toString(), prevOrderSummary.total);

      return {
        ...prevOrderSummary,
        totalDiscount: discount
      };
    });
  };

  const handleInitPaymentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (productsSelected.length === 0) return;

    const value = e.target.value.trim();

    setOrderSummary((prev) => ({ ...prev, init_payment: value ? Number(value) : 0 }));
  };

  useEffect(() => {
    if (!pendingFocusProductId) return;
    if (isFreeModalOpen) {
      setPendingFocusProductId(null);
      return;
    }

    const targetProduct = [...productsSelected]
      .reverse()
      .find((product) => product.id === pendingFocusProductId);

    if (!targetProduct?.temp_id) return;

    const timer = window.setTimeout(() => {
      const input = quantityInputRefs.current[targetProduct.temp_id ?? ''];
      input?.focus();
      input?.select();
      setPendingFocusProductId(null);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [pendingFocusProductId, productsSelected, isFreeModalOpen]);

  return (
    <div className="grid grid-cols-1 auto-rows-max lg:auto-rows-fr lg:grid-cols-[minmax(0,1fr)_minmax(280px,22%)] gap-3 lg:gap-4 lg:items-stretch flex-grow min-h-0 overflow-y-auto lg:overflow-hidden lg:h-full">
      {/* Columna Izquierda: Entradas generales + Tabla de productos (80% ancho) */}
      <div className="min-w-0 flex flex-col gap-2.5 lg:h-full lg:overflow-y-auto lg:min-h-0">
        {/* Render general inputs */}
        {headerContent}

        {/* Card de la tabla de productos */}
        <div className="flex-grow overflow-hidden flex flex-col relative rounded-md shadow-xs p-3 border bg-card h-[50dvh] min-h-[300px] lg:h-auto lg:min-h-[200px] before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-sale-accent-strong before:rounded-t-md">
          {/* Search header (Filtro / Eliminar seleccionados) */}
          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 flex-shrink-0 mb-3">
            <div className="w-full sm:w-3/5 lg:w-1/2 xl:max-w-lg relative z-20 flex items-center gap-2">
              <div className="flex-1">
                <CustomSearchInputSuggetions
                  placeholder="Buscar por nombre, código de barras o SKU..."
                  tabIndex={7}
                  inputRef={productSearchRef}
                  onProductAdded={setPendingFocusProductId}
                  onScanPendingChange={onScanPendingChange}
                  scannerBlocked={scannerBlocked||isFreeModalOpen}
                  scanResetKey={scanResetKey}
                />
              </div>
              {allowFreeInvoiceItems && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditingFreeItem(null);
                    setIsFreeModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 border-dashed border-primary/60 text-primary hover:bg-primary/5 min-h-11 shrink-0 font-medium">
                  <PlusCircle className="w-4 h-4" />
                  <span className="hidden sm:inline">Concepto libre</span>
                </Button>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 flex-shrink-0">
              {selectProducts.length > 0 && (
                <span className="text-xs text-muted-foreground font-medium mr-1">
                  {selectProducts.length}{' '}
                  {selectProducts.length === 1 ? 'seleccionado' : 'seleccionados'}
                </span>
              )}
              <Button
                type="button"
                tabIndex={-1}
                disabled={selectProducts.length === 0}
                onClick={handleDeleteSelectedProducts}
                className="bg-secondary text-secondary-foreground hover:bg-destructive hover:text-destructive-foreground focus-visible:ring-1 focus-visible:ring-offset-0 focus-visible:ring-sale-accent transition-colors duration-200 font-semibold text-xs h-9 px-3 disabled:opacity-40"
                variant={'ghost'}>
                Eliminar seleccionados
              </Button>
            </div>
          </div>

          {/* Contenedor con Scroll de la tabla de productos */}
          <div className="mt-1 flex-grow overflow-auto border rounded-md min-h-0 bg-background/30 shadow-inner">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10 shadow-xs border-b">
                <TableRow className="hover:bg-inherit">
                  <TableHead className="w-[40px] py-1.5 px-2 text-center h-8">
                    <Checkbox
                      className="focus-visible:ring-1 focus-visible:ring-offset-0 focus-visible:ring-sale-accent"
                      onClick={handleSelectAll}
                      checked={
                        selectProducts.length === productsSelected.length &&
                        productsSelected.length !== 0
                          ? true
                          : selectProducts.length > 0
                            ? 'indeterminate'
                            : false
                      }
                    />
                  </TableHead>
                  <TableHead className="text-muted-foreground py-1.5 px-2 text-xs font-semibold uppercase tracking-wider w-[140px] hidden 2xl:table-cell h-8">
                    Código de barra
                  </TableHead>
                  <TableHead className="text-muted-foreground py-1.5 px-2 text-xs font-semibold uppercase tracking-wider w-[160px] hidden 2xl:table-cell h-8">
                    SKU
                  </TableHead>
                  <TableHead className="text-muted-foreground py-1.5 px-2 text-xs font-semibold uppercase tracking-wider min-w-[120px] xl:min-w-[180px] h-8">
                    Producto
                  </TableHead>
                  <TableHead className="w-[160px] text-muted-foreground text-center py-1.5 px-2 text-xs font-semibold uppercase tracking-wider h-8">
                    Cantidad
                  </TableHead>
                  <TableHead className="w-[120px] text-muted-foreground text-center py-1.5 px-2 text-xs font-semibold uppercase tracking-wider h-8">
                    {advancedPricing ? 'Precio base' : 'Precio'}
                  </TableHead>
                  <TableHead className="w-[120px] text-muted-foreground text-center py-1.5 px-2 text-xs font-semibold uppercase tracking-wider h-8">
                    {advancedPricing ? 'Subtotal base' : 'Subtotal'}
                  </TableHead>
                  <TableHead className="text-muted-foreground text-center py-1.5 px-2 text-xs font-semibold uppercase tracking-wider w-[90px] h-8">
                    Acciones
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {productsSelected.map((product) => {
                  const applied = verifiedLines[product.temp_id ?? ''];
                  const pricedDifferently =
                    applied && Number(applied.price) !== Number(product.price);
                  const wholesaleApplied = applied?.price_tier === 'wholesale';
                  const manual = hasManualPrice(product);
                  const appliedDiscount = Number(applied?.discount || 0);
                  return (
                    <TableRow className="hover:bg-muted/40 transition-colors" key={product.temp_id}>
                      <TableCell className="w-[40px] py-1 px-2 text-center">
                        <Checkbox
                          className="focus-visible:ring-1 focus-visible:ring-offset-0 focus-visible:ring-sale-accent"
                          checked={selectProducts.includes(product.temp_id ?? '')}
                          onClick={() => handleCheckboxChange(product.temp_id ?? '')}
                        />
                      </TableCell>
                      <TableCell className="hidden 2xl:table-cell font-mono text-muted-foreground py-1 px-2 text-xs">
                        {product.barcode || '--'}
                      </TableCell>
                      <TableCell className="hidden 2xl:table-cell font-mono text-muted-foreground py-1 px-2 text-xs">
                        {product.sku || '--'}
                      </TableCell>
                      <TableCell className="py-1 px-2 text-xs">
                        <div className="flex items-center gap-1.5">
                          <div className="font-semibold text-foreground leading-tight truncate max-w-[145px] xl:max-w-[220px]">
                            {product.name || product.description}
                          </div>
                          {product.item_type === 'free' && (
                            <span className="text-[10px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border border-amber-300 rounded px-1 py-0 shrink-0">
                              Concepto libre
                            </span>
                          )}
                        </div>
                        <div className="max-w-[180px] truncate text-xs text-muted-foreground 2xl:hidden">
                          {[product.sku, product.barcode].filter(Boolean).join(' · ')}
                        </div>
                        {product.inventory_name && (
                          <div className="text-[10px] text-muted-foreground font-medium truncate">
                            {product.inventory_name}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-center py-1 px-2 w-[160px]">
                        <div className="flex justify-center">
                          <CustomInputNumber
                            productId={product.temp_id ?? ''}
                            defaultValue={product.quantity}
                            inputRef={(node) => {
                              quantityInputRefs.current[product.temp_id ?? ''] = node;
                            }}
                            onQtyChange={(newQty) =>
                              handleInputChange(product.temp_id ?? '', 'quantity', newQty)
                            }
                            onEnter={() => focusPriceInput(product.temp_id ?? '')}
                          />
                        </div>
                      </TableCell>
                      <TableCell className="text-center py-1 px-2 w-[120px]">
                        <div className="flex justify-center">
                          <Input
                            tabIndex={-1}
                            type="number"
                            min={0}
                            step={0.01}
                            className="h-7.5 w-20 text-center focus-visible:ring-1 focus-visible:ring-offset-0 focus-visible:ring-sale-accent font-medium text-xs sm:text-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none bg-background/50 border border-input px-1 py-0.5"
                            value={manual || product.item_type === 'free' ? (product.price ?? '') : (applied?.price ?? product.price ?? '')}
                            aria-label={`Precio base de ${product.name || product.description}`}
                            ref={(node) => {
                              priceInputRefs.current[product.temp_id ?? ''] = node;
                            }}
                            onFocus={(e) => e.target.select()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (e.shiftKey) return;
                                e.preventDefault();
                                e.stopPropagation();
                                focusTotalInput(product.temp_id ?? '');
                              }
                            }}
                            onChange={(e) =>
                              handleInputChange(
                                product.temp_id ?? '',
                                'price',
                                parseFloat(e.target.value) || 0
                              )
                            }
                          />
                        </div>
                        {advancedPricing && manual && product.item_type !== 'free' && (
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            Precio manual {isOnline && <button type="button" className="underline text-sale-accent" onClick={() => dispatch(resetManualPrice(product.temp_id ?? ''))}>Restaurar</button>}
                          </div>
                        )}
                        {advancedPricing && !manual && (pricedDifferently || wholesaleApplied) && (
                          <div className="mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {wholesaleApplied
                              ? `Mayorista${applied.wholesale_tier_name ? ` · ${applied.wholesale_tier_name}` : ''}`
                              : 'Aplicado'}
                            : {currencyFormatter({ currency: 'NIO', value: Number(applied.price) })}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-center py-1 px-2 w-[120px]">
                        <div className="flex justify-center">
                          <Input
                            tabIndex={-1}
                            type="number"
                            min={0}
                            step={0.01}
                            className="h-7.5 w-20 text-center focus-visible:ring-1 focus-visible:ring-offset-0 focus-visible:ring-sale-accent font-medium text-xs sm:text-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none bg-background/50 border border-input px-1 py-0.5"
                            ref={(node) => {
                              totalInputRefs.current[product.temp_id ?? ''] = node;
                            }}
                            value={manual || product.item_type === 'free' ? product.total : (applied?.total ?? product.total)}
                            aria-label={`Subtotal base de ${product.name || product.description}`}
                            onFocus={(e) => e.target.select()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (e.shiftKey) return;
                                e.preventDefault();
                                e.stopPropagation();
                                focusProductSearch();
                              }
                            }}
                            onChange={(e) =>
                              handleInputChange(
                                product.temp_id ?? '',
                                'total',
                                parseFloat(e.target.value) || 0
                              )
                            }
                          />
                        </div>
                        {applied && (pricedDifferently || appliedDiscount > 0) && (
                          <div className="mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {appliedDiscount > 0 && (
                              <div>
                                −{currencyFormatter({ currency: 'NIO', value: appliedDiscount })}
                                {applied.promotion_id ? ' promo' : ' desc.'}
                              </div>
                            )}
                            <div>
                              A cobrar:{' '}
                              {currencyFormatter({
                                currency: 'NIO',
                                value: Number(applied.grand_total ?? applied.total ?? 0)
                              })}
                            </div>
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-center py-1 px-2 flex gap-1 justify-center items-center">
                        {product.item_type === 'free' && (
                          <Button
                            type="button"
                            tabIndex={-1}
                            onClick={() => {
                              setEditingFreeItem(product);
                              setIsFreeModalOpen(true);
                            }}
                            variant={'ghost'}
                            className="hover:bg-amber-500 hover:text-white text-amber-600 w-11 h-11 xl:w-8 xl:h-8 p-0 rounded-md transition-colors"
                            title="Editar concepto libre">
                            <Edit2 strokeWidth="1.5" className="w-4 h-4" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          tabIndex={-1}
                          onClick={() => handleDeleteAddedProduct(product.temp_id ?? '')}
                          variant={'ghost'}
                          className="hover:bg-destructive hover:text-destructive-foreground text-destructive w-11 h-11 xl:w-8 xl:h-8 p-0 rounded-md transition-colors"
                          title="Eliminar fila">
                          <Trash strokeWidth="1.5" className="w-4 h-4" />
                        </Button>
                        <Button
                          type="button"
                          tabIndex={-1}
                          onClick={() => dispatch(duplicateProduct(product.temp_id ?? ''))}
                          variant={'ghost'}
                          className="hover:bg-accent hover:text-foreground text-muted-foreground w-11 h-11 xl:w-8 xl:h-8 p-0 rounded-md transition-colors"
                          title="Duplicar">
                          <Copy strokeWidth="1.5" className="w-4 h-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Fila de productos seleccionados al final del scrollable area */}
          <div className="flex-shrink-0 mt-2">
            <span className="text-xs text-[#71717A] block font-medium">
              {selectProducts.length} de {productsSelected.length} (seleccionados).
            </span>
          </div>
        </div>
      </div>

      {/* Columna Derecha: Totales y Botones (Fijo/Sticky 20% ancho, 100% alto) */}
      <div className="min-w-0 bg-card border border-border p-3.5 sm:p-4 rounded-lg flex flex-col justify-between lg:h-full lg:overflow-y-auto before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-sale-accent-strong before:rounded-t-md relative shadow-xs">
        <div>
          <h3 className="text-xs font-black uppercase tracking-wider text-muted-foreground border-b pb-1.5 mb-2.5">
            Resumen de Venta
          </h3>

          <div className="[&_*]:border-none [&_tr]:hover:bg-inherit [&_td]:py-1 [&_td]:px-1.5">
            <Table>
              <TableBody>
                <TableRow>
                  <TableCell className="text-left font-bold text-xs">Productos Totales </TableCell>
                  <TableCell className="text-right font-black text-sm">
                    {formatQuantity(orderSummary.totalQuantity)}
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="text-left text-xs">Tipo de venta </TableCell>
                  <TableCell className="text-right">
                    <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wide bg-sale-accent-soft text-sale-accent-text border border-sale-accent-border">
                      {sellType === SELL_TYPES.CREDITO
                        ? 'Crédito'
                        : sellType === SELL_TYPES.PROFORMA
                          ? 'Proforma'
                          : 'Contado'}
                    </span>
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className="text-left text-xs">{advancedPricing ? 'Subtotal base' : 'Subtotal'} </TableCell>
                  <TableCell className="text-right font-bold text-sm">
                    {currencyFormatter({ currency: 'NIO', value: orderSummary.total })}
                  </TableCell>
                </TableRow>
                {sellType === SELL_TYPES.CREDITO && (
                  <TableRow>
                    <TableCell className="text-left text-xs">Abono Inicial </TableCell>
                    <TableCell className="text-right">
                      <Input
                        min={0}
                        step={0.01}
                        type="number"
                        data-enter-next="#product-search"
                        className="pr-0 focus:pr-3 h-7 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none border-none w-2/3 float-right shadow-none text-right focus-visible:ring-1 focus-visible:ring-offset-0 focus-visible:ring-theme_blue font-bold text-sm bg-transparent"
                        max={displayTotal}
                        value={orderSummary.init_payment ?? 0}
                        onChange={handleInitPaymentChange}
                      />
                    </TableCell>
                  </TableRow>
                )}
                <TableRow>
                  <TableCell className="text-left text-xs">
                    Descuento
                    <span className="ml-1 text-[10px] text-muted-foreground block">(C$ o %)</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <Input
                      min={0}
                      step={0.01}
                      type="number"
                      data-enter-next="#product-search"
                      className="pr-0 focus:pr-3 h-7 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none border-none w-2/3 float-right shadow-none text-right focus-visible:ring-1 focus-visible:ring-offset-0 focus-visible:ring-theme_blue font-bold text-sm bg-transparent"
                      value={discountInput}
                      onChange={handleDiscountChange}
                    />
                    {discountError && (
                      <p className="text-[10px] text-red-500 mt-1 block">{discountError}</p>
                    )}
                  </TableCell>
                </TableRow>

                <TableRow className="border-t-2 border-slate-200 dark:border-slate-800">
                  <TableCell className="text-left">
                    <span className="text-base font-black uppercase text-foreground">Total</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="text-base font-black text-theme_blue">
                      {currencyFormatter({ currency: 'NIO', value: displayTotal })}
                    </span>
                  </TableCell>
                </TableRow>
                {(orderSummary.init_payment ?? 0) > 0 && (
                  <TableRow>
                    <TableCell>Saldo pendiente</TableCell>
                    <TableCell className="text-right font-bold">
                      {currencyFormatter({ currency: 'NIO', value: displayBalance })}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        {/* Botones de acción incrustados desde children */}
        {children}
      </div>

      <FreeInvoiceItemModal
        isOpen={isFreeModalOpen}
        onClose={() => {
          setIsFreeModalOpen(false);
          setEditingFreeItem(null);
        }}
        onSave={handleSaveFreeItem}
        initialItem={editingFreeItem}
      />
    </div>
  );
};

export default ProductTable;
