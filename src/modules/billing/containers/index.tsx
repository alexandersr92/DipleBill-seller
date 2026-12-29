import { useAdvancedPricing } from '../hooks/useAdvancedPricing';
import { hasManualPrice } from '../helpers/invoiceAmounts';
import axios from 'axios';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import ProductTable from '../components/ProductTable';
import { ConfirmSaleModal } from '../components/ConfirmSaleModal';
import { CheckClientModal } from '../components/CheckClientModal';
import { checkSimilarity, isGenericClientName } from '@diplebill/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import {
  Store,
  User,
  ChevronsUpDown,
  PaintRoller,
  Sun,
  Moon,
  Laptop2,
  LogOut,
  Bookmark,
  FileText,
  Sparkles
} from 'lucide-react';
import { fetchCurrentStore } from '@/modules/stores/slices/storeThunks';
import { performLogout } from '@/modules/auth/services/authService';
import { useTheme } from '@/components/theme-provider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/AppDropdownMenu';

import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { Button } from '@/components/ui/button';

import { billingSchema } from '../helpers/billingSchema';
import { yupResolver } from '@hookform/resolvers/yup';
import { Controller, SubmitHandler, useForm } from 'react-hook-form';
import { InferType } from 'yup';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { createBilling, replaceInvoice } from '../services/billingThunks';
import { IInvoiceProduct, ISingleInvoice, PAYMENT_METHODS, type PriceTier } from '@diplebill/core';
import { SELL_TYPES } from '../types';
import { useToast } from '@/components/hooks/use-toast';
import {
  clearInvoice,
  resetProductsInvoice,
  updateInvoice,
  addProductsToBilling,
  cancelEditingInvoice,
  loadProductsToBilling
} from '../slices/billingSlice';
import { sellerLogout } from '@/modules/auth/slices/userSlice';
import { addClientFromInvoice, getClients } from '@/modules/clients/services/clientsThunks';
import { handleKeyDown } from '../helpers';
import { getBillingProductsApi, getInvoiceById } from '../services/billingApi';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogAction,
  AlertDialogDescription
} from '@/components/ui/alert-dialog';
import { useSearchParams, useNavigate } from 'react-router-dom';
import SearchSelect from '../../../components/ui/SearchSelect';
import { ActionButtons } from '../components/ActionButtons';
import { store as reduxStore } from '@/store/store';
import { findByBarcodeOffline } from '@/modules/offline/productSearch';
import { nextOfflineNumber, queueOfflineInvoice } from '@/modules/offline/offlineInvoice';
import { OfflineStatusBadge } from '@/modules/offline/components/OfflineStatusBadge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useDrafts } from '../hooks/useDrafts';
import {
  draftService,
  getDraftErrorMessage,
  getSharedDraftLink,
  shareDraftForCheckout
} from '../services/draftService';
import { IInvoiceDraft } from '../types/draft';
import { DraftsModal } from '../components/DraftsModal';
import { SaveDraftModal } from '../components/SaveDraftModal';
import axiosInstance from '@/helpers/axiosInstance';
import { getMetadata, setMetadata, metadataKeys } from '@/modules/offline/db';
import {
  mapVerifiedPricingLines,
  quotedInvoiceAmounts,
  requiresOnlineReprice,
  stripAutomaticPricing,
  type VerifiedPricingLine
} from '../helpers/invoiceAmounts';

type FormValues = InferType<typeof billingSchema>;
type PricingQuoteItem = {
  item_type?: string;
  product_id?: string | null;
  product_name?: string | null;
  name?: string | null;
  quantity?: number | string;
  price?: number | string;
  discount?: number | string;
  promotion_id?: string | null;
  price_tier?: PriceTier;
  tax?: number | string;
  total?: number | string;
  grand_total?: number | string;
  wholesale_tier_id?: string | null;
  wholesale_tier_name?: string | null;
  price_source?: string | null;
  cost_source?: string | null;
  pricing_snapshot?: Record<string, unknown> | null;
};
type PricingQuote = { items: PricingQuoteItem[] };

const draftExpirationDate = (value?: string) => {
  if (!value) return new Date();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseISO(value) : new Date(value);
};

const isBillableProduct = (product: IInvoiceProduct) =>
  product.item_type !== 'free' && (product.item_type as string) !== 'gift';

// We already have the products in the exact order the cashier typed them
// (`productsSelected` in Redux). The server response is only consulted for
// fields the server owns (invoice_number, etc.); `invoice_details` is rebuilt
// locally so the printed receipt always matches what's on screen.
const buildInvoiceDetailsFromSelectedProducts = (
  invoice: ISingleInvoice,
  selectedProducts: IInvoiceProduct[],
  verifiedLines: Record<string, VerifiedPricingLine> = {}
): ISingleInvoice => {
  if (!selectedProducts.length) return invoice;

  return {
    ...invoice,
    invoice_details: selectedProducts.map((product) => {
      const applied = verifiedLines[product.temp_id ?? ''];
      return {
        id: product.temp_id ?? '',
        item_type: product.item_type || 'product',
        description: product.description || (product.item_type === 'free' ? product.name : null),
        product_id: product.item_type === 'free' ? null : product.product_id,
        product_name: product.name,
        inventory_id: product.item_type === 'free' ? null : (product.inventory_id ?? ''),
        quantity: product.quantity,
        price: (applied?.price ?? product.price) as never,
        cost: product.cost ?? 0,
        total: Number(applied?.total ?? product.total),
        tax: Number(applied?.tax ?? product.tax ?? 0),
        grand_total: Number(
          applied?.grand_total ?? product.grand_total ?? applied?.total ?? product.total
        ),
        sku: product.sku ?? '',
        price_tier: (applied?.price_tier ?? product.price_tier) as IInvoiceProduct['price_tier'],
        wholesale_tier_id: applied?.wholesale_tier_id,
        wholesale_tier_name: applied?.wholesale_tier_name,
        pricing_snapshot:
          (applied?.pricing_snapshot as IInvoiceProduct['pricing_snapshot']) ??
          product.pricing_snapshot
      };
    })
  };
};

const Billing = () => {
  const formRef = useRef<HTMLFormElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // SEGURIDAD/idempotencia: una MISMA clave por venta lógica. Antes se generaba
  // un uuid nuevo en cada intento de submit -> si el POST se comitía pero el
  // cliente veía un error y el cajero reintentaba, se creaba una factura
  // duplicada. Se mantiene estable hasta que la venta se confirma (clearForm).
  const saleReferenceRef = useRef<string | null>(null);
  const clientTriggerRef = useRef<HTMLButtonElement>(null);
  const invoiceNoteRef = useRef<HTMLTextAreaElement | null>(null);
  const productSearchRef = useRef<HTMLInputElement>(null);
  const printDialogButtonRef = useRef<HTMLButtonElement>(null);
  const downloadDialogButtonRef = useRef<HTMLButtonElement>(null);

  const { toast } = useToast();
  const { register, handleSubmit, control, setValue, getValues, watch } = useForm<FormValues>({
    resolver: yupResolver(billingSchema)
  });

  const currentUser = useAppSelector((state) => state.userSlice);
  const { store, stores } = useAppSelector((state) => state.storeSlice);
  const { setTheme } = useTheme();

  const handleStoreChange = (newStoreId: string) => {
    localStorage.setItem('currentStoreId', newStoreId);
    dispatch(fetchCurrentStore(newStoreId));

    localStorage.removeItem('seller_id');
    localStorage.removeItem('seller_name');
    localStorage.removeItem('seller_code');
    dispatch(sellerLogout());
  };

  const handleSellerLogout = () => {
    localStorage.removeItem('seller_id');
    localStorage.removeItem('seller_name');
    localStorage.removeItem('seller_code');
    dispatch(sellerLogout());
  };

  const handleFullLogout = () => {
    localStorage.clear();
    dispatch(performLogout());
  };

  const storeId = store?.id || localStorage.getItem('currentStoreId') || '';
  const invoiceCreated = useAppSelector((state) => state.billingSlice.invoice);
  const clients = useAppSelector((state) => state.clientSlice.clients);
  const productsSelected = useAppSelector((state) => state.billingSlice.productsSelected);
  const isEditing = useAppSelector((state) => state.billingSlice.isEditing);
  const editingInvoiceId = useAppSelector((state) => state.billingSlice.editingInvoiceId);
  const editingInvoiceNumber = useAppSelector((state) => state.billingSlice.editingInvoiceNumber);

  const [sellType, setSellType] = useState<string>('contado');
  const [isClientSelected, setIsClientSelected] = useState<boolean>(false);
  const [isOpenDialogAfterInvoice, setIsOpenDialogAfterInvoice] = useState<boolean>(false);
  const [invoiceRecentCreated, setInvoiceRecentCreated] = useState<ISingleInvoice>();
  const [confirmSaleOpen, setConfirmSaleOpen] = useState<boolean>(false);
  const [pendingFormValues, setPendingFormValues] = useState<FormValues | null>(null);
  const [isSubmittingSale, setIsSubmittingSale] = useState<boolean>(false);
  const dispatch = useAppDispatch();

  // Validación de similitud de clientes
  const [checkClientModalOpen, setCheckClientModalOpen] = useState<boolean>(false);
  const [similarClients, setSimilarClients] = useState<Array<{ id: string; name: string }>>([]);
  const [isGenericName, setIsGenericName] = useState<boolean>(false);
  const [pendingClientName, setPendingClientName] = useState<string>('');
  const [resolvePendingClient, setResolvePendingClient] = useState<{
    resolve: (value: any) => void;
    reject: (reason?: any) => void;
  } | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const proformaId = searchParams.get('proforma_id');
  const draftIdParam = searchParams.get('draft_id');
  const draftActionParam = searchParams.get('action');

  const [allowProformas, setAllowProformas] = useState<boolean>(false);
  const [allowInvoiceDrafts, setAllowInvoiceDrafts] = useState<boolean>(false);
  const [isSettingsLoaded, setIsSettingsLoaded] = useState<boolean>(false);

  const [isDraftsModalOpen, setIsDraftsModalOpen] = useState(false);
  const [isSaveDraftModalOpen, setIsSaveDraftModalOpen] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const draftSaveInProgress = useRef(false);
  const draftSubmissionId = useRef<string | null>(null);
  const [activeDraft, setActiveDraft] = useState<IInvoiceDraft | null>(null);
  const activeDraftRef = useRef<IInvoiceDraft | null>(null);

  const { drafts, draftsCount, draftsError, refreshDrafts, saveDraft, deleteDraft, getDraftById } =
    useDrafts(storeId || undefined, allowInvoiceDrafts, isDraftsModalOpen);

  const [isPriceDialogOpen, setIsPriceDialogOpen] = useState(false);
  const [priceDiscrepancies, setPriceDiscrepancies] = useState<
    {
      detail: any;
      currentPrice: number;
      product: any;
    }[]
  >([]);
  const [pendingInvoice, setPendingInvoice] = useState<ISingleInvoice | null>(null);
  const [loadedProformaId, setLoadedProformaId] = useState<string | null>(null);

  const isOnline = useAppSelector((state) => state.offlineSlice.isOnline);
  const advancedPricing = useAdvancedPricing(currentUser.orgId, isOnline);
  const [sellerSessionMode, setSellerSessionMode] = useState<'AFTER_EACH_SALE' | 'PERSISTENT'>(
    'AFTER_EACH_SALE'
  );
  const [priceTier, setPriceTier] = useState<'retail' | 'wholesale'>('retail');
  const [quoteStatus, setQuoteStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [pricingQuote, setPricingQuote] = useState<PricingQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const [verifiedFingerprint, setVerifiedFingerprint] = useState<string | null>(null);
  const confirmedOnlineQuote = useRef<number | null>(null);
  const selectedClientId = watch('client_id');
  const quoteFingerprint = useMemo(
    () =>
      JSON.stringify({
        client_id: selectedClientId || null,
        store_id: storeId || null,
        price_tier: priceTier,
        discount: Number(invoiceCreated.discount || 0),
        tax: Number(invoiceCreated.tax || 0),
        items: productsSelected.filter(isBillableProduct).map((p) => ({
          product_id: p.product_id,
          inventory_id: p.inventory_id || null,
          quantity: p.quantity,
          price: p.price,
          manual_price: hasManualPrice(p),
          discount: stripAutomaticPricing(p).discount,
          tax: p.tax || 0
        }))
      }),
    [
      selectedClientId,
      storeId,
      priceTier,
      productsSelected,
      invoiceCreated.discount,
      invoiceCreated.tax
    ]
  );

  useEffect(() => {
    if (!isOnline || !advancedPricing) {
      setPricingQuote(null);
      setQuoteStatus('idle');
      setQuoteError('');
      return;
    }
    const quoteItems = productsSelected.filter(isBillableProduct);
    if (!quoteItems.length) {
      setPricingQuote(null);
      setQuoteStatus('idle');
      setQuoteError('');
      return;
    }
    let cancelled = false;
    setQuoteStatus('loading');
    setPricingQuote(null);
    setQuoteError('');
    const timer = window.setTimeout(async () => {
      try {
        const response = await axiosInstance.post('/v1/invoices/quote', {
          client_id: selectedClientId || null,
          store_id: storeId || undefined,
          invoice_date: format(new Date(), 'yyyy-MM-dd'),
          items: quoteItems.map((p) => ({
            product_id: p.product_id,
            inventory_id: p.inventory_id || undefined,
            quantity: p.quantity,
            price_tier: priceTier,
            price: p.price,
            manual_price: hasManualPrice(p),
            discount: stripAutomaticPricing(p).discount,
            tax: p.tax || 0
          }))
        });
        if (!cancelled) {
          setPricingQuote((response.data?.data || response.data) as PricingQuote);
          setVerifiedFingerprint(quoteFingerprint);
          setQuoteStatus('ready');
        }
      } catch (error) {
        if (!cancelled) {
          setPricingQuote(null);
          const status = axios.isAxiosError(error) ? error.response?.status : undefined;
          setQuoteError(
            status === 409
              ? 'Los precios cambiaron mientras preparabas la venta. Actualiza la cotización antes de continuar.'
              : 'No se pudo verificar el precio y las promociones. Reconéctate o vuelve a intentar.'
          );
          setQuoteStatus('error');
        }
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [quoteFingerprint, isOnline, advancedPricing, quoteRefresh, selectedClientId, storeId]);

  useEffect(() => {
    if ((!advancedPricing || !selectedClientId) && priceTier === 'wholesale') setPriceTier('retail');
  }, [advancedPricing, selectedClientId, priceTier]);
  useEffect(() => {
    if (!isOnline && priceTier === 'wholesale') setPriceTier('retail');
  }, [isOnline, priceTier]);
  const verifiedQuoteItems: PricingQuoteItem[] = pricingQuote?.items || [];
  const savedWholesaleNeedsRetail =
    priceTier === 'retail' &&
    productsSelected.some(
      (product) => (product as { price_tier?: string }).price_tier === 'wholesale'
    );
  const quoteReady =
    advancedPricing && quoteStatus === 'ready' &&
    verifiedFingerprint === quoteFingerprint &&
    isOnline &&
    !savedWholesaleNeedsRetail;
  const needsReprice = productsSelected.some((product) =>
    requiresOnlineReprice(
      product as IInvoiceProduct & {
        price_tier?: string;
        promotion_id?: string | null;
        pricing_snapshot?: {
          promotion_id?: string | null;
          promotion_discount?: number | string;
          [key: string]: unknown;
        } | null;
      }
    )
  );
  const verifiedQuoteTotal = quoteReady
    ? quotedInvoiceAmounts(
        verifiedQuoteItems,
        productsSelected.filter((p) => p.item_type === 'free'),
        Number(invoiceCreated.discount || 0),
        Number(invoiceCreated.tax || 0),
        Number(invoiceCreated.init_payment || 0)
      ).grandTotal
    : null;
  useEffect(() => {
    if (confirmSaleOpen && verifiedQuoteTotal !== null) {
      confirmedOnlineQuote.current = verifiedQuoteTotal;
    }
  }, [confirmSaleOpen, verifiedQuoteTotal]);

  useEffect(() => {
    const orgId = currentUser?.orgId;
    if (!orgId) return;

    const loadSetting = async () => {
      try {
        const [sessionRes, proformasRes, draftsRes] = await Promise.allSettled([
          axiosInstance.get('/v1/settings?key=seller_session_mode'),
          axiosInstance.get('/v1/settings?key=allow_proformas'),
          axiosInstance.get('/v1/settings?key=allow_invoice_drafts')
        ]);

        if (sessionRes.status === 'fulfilled') {
          const records = sessionRes.value.data?.data || sessionRes.value.data || [];
          const mode =
            records.length > 0 && records[0].value === 'PERSISTENT'
              ? 'PERSISTENT'
              : 'AFTER_EACH_SALE';
          setSellerSessionMode(mode);
          await setMetadata(metadataKeys.sellerSessionMode(orgId), mode);
        } else {
          const cached = await getMetadata<string>(metadataKeys.sellerSessionMode(orgId));
          setSellerSessionMode(cached === 'PERSISTENT' ? 'PERSISTENT' : 'AFTER_EACH_SALE');
        }

        if (proformasRes.status === 'fulfilled') {
          const records = proformasRes.value.data?.data || proformasRes.value.data || [];
          const isAllowed =
            records.length > 0 && (records[0].value === 'true' || records[0].value === true);
          setAllowProformas(isAllowed);
          await setMetadata(metadataKeys.allowProformas(orgId), isAllowed);
        } else {
          const cached = await getMetadata<boolean>(metadataKeys.allowProformas(orgId));
          setAllowProformas(cached === true);
        }

        if (draftsRes.status === 'fulfilled') {
          const records = draftsRes.value.data?.data || draftsRes.value.data || [];
          const isAllowed =
            records.length > 0 && (records[0].value === 'true' || records[0].value === true);
          setAllowInvoiceDrafts(isAllowed);
          await setMetadata(metadataKeys.allowInvoiceDrafts(orgId), isAllowed);
        } else {
          const cached = await getMetadata<boolean>(metadataKeys.allowInvoiceDrafts(orgId));
          setAllowInvoiceDrafts(cached === true);
        }
      } catch {
        const [cachedSession, cachedProformas, cachedDrafts] = await Promise.all([
          getMetadata<string>(metadataKeys.sellerSessionMode(orgId)),
          getMetadata<boolean>(metadataKeys.allowProformas(orgId)),
          getMetadata<boolean>(metadataKeys.allowInvoiceDrafts(orgId))
        ]);
        setSellerSessionMode(cachedSession === 'PERSISTENT' ? 'PERSISTENT' : 'AFTER_EACH_SALE');
        setAllowProformas(cachedProformas === true);
        setAllowInvoiceDrafts(cachedDrafts === true);
      } finally {
        setIsSettingsLoaded(true);
      }
    };

    loadSetting();
  }, [currentUser?.orgId, isOnline]);

  useEffect(() => {
    if (!isClientSelected) {
      setSellType(SELL_TYPES.CONTADO);
    }
  }, [isClientSelected]);

  useEffect(() => {
    if (!proformaId || !storeId || !isSettingsLoaded) return;

    if (!allowProformas) {
      toast({
        title: 'Acción no permitida',
        description: 'Las proformas no están habilitadas para esta organización.',
        variant: 'error'
      });
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('proforma_id');
      setSearchParams(nextParams);
      return;
    }

    const fetchAndCheckProforma = async () => {
      try {
        const response = await getInvoiceById(proformaId);
        const invoiceData = response.data;
        if (!invoiceData) return;

        const discrepancies: typeof priceDiscrepancies = [];
        const stockWarnings: string[] = [];
        const checkedDetails = await Promise.all(
          invoiceData.invoice_details.map(async (detail: any) => {
            if (detail.item_type === 'free' || !detail.product_id) {
              return {
                detail,
                match: null,
                priceToUse: parseFloat(detail.price || 0)
              };
            }

            try {
              const resp = await getBillingProductsApi({
                search: detail.sku || detail.product_name,
                storeId: storeId,
                search_by: detail.sku ? 'sku' : 'name'
              });
              const matches = Array.isArray(resp?.data) ? resp.data : [];
              const match = matches.find(
                (m: any) => m.sku === detail.sku || m.id === detail.product_id
              );
              if (match) {
                const currentPrice = parseFloat(match.price);
                const detailPrice = parseFloat(detail.price);
                const requestedQty = parseFloat(detail.quantity);
                const availableQty = parseFloat(match.quantity ?? 0);

                if (availableQty <= 0) {
                  stockWarnings.push(`${detail.product_name} (Sin Stock en inventario)`);
                } else if (requestedQty > availableQty) {
                  stockWarnings.push(
                    `${detail.product_name} (Solicitado: ${requestedQty}, Disponible: ${availableQty})`
                  );
                }

                if (currentPrice !== detailPrice) {
                  discrepancies.push({
                    detail,
                    currentPrice,
                    product: match
                  });
                }
                return { detail, match, priceToUse: detailPrice };
              }
              return { detail, match: null, priceToUse: parseFloat(detail.price) };
            } catch (err) {
              console.error(err);
              return { detail, match: null, priceToUse: parseFloat(detail.price) };
            }
          })
        );

        if (stockWarnings.length > 0) {
          toast({
            title: 'Advertencia de Stock',
            description: `Algunos productos no tienen inventario suficiente: ${stockWarnings.join(', ')}`,
            variant: 'warning',
            duration: 8000
          });
        }

        if (discrepancies.length > 0) {
          setPriceDiscrepancies(discrepancies);
          setPendingInvoice(invoiceData);
          setIsPriceDialogOpen(true);
        } else {
          loadProforma(invoiceData, checkedDetails);
        }
      } catch (error) {
        console.error('Error loading proforma:', error);
        toast({
          title: 'Error al cargar proforma',
          description: 'No se pudo recuperar la información de la cotización.',
          variant: 'error'
        });
      } finally {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('proforma_id');
        setSearchParams(nextParams);
      }
    };

    fetchAndCheckProforma();
  }, [proformaId, storeId]);

  const loadProforma = (
    invoiceData: ISingleInvoice,
    detailsWithMatches: { detail: any; match: any; priceToUse: number }[]
  ) => {
    const mappedProducts: IInvoiceProduct[] = detailsWithMatches
      .filter(({ detail }) => detail.item_type !== 'gift')
      .map(({ detail, match, priceToUse }) => {
        const qty = parseFloat(detail.quantity);
        const total = qty * priceToUse;
        const disc = parseFloat(detail.discount || 0);
        const grandTotal = total - disc;

        return {
          id: detail.product_id,
          price_tier: detail.price_tier,
          promotion_id: detail.promotion_id,
          pricing_snapshot: detail.pricing_snapshot,
          product_id: detail.product_id,
          item_type: detail.item_type || (detail.product_id ? 'product' : 'free'),
          description: detail.description || (detail.product_id ? null : detail.product_name),
          sku: detail.sku,
          barcode: detail.barcode || '',
          name: detail.product_name,
          price: priceToUse,
          quantity: qty,
          discount: disc,
          total: total,
          tax: parseFloat(detail.tax || 0),
          grand_total: grandTotal,
          inventory_id: detail.inventory_id,
          inventory_name: match?.inventory_name || '',
          image: match?.image || '',
          cost: match?.cost || 0,
          min_stock: match?.min_stock || 0,
          unit_of_measure: match?.unit_of_measure || '',
          categories: match?.categories || [],
          tags: match?.tags || [],
          inventory: match?.inventory || []
        };
      });

    dispatch(loadProductsToBilling(mappedProducts));
    setLoadedProformaId(invoiceData.id || null);
    setValue('client_id', invoiceData.client_id, { shouldValidate: true });
    setValue('client_name', invoiceData.client_name, { shouldValidate: true });
    setValue('invoice_note', invoiceData.invoice_note || '', { shouldValidate: true });
    setIsClientSelected(!!invoiceData.client_id);

    toast({
      title: 'Proforma cargada',
      description: `Se cargaron los productos de la proforma #${invoiceData.invoice_number} en el carrito.`,
      variant: 'success'
    });
  };

  const handleResolvePrices = (updatePrices: boolean) => {
    if (!pendingInvoice) return;

    const checkedDetails = pendingInvoice.invoice_details.map((detail: any) => {
      const discrepancy = priceDiscrepancies.find((d) => d.detail.id === detail.id);
      const priceToUse =
        discrepancy && updatePrices ? discrepancy.currentPrice : parseFloat(detail.price);
      return {
        detail,
        match: discrepancy?.product || null,
        priceToUse
      };
    });

    loadProforma(pendingInvoice, checkedDetails);
    setIsPriceDialogOpen(false);
    setPendingInvoice(null);
    setPriceDiscrepancies([]);
  };

  const handleLoadDraft = useCallback(
    (draft: IInvoiceDraft) => {
      if (reduxStore.getState().billingSlice.isEditing) dispatch(cancelEditingInvoice());
      setLoadedProformaId(null);
      saleReferenceRef.current = null;
      dispatch(
        loadProductsToBilling(
          draft.products.filter((product) => (product.item_type as string) !== 'gift')
        )
      );
      setPriceTier(
        draft.client_id &&
          draft.products.some(
            (product) => (product as { price_tier?: string }).price_tier === 'wholesale'
          )
          ? 'wholesale'
          : 'retail'
      );
      setValue('client_id', draft.client_id, { shouldValidate: true });
      setValue('client_name', draft.client_name, { shouldValidate: true });
      setValue('invoice_note', draft.invoice_note || '', { shouldValidate: true });
      setValue('isCredit', draft.isCredit, { shouldValidate: true });
      setValue('payment_method', draft.payment_method || PAYMENT_METHODS.EFECTIVO, {
        shouldValidate: true
      });
      setValue('invoice_expiration', draftExpirationDate(draft.invoice_expiration).toString(), {
        shouldValidate: true
      });
      setIsClientSelected(!!draft.client_id);
      setSellType(draft.sell_type || (draft.isCredit ? SELL_TYPES.CREDITO : SELL_TYPES.CONTADO));
      setActiveDraft(draft);
      activeDraftRef.current = draft;

      toast({
        title: 'Borrador cargado',
        description: `Se cargó el borrador "${draft.reference_name || draft.client_name}" (${draft.products.length} productos).`,
        variant: 'success'
      });
    },
    [dispatch, setValue, toast]
  );

  const handleInvoiceDraft = useCallback(
    (draft: IInvoiceDraft) => {
      handleLoadDraft(draft);
      setPendingFormValues({
        client_id: draft.client_id,
        client_name: draft.client_name,
        invoice_note: draft.invoice_note || '',
        isCredit: draft.isCredit,
        payment_method: draft.payment_method || PAYMENT_METHODS.EFECTIVO,
        invoice_date: new Date().toString(),
        invoice_expiration: draftExpirationDate(draft.invoice_expiration).toString()
      });
      setConfirmSaleOpen(true);
    },
    [handleLoadDraft]
  );

  const handleSaveDraft = async (referenceName?: string) => {
    if ((!isOnline || !advancedPricing) && needsReprice) {
      toast({
        title: 'Este borrador contiene precios avanzados. Habilitá la configuración y conectate, o volvé a agregar los productos.',
        variant: 'error'
      });
      return;
    }
    if (advancedPricing && isOnline && productsSelected.some(isBillableProduct) && !quoteReady) {
      toast({
        title: 'Espera a que se verifique la cotización antes de guardar.',
        variant: 'error'
      });
      return;
    }
    if (draftSaveInProgress.current) return;
    if (!storeId || (activeDraft && activeDraft.store_id !== storeId)) {
      toast({ title: 'Selecciona la tienda del borrador para guardarlo.', variant: 'error' });
      return;
    }
    if (productsSelected.length === 0) {
      toast({
        title: 'No hay productos en la venta',
        description: 'Debes agregar al menos un producto para guardar como borrador.',
        variant: 'error'
      });
      return;
    }

    const total = productsSelected.reduce((acc, p) => acc + (p.total || 0), 0);
    const discount = productsSelected.reduce((acc, p) => acc + (p.discount || 0), 0);
    const grand_total = productsSelected.reduce((acc, p) => acc + (p.grand_total || 0), 0);
    const total_items = productsSelected.reduce((acc, p) => acc + (p.quantity || 0), 0);

    const values = getValues();
    const finalRefName =
      referenceName || activeDraft?.reference_name || values.client_name || undefined;

    draftSaveInProgress.current = true;
    setIsSavingDraft(true);
    try {
      draftSubmissionId.current ??= crypto.randomUUID();
      const saved = await saveDraft({
        id: activeDraft?.id ?? draftSubmissionId.current,
        is_shared: activeDraft?.is_shared,
        draft_version: activeDraft?.draft_version,
        created_at: activeDraft?.created_at,
        store_id: storeId,
        seller_id: activeDraft?.seller_id || currentUser.sellerId,
        seller_name: activeDraft?.seller_name || currentUser.sellerName,
        client_id: values.client_id || null,
        client_name: values.client_name || 'EVENTUAL',
        invoice_note: values.invoice_note || '',
        sell_type: sellType,
        isCredit: sellType === SELL_TYPES.CREDITO,
        payment_method: values.payment_method || PAYMENT_METHODS.EFECTIVO,
        invoice_expiration: values.invoice_expiration || '',
        // Gift rows are computed server-side. Do not send a previously quoted
        // gift back when updating/resuming a draft; the server will re-evaluate it.
        products: productsSelected
          .filter((product) => (product.item_type as string) !== 'gift')
          .map(
            (product) =>
              ({
                ...stripAutomaticPricing(product),
                manual_price: product.item_type === 'free' ? undefined : !advancedPricing || !isOnline || hasManualPrice(product),
                price_tier:
                  product.item_type === 'free' ? undefined : advancedPricing && isOnline ? priceTier : 'retail'
              }) as any
          ),
        total,
        discount,
        tax: 0,
        grand_total,
        total_items,
        reference_name: finalRefName
      });

      toast({
        title: activeDraft ? 'Borrador actualizado' : 'Borrador guardado',
        description: saved.is_shared
          ? 'Los vendedores de esta tienda ya pueden abrirlo.'
          : 'Guardado en este equipo. Se compartirá al recuperar la conexión.',
        variant: 'success'
      });

      setActiveDraft(null);
      activeDraftRef.current = null;
      setLoadedProformaId(null);
      clearForm();
      setIsSaveDraftModalOpen(false);
    } catch (error) {
      toast({
        title: 'No se pudo guardar el borrador',
        description: getDraftErrorMessage(error, 'Verifica la conexión e inténtalo de nuevo.'),
        variant: 'error'
      });
    } finally {
      draftSaveInProgress.current = false;
      setIsSavingDraft(false);
    }
  };

  useEffect(() => {
    if (!draftIdParam || !isSettingsLoaded || !storeId) return;

    const clearDraftParams = () =>
      setSearchParams(
        (params) => {
          const next = new URLSearchParams(params);
          next.delete('draft_id');
          next.delete('action');
          return next;
        },
        { replace: true }
      );
    if (!allowInvoiceDrafts) {
      toast({
        title: 'Acción no permitida',
        description: 'Los borradores no están habilitados para esta organización.',
        variant: 'error'
      });
      clearDraftParams();
      return;
    }

    let cancelled = false;
    void getDraftById(draftIdParam)
      .then((draft) => {
        if (cancelled) return;
        if (!draft) throw new Error('No se encontró en este equipo. Verifica la conexión.');
        if (draftActionParam === 'checkout') handleInvoiceDraft(draft);
        else handleLoadDraft(draft);
      })
      .catch((error) => {
        if (cancelled) return;
        toast({
          title: 'No se pudo abrir el borrador',
          description: getDraftErrorMessage(error, 'Verifica la conexión e inténtalo de nuevo.'),
          variant: 'error'
        });
        void refreshDrafts();
      })
      .finally(() => {
        if (!cancelled) clearDraftParams();
      });
    return () => {
      cancelled = true;
    };
  }, [
    draftIdParam,
    draftActionParam,
    isSettingsLoaded,
    storeId,
    allowInvoiceDrafts,
    getDraftById,
    handleInvoiceDraft,
    handleLoadDraft,
    refreshDrafts,
    setSearchParams,
    toast
  ]);

  const focusElement = (element?: HTMLElement | null) => {
    if (!element) return;

    window.setTimeout(() => {
      element.focus();

      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.select();
      }
    }, 0);
  };

  // NOTE: per_page is capped at 2000 to load the full client list into the combobox
  // for client-side filtering. If a store exceeds 2000 clients, refactor this to
  // server-side search with virtualization (e.g., react-window) in RecordsCombobox
  // to avoid truncated results and DOM/render perf issues.
  const handleSearchClients = async (value: string) => {
    await dispatch(
      getClients({
        page: 1,
        per_page: 2000,
        sort: 'name',
        order: 'asc',
        search: value,
        search_by: 'name',
        store_id: storeId
      })
    );
  };

  const handleCancelInvoice = () => {
    clearForm();
    if (isEditing) {
      dispatch(cancelEditingInvoice());
    }
    if (reduxStore.getState().offlineSlice.isOnline) {
      localStorage.removeItem('seller_id');
      localStorage.removeItem('seller_name');
      localStorage.removeItem('seller_code');
      dispatch(sellerLogout());
    }
  };

  useEffect(() => {
    const promise = dispatch(
      getClients({
        page: 1,
        per_page: 2000,
        sort: 'name',
        order: 'asc',
        search: '',
        search_by: 'name',
        store_id: storeId
      })
    );

    return () => {
      promise.abort();
    };
  }, [storeId, dispatch]);

  useEffect(() => {
    focusElement(clientTriggerRef.current);
  }, []);

  const invoiceNoteField = register('invoice_note');

  useEffect(() => {
    if (!allowProformas && sellType === 'proforma') {
      setSellType('contado');
      setValue('isCredit', false, { shouldValidate: true });
    }
  }, [allowProformas, sellType, setValue]);

  useEffect(() => {
    if (isEditing && invoiceCreated) {
      setValue('client_id', invoiceCreated.client_id, { shouldValidate: true });
      setValue('client_name', invoiceCreated.client_name, { shouldValidate: true });
      setValue('invoice_note', invoiceCreated.invoice_note, { shouldValidate: true });
      setValue('isCredit', invoiceCreated.isCredit, { shouldValidate: true });
      setValue('payment_method', invoiceCreated.payment_method, { shouldValidate: true });
      setValue('invoice_date', invoiceCreated.invoice_date, { shouldValidate: true });

      if (invoiceCreated.client_id) {
        setIsClientSelected(true);
      } else {
        setIsClientSelected(false);
      }

      if (invoiceCreated.isCredit) {
        setSellType(SELL_TYPES.CREDITO);
      } else {
        setSellType(SELL_TYPES.CONTADO);
      }
    }
  }, [isEditing, editingInvoiceId, setValue]);

  // Si no estamos editando pero hay datos de una venta en curso en Redux (ej. al navegar a Novedades y volver)
  useEffect(() => {
    if (!isEditing && invoiceCreated) {
      if (invoiceCreated.client_id) {
        setValue('client_id', invoiceCreated.client_id, { shouldValidate: true });
        setValue('client_name', invoiceCreated.client_name, { shouldValidate: true });
        setIsClientSelected(true);
      }
      if (invoiceCreated.invoice_note) {
        setValue('invoice_note', invoiceCreated.invoice_note, { shouldValidate: true });
      }
      if (invoiceCreated.isCredit) {
        setValue('isCredit', true, { shouldValidate: true });
        setSellType(SELL_TYPES.CREDITO);
      }
      if (invoiceCreated.payment_method) {
        setValue('payment_method', invoiceCreated.payment_method, { shouldValidate: true });
      }
    }
  }, []);

  useEffect(() => {
    const subscription = watch((values) => {
      const sanitizedValues = {
        ...values,
        invoice_expiration: values.invoice_expiration
          ? new Date(values.invoice_expiration).toISOString().split('T')[0]
          : ''
      };
      dispatch(updateInvoice(sanitizedValues as any));
    });

    return () => subscription.unsubscribe();
  }, [watch, dispatch]);

  const clearForm = () => {
    setSellType(SELL_TYPES.CONTADO);
    setIsClientSelected(false);
    setValue('invoice_date', new Date().toString(), { shouldValidate: true });
    setValue('invoice_expiration', new Date().toString(), { shouldValidate: true });
    setValue('invoice_note', '', { shouldValidate: true });
    setValue('isCredit', false, { shouldValidate: true });
    setValue('client_id', null, { shouldValidate: true });
    setValue('client_name', null, { shouldValidate: true });
    setValue('payment_method', PAYMENT_METHODS.EFECTIVO, { shouldValidate: true });
    dispatch(resetProductsInvoice());
    dispatch(clearInvoice());
    // La venta se completó (o se limpió el carrito): la próxima venta acuña una
    // referencia nueva.
    saleReferenceRef.current = null;
    confirmedOnlineQuote.current = null;
    draftSubmissionId.current = null;
    setActiveDraft(null);
    activeDraftRef.current = null;
  };

  const handlePostSaleDecision = () => {
    // Offline no se puede re-validar el PIN contra el servidor: mantener la
    // sesión de vendedor activa para no bloquear la caja tras la primera venta.
    if (!reduxStore.getState().offlineSlice.isOnline) return;

    // Si la configuración es PERSISTENT, se conserva la sesión iniciada
    if (sellerSessionMode === 'PERSISTENT') return;

    // AFTER_EACH_SALE (predeterminado): cerrar sesión del vendedor
    localStorage.removeItem('seller_id');
    localStorage.removeItem('seller_name');
    localStorage.removeItem('seller_code');
    dispatch(sellerLogout());
  };

  // Venta sin conexión: se encola en IndexedDB con un correlativo temporal y
  // se imprime de inmediato; el backend asigna el número oficial al sincronizar.
  const handleOfflineSale = async (invoice: any, finalIsCredit: boolean) => {
    if (isEditing) {
      toast({
        title: 'Sin conexión: no es posible editar facturas en modo offline.',
        variant: 'error'
      });
      return;
    }

    if (sellType === SELL_TYPES.PROFORMA) {
      toast({
        title: 'Sin conexión: las proformas requieren conexión con el servidor.',
        variant: 'error'
      });
      return;
    }

    if (finalIsCredit && !invoice.client_id) {
      toast({
        title: 'Sin conexión: las ventas a crédito requieren un cliente ya registrado.',
        variant: 'error'
      });
      return;
    }

    // Reusar la referencia generada en el submit: si el POST online alcanzó a
    // llegar al servidor antes del corte, la sincronización no la duplicará.
    const localId = (invoice.offline_reference as string) || crypto.randomUUID();
    const offlineNumber = await nextOfflineNumber(storeId);

    const payload = {
      ...invoice,
      offline_reference: localId,
      is_offline: true,
      offline_number: offlineNumber,
      source: 'POS'
    };

    const totalItems = productsSelected.reduce(
      (sum, product) => sum + Math.abs(product.quantity),
      0
    );

    const snapshotBase = {
      ...invoice,
      invoice_number: offlineNumber,
      invoice_status: finalIsCredit ? 'credit' : 'completed',
      invoice_type: finalIsCredit ? 'credit' : 'cash',
      method: invoice.payment_method,
      total_items: totalItems,
      seller: currentUser.sellerName ?? '',
      invoice_details: []
    } as unknown as ISingleInvoice;

    const printSnapshot = buildInvoiceDetailsFromSelectedProducts(snapshotBase, productsSelected);

    await queueOfflineInvoice({
      localId,
      offlineNumber,
      storeId,
      payload,
      printSnapshot: printSnapshot as unknown as Record<string, unknown>
    });

    toast({
      title: `Venta offline ${offlineNumber} guardada. Se sincronizará al recuperar la conexión.`,
      variant: 'success'
    });

    if (activeDraftRef.current) {
      draftService.deleteDraft(activeDraftRef.current.id);
      activeDraftRef.current = null;
      setActiveDraft(null);
    }

    clearForm();
    setIsOpenDialogAfterInvoice(true);
    setInvoiceRecentCreated({ ...printSnapshot, __offline: true } as any);
  };

  const onSubmit: SubmitHandler<FormValues> = (values) => {
    if (!currentUser.sellerId) return;
    if (isSubmittingSale) return;
    if ((!isOnline || !advancedPricing) && needsReprice) {
      toast({
        title: 'Este documento contiene precios avanzados. Habilitá la configuración y conectate, o volvé a agregar los productos.',
        variant: 'error'
      });
      return;
    }
    if (!storeId) {
      toast({
        title:
          'Error: No se ha seleccionado una tienda o sucursal activa. Intente recargar la página.',
        variant: 'error'
      });
      return;
    }
    if (productsSelected.length === 0 && invoiceCreated.products.length === 0) {
      toast({
        title: 'Debes seleccionar almenos un producto para realizar la venta!',
        variant: 'error'
      });
      return;
    }
    // Acuñar la referencia de la venta UNA vez al abrir la confirmación; se
    // reutiliza en todos los reintentos (online, offline, re-click) hasta éxito.
    if (!saleReferenceRef.current) {
      saleReferenceRef.current = crypto.randomUUID();
    }
    if (advancedPricing && isOnline && productsSelected.some(isBillableProduct) && !quoteReady) {
      toast({
        title: 'Espera a que se verifique la cotización antes de cobrar.',
        variant: 'error'
      });
      return;
    }
    confirmedOnlineQuote.current = verifiedQuoteTotal;
    setPendingFormValues(values);
    setConfirmSaleOpen(true);
  };

  const handleConfirmedSubmit = async (
    paymentMethod: string,
    paymentMetadata: any,
    isCreditSale: boolean
  ) => {
    const isOnline = reduxStore.getState().offlineSlice.isOnline;
    if ((!isOnline || !advancedPricing) && needsReprice) {
      toast({
        title: 'Este documento contiene precios avanzados. Habilitá la configuración y conectate, o volvé a agregar los productos.',
        variant: 'error'
      });
      return;
    }
    if (advancedPricing && isOnline && productsSelected.some(isBillableProduct) && !quoteReady) {
      toast({
        title: 'Espera a que se verifique la cotización antes de cobrar.',
        variant: 'error'
      });
      setIsSubmittingSale(false);
      return;
    }
    if (!isOnline && confirmedOnlineQuote.current !== null) {
      toast({
        title: 'Se perdió la conexión. Revisa el total antes de volver a cobrar.',
        variant: 'error'
      });
      setConfirmSaleOpen(false);
      setPendingFormValues(null);
      confirmedOnlineQuote.current = null;
      return;
    }
    if (isSubmittingSale) return;
    if (!pendingFormValues || !currentUser.sellerId) {
      setConfirmSaleOpen(false);
      return;
    }

    const submittedDraft = activeDraftRef.current;
    if (submittedDraft && submittedDraft.store_id !== storeId) {
      toast({ title: 'Selecciona la tienda del borrador para facturarlo.', variant: 'error' });
      return;
    }
    if (
      !isOnline &&
      submittedDraft &&
      (getSharedDraftLink(submittedDraft) || !draftService.getDraftById(submittedDraft.id))
    ) {
      toast({
        title: 'Conéctate a internet para facturar este borrador compartido.',
        variant: 'error'
      });
      return;
    }

    setIsSubmittingSale(true);
    const values = pendingFormValues;
    const dateExp = values.invoice_expiration ? new Date(values.invoice_expiration) : new Date();

    const cashSessionId = localStorage.getItem('active_cash_session_id') || null;

    const finalNote = isEditing
      ? `Factura editada que reemplaza a la factura N° ${editingInvoiceNumber}. ${values.invoice_note || ''}`.trim()
      : values.invoice_note || '';

    const finalIsCredit =
      isCreditSale !== undefined ? isCreditSale : sellType === SELL_TYPES.CREDITO;

    const submitTotal =
      isOnline && verifiedQuoteTotal !== null
        ? verifiedQuoteTotal
        : Number(invoiceCreated.grand_total || 0);
    const initialPayment = Number(invoiceCreated.init_payment || 0);
    if (finalIsCredit && (initialPayment < 0 || initialPayment > submitTotal)) {
      toast({
        title: 'El abono inicial no puede superar el total de la factura.',
        variant: 'error'
      });
      setIsSubmittingSale(false);
      setConfirmSaleOpen(false);
      return;
    }

    saleReferenceRef.current ??= crypto.randomUUID();
    const invoice: any = {
      ...invoiceCreated,
      grand_total: submitTotal,
      ...(isOnline && verifiedQuoteTotal !== null
        ? { pricing_expected_total: verifiedQuoteTotal }
        : {}),
      // Idempotencia: MISMA referencia en todos los reintentos de esta venta
      // (acuñada al abrir la confirmación). El backend deduplica por uuid, así
      // que un reintento tras un error no crea una factura duplicada.
      offline_reference: saleReferenceRef.current,
      source: 'POS',
      client_id:
        invoiceCreated.client_id === '--' || !invoiceCreated.client_id
          ? null
          : invoiceCreated.client_id,
      invoice_date: format(new Date(), 'yyyy-MM-dd'),
      store_id: storeId!,
      isCredit: finalIsCredit,
      init_payment: finalIsCredit ? invoiceCreated.init_payment : 0,
      is_proforma: sellType === SELL_TYPES.PROFORMA,
      proforma_id: sellType === SELL_TYPES.PROFORMA ? undefined : loadedProformaId,
      invoice_status: sellType === SELL_TYPES.PROFORMA ? 'proforma' : undefined,
      payment_method:
        sellType === SELL_TYPES.PROFORMA ? 'PROFORMA' : finalIsCredit ? 'CREDIT' : paymentMethod,
      payment_metadata: sellType === SELL_TYPES.PROFORMA ? {} : paymentMetadata,
      payment_date: format(dateExp, 'yyyy-MM-dd'),
      seller_id: currentUser.sellerId,
      cash_session_id: sellType === SELL_TYPES.PROFORMA ? null : cashSessionId,
      invoice_note: finalNote,
      products: productsSelected
        .filter((product) => (product.item_type as string) !== 'gift')
        .map((product) => ({
          ...stripAutomaticPricing(product),
          manual_price: product.item_type === 'free' ? undefined : !advancedPricing || !isOnline || hasManualPrice(product),
          price_tier: product.item_type === 'free' ? undefined : advancedPricing && isOnline ? priceTier : 'retail',
          item_type: product.item_type || 'product',
          description: product.item_type === 'free' ? product.description || product.name : null,
          product_id: product.item_type === 'free' ? null : product.product_id,
          inventory_id: product.item_type === 'free' ? null : (product.inventory_id ?? ''),
          cost: product.cost ?? 0
        }))
    };

    if (!isOnline) {
      try {
        await handleOfflineSale(invoice, finalIsCredit);
      } finally {
        setConfirmSaleOpen(false);
        setPendingFormValues(null);
        setIsSubmittingSale(false);
      }
      return;
    }

    try {
      let orderedInvoice;
      if (isEditing) {
        const response = await dispatch(
          replaceInvoice({ id: editingInvoiceId!, billing: invoice as any })
        ).unwrap();
        orderedInvoice = response.invoice?.invoice_details?.length
          ? response.invoice
          : buildInvoiceDetailsFromSelectedProducts(
              response.invoice,
              productsSelected,
              mapVerifiedPricingLines(productsSelected, verifiedQuoteItems)
            );

        toast({
          title: 'Factura editada y reemplazada exitosamente!',
          variant: 'success'
        });

        dispatch(cancelEditingInvoice());
      } else {
        if (submittedDraft) {
          Object.assign(invoice, await shareDraftForCheckout(submittedDraft));
        }
        const response = await dispatch(createBilling(invoice as any)).unwrap();
        orderedInvoice = response.data?.invoice_details?.length
          ? response.data
          : buildInvoiceDetailsFromSelectedProducts(
              response.data,
              productsSelected,
              mapVerifiedPricingLines(productsSelected, verifiedQuoteItems)
            );

        toast({
          title: 'Venta realizada exitosamente!',
          variant: 'success'
        });
      }

      if (submittedDraft) void refreshDrafts();

      clearForm();
      setIsOpenDialogAfterInvoice(true);
      setInvoiceRecentCreated(orderedInvoice);
    } catch (error: unknown) {
      if (import.meta.env.DEV) console.error(error);

      // La red se cayó a mitad del envío: encolar offline. Es seguro aunque el
      // servidor haya alcanzado a recibir el POST, porque la sincronización
      // reutiliza el mismo offline_reference y el backend deduplica.
      if (
        axios.isAxiosError(error) &&
        error.response?.status === 409 &&
        verifiedQuoteTotal !== null
      ) {
        setPricingQuote(null);
        setVerifiedFingerprint(null);
        setQuoteStatus('loading');
        setQuoteRefresh((value) => value + 1);
        toast({
          title: 'La cotización cambió. Revisa el nuevo total antes de cobrar.',
          variant: 'error'
        });
        return;
      }
      if (axios.isAxiosError(error) && !error.response && verifiedQuoteTotal !== null) {
        toast({
          title:
            'Conexión interrumpida; reconéctate para confirmar esta venta sin cambiar su precio.',
          variant: 'error'
        });
        return;
      }
      if (axios.isAxiosError(error) && !error.response && !isEditing && !submittedDraft) {
        await handleOfflineSale(invoice, finalIsCredit);
        return;
      }

      if (axios.isAxiosError(error) && error.response?.data) {
        const { quantity_available, product_name, quantity_requested, message } =
          error.response.data;

        if (quantity_available <= 0) {
          toast({
            title: `No hay stock del producto "${product_name}" y se solicitó ${quantity_requested}`,
            variant: 'error'
          });
        } else if (message) {
          toast({
            title: message,
            variant: 'error'
          });
        } else {
          toast({
            title: isEditing
              ? 'Hubo un error al reemplazar la factura!'
              : 'Hubo un error al realizar la venta!',
            variant: 'error'
          });
        }
      } else {
        toast({
          title: isEditing
            ? 'Hubo un error al reemplazar la factura!'
            : submittedDraft
              ? getDraftErrorMessage(
                  error,
                  'No se pudo confirmar la venta del borrador. Revisa la conexión y vuelve a intentarlo.'
                )
              : 'Hubo un error al realizar la venta!',
          variant: 'error'
        });
      }
    } finally {
      setConfirmSaleOpen(false);
      setPendingFormValues(null);
      setIsSubmittingSale(false);
      confirmedOnlineQuote.current = null;
    }
  };

  const proceedWithCreateClient = async (name: string) => {
    const client = {
      name,
      wholesaler: false,
      stores: [storeId ?? '']
    };

    try {
      const response = await dispatch(addClientFromInvoice(client)).unwrap();
      setValue('client_id', response.id, { shouldValidate: true });
      setValue('client_name', response.name, { shouldValidate: true });
      setIsClientSelected(true);
      return response;
    } catch (error) {
      if (import.meta.env.DEV) console.error(error);
      toast({
        title: 'Error al agregar cliente',
        description: 'No se pudo agregar el cliente. Intente nuevamente.',
        variant: 'error'
      });
      throw error;
    }
  };

  const addNewClient: (name: string) => Promise<any> = async (name: string) => {
    if (!name) return;

    // 1. Validar nombre genérico
    const generic = isGenericClientName(name);

    // 2. Buscar clientes similares
    const matches: Array<{ id: string; name: string }> = [];
    if (!generic) {
      clients.forEach((c) => {
        const sim = checkSimilarity(name, c.name);
        if (sim >= 0.8) {
          matches.push({ id: c.id ?? '', name: c.name ?? '' });
        }
      });
    }

    // Interceptar con el modal si es genérico o hay similitudes
    if (generic || matches.length > 0) {
      setPendingClientName(name);
      setIsGenericName(generic);
      setSimilarClients(matches);
      setCheckClientModalOpen(true);

      return new Promise((resolve, reject) => {
        setResolvePendingClient({ resolve, reject });
      });
    }

    return proceedWithCreateClient(name);
  };

  const handleSelectExisting = (client: { id: string; name: string }) => {
    setValue('client_id', client.id, { shouldValidate: true });
    setValue('client_name', client.name, { shouldValidate: true });
    setIsClientSelected(true);

    if (resolvePendingClient) {
      resolvePendingClient.resolve(client);
    }

    setCheckClientModalOpen(false);
    setResolvePendingClient(null);
    focusElement(productSearchRef.current);
  };

  const handleConfirmNew = async () => {
    if (!pendingClientName) return;

    try {
      const res = await proceedWithCreateClient(pendingClientName);
      if (resolvePendingClient) {
        resolvePendingClient.resolve(res);
      }
    } catch (err) {
      if (resolvePendingClient) {
        resolvePendingClient.reject(err);
      }
    } finally {
      setCheckClientModalOpen(false);
      setResolvePendingClient(null);
    }
  };

  const handleCancelCheck = () => {
    if (resolvePendingClient) {
      resolvePendingClient.reject(new Error('Cancelado por el usuario'));
    }
    setCheckClientModalOpen(false);
    setResolvePendingClient(null);
  };

  useEffect(() => {
    if (!isOpenDialogAfterInvoice) return;

    const handleDialogShortcuts = (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        printDialogButtonRef.current?.click();
      }

      if (event.key.toLowerCase() === 'd') {
        event.preventDefault();
        downloadDialogButtonRef.current?.click();
      }
    };

    window.addEventListener('keydown', handleDialogShortcuts);

    return () => {
      window.removeEventListener('keydown', handleDialogShortcuts);
    };
  }, [isOpenDialogAfterInvoice]);

  // Atajos de Teclado Globales
  useEffect(() => {
    const handleGlobalShortcuts = (event: KeyboardEvent) => {
      if (confirmSaleOpen || checkClientModalOpen) return;

      switch (event.key) {
        case 'F1':
          event.preventDefault();
          productSearchRef.current?.focus();
          productSearchRef.current?.select();
          break;
        case 'F2':
          event.preventDefault();
          clientTriggerRef.current?.click();
          break;
        case 'F3': {
          event.preventDefault();
          let nextType = 'contado';
          if (sellType === 'contado') {
            if (isClientSelected) {
              nextType = 'credito';
            } else if (allowProformas) {
              nextType = 'proforma';
            } else {
              nextType = 'contado';
            }
          } else if (sellType === 'credito') {
            if (allowProformas) {
              nextType = 'proforma';
            } else {
              nextType = 'contado';
            }
          } else {
            nextType = 'contado';
          }
          setSellType(nextType);
          setValue('isCredit', nextType === 'credito', { shouldValidate: true });

          let displayLabel = 'Contado';
          if (nextType === 'credito') displayLabel = 'Crédito';
          if (nextType === 'proforma') displayLabel = 'Proforma';

          toast({
            title: `Venta cambiada a ${displayLabel}`,
            variant: 'success',
            duration: 1500
          });
          break;
        }
        case 'F4':
          event.preventDefault();
          buttonRef.current?.click();
          break;
        case 'F8':
          event.preventDefault();
          handleCancelInvoice();
          toast({
            title: 'Factura limpiada',
            variant: 'default',
            duration: 1500
          });
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => {
      window.removeEventListener('keydown', handleGlobalShortcuts);
    };
  }, [sellType, isClientSelected, setValue, confirmSaleOpen, checkClientModalOpen, allowProformas]);

  // Lector de Código de Barras Global
  useEffect(() => {
    // Un lector de barras envía todos los caracteres en RÁFAGA (casi sin tiempo
    // entre teclas) y termina con Enter. Se acumula SOLO mientras las teclas
    // llegan en ráfaga; cualquier pausa (tipeo humano en un campo, o tras
    // imprimir/cambiar de foco) reinicia el buffer. Antes el buffer se acumulaba
    // para siempre una vez que tenía contenido, así que el nombre del cliente +
    // el producto + el código se concatenaban en un "código" gigante inexistente.
    let buffer = '';
    let lastKeyTime = 0;
    const BURST_GAP_MS = 50;

    const handleBarcodeScan = async (e: KeyboardEvent) => {
      if (e.repeat) return; // ignorar auto-repetición al mantener una tecla

      const currentTime = Date.now();
      const gap = currentTime - lastKeyTime;
      lastKeyTime = currentTime;

      if (e.key === 'Enter') {
        const barcode = buffer.trim();
        const wasBurst = gap < BURST_GAP_MS;
        buffer = '';
        // Solo procesar si el buffer llegó como ráfaga de lector, no tipeo humano.
        if (barcode.length < 3 || !wasBurst) return;

        e.preventDefault();
        e.stopPropagation();

        toast({
          title: `Código leído: ${barcode}`,
          variant: 'default',
          duration: 1200
        });

        try {
          let exactProduct: any = null;
          const isOnline = reduxStore.getState().offlineSlice.isOnline;

          if (!isOnline && storeId) {
            exactProduct = await findByBarcodeOffline(storeId, barcode);
          } else {
            try {
              const response = await getBillingProductsApi({
                search: barcode,
                storeId: storeId || ''
              });
              const items = Array.isArray(response?.data) ? response.data : [];
              exactProduct = items.find(
                (p: any) => p.barcode?.toLowerCase() === barcode.toLowerCase()
              );
            } catch (scanError) {
              // Red caída sin evento offline todavía: responder desde el caché.
              if (axios.isAxiosError(scanError) && !scanError.response && storeId) {
                exactProduct = await findByBarcodeOffline(storeId, barcode);
              } else {
                throw scanError;
              }
            }
          }

          if (exactProduct) {
            dispatch(
              addProductsToBilling({
                ...exactProduct,
                quantity: 1,
                total: exactProduct.price,
                tax: 0,
                grand_total: exactProduct.price,
                discount: 0
              })
            );
            toast({
              title: `${exactProduct.name} agregado`,
              variant: 'success',
              duration: 1500
            });
          } else {
            toast({
              title: `Código "${barcode}" no encontrado.`,
              variant: 'error'
            });
          }
        } catch (err) {
          console.error('Error al escanear código de barra:', err);
        }
        return;
      }

      // Solo caracteres imprimibles de un símbolo.
      if (e.key.length !== 1) return;

      // Dentro de la ráfaga → se acumula; una pausa → empieza de cero (así el
      // tipeo humano nunca se concatena y un buffer sucio se auto-limpia).
      buffer = gap < BURST_GAP_MS ? buffer + e.key : e.key;
    };

    // Al imprimir / cambiar de pestaña / perder el foco, descartar cualquier resto
    // del buffer (evita que lo que quede se pegue a la próxima lectura).
    const resetBuffer = () => {
      buffer = '';
    };

    window.addEventListener('keydown', handleBarcodeScan);
    window.addEventListener('blur', resetBuffer);
    document.addEventListener('visibilitychange', resetBuffer);
    return () => {
      window.removeEventListener('keydown', handleBarcodeScan);
      window.removeEventListener('blur', resetBuffer);
      document.removeEventListener('visibilitychange', resetBuffer);
    };
  }, [storeId, dispatch]);

  return (
    <div className="h-[calc(100dvh-var(--bottom-nav-height))] flex flex-col overflow-hidden w-full select-none bg-background">
      {/* Barra de Navegación Local para Venta */}
      <header className="flex-shrink-0 flex h-14 w-full items-center justify-between border-b bg-card px-3 sm:px-6 shadow-sm z-10">
        {/* Lado Izquierdo: Sucursal */}
        <div className="flex items-center gap-2 max-w-[50%]">
          {stores.length > 1 ? (
            <div className="flex items-center gap-2">
              <Store className="h-5 w-5 text-primary shrink-0" />
              <Select value={store?.id || ''} onValueChange={handleStoreChange}>
                <SelectTrigger className="h-9 w-[130px] sm:w-[180px] bg-transparent border-input focus:ring-1 focus:ring-ring text-sm font-medium">
                  <SelectValue placeholder="Seleccionar Sucursal" />
                </SelectTrigger>
                <SelectContent>
                  {stores.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Store className="h-5 w-5" />
              </div>
              <div className="grid text-left leading-tight">
                <span className="font-semibold text-sm truncate">{store?.name || 'Sucursal'}</span>
                <span className="text-[11px] text-muted-foreground truncate max-w-[200px] md:max-w-xs">
                  {store?.address || 'Punto de Venta'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Lado Central: Titulo */}
        <div className="hidden sm:flex items-center gap-2">
          <span className="text-sm font-black uppercase tracking-wider text-theme_blue">
            Facturación POS
          </span>
        </div>

        {/* Lado Derecho: Usuario / Dropdown */}
        <div className="flex items-center gap-2">
          {allowInvoiceDrafts && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setIsDraftsModalOpen(true);
                void refreshDrafts();
              }}
              className="h-9 px-2.5 text-xs font-semibold gap-1.5 border-border hover:bg-muted shadow-xs">
              <FileText className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden sm:inline">Borradores</span>
              {draftsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-amber-950 text-[10px] font-bold leading-none">
                  {draftsCount}
                </span>
              )}
            </Button>
          )}
          <OfflineStatusBadge />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="flex h-10 gap-2 px-2 hover:bg-accent hover:text-accent-foreground select-none rounded-lg">
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <User className="h-4 w-4" />
                </div>
                <div className="hidden md:grid text-left text-xs leading-none">
                  <span className="font-medium truncate max-w-[100px]">
                    {currentUser.sellerName || 'Vendedor'}
                  </span>
                  <span className="text-[10px] text-muted-foreground truncate">
                    {currentUser.sellerCode ? `Cód: ${currentUser.sellerCode}` : ''}
                  </span>
                </div>
                <ChevronsUpDown className="h-3 w-3 text-muted-foreground shrink-0" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56 mt-1" align="end" sideOffset={4}>
              <DropdownMenuLabel className="font-normal">
                <div className="flex flex-col space-y-1">
                  <p className="text-sm font-semibold leading-none">
                    {currentUser.sellerName || 'Vendedor'}
                  </p>
                  <p className="text-xs leading-none text-muted-foreground">{currentUser.email}</p>
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="cursor-pointer">
                    <PaintRoller className="mr-2 h-4 w-4" />
                    <span>Tema</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem className="cursor-pointer" onClick={() => setTheme('dark')}>
                        <Moon className="mr-2 h-4 w-4" />
                        <span>Oscuro</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="cursor-pointer"
                        onClick={() => setTheme('light')}>
                        <Sun className="mr-2 h-4 w-4" />
                        <span>Claro</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="cursor-pointer"
                        onClick={() => setTheme('system')}>
                        <Laptop2 className="mr-2 h-4 w-4" />
                        <span>Sistema</span>
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuPortal>
                </DropdownMenuSub>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate('/novedades')} className="cursor-pointer">
                <Sparkles className="mr-2 h-4 w-4 text-primary" />
                <span>Novedades</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={handleSellerLogout}
                className="cursor-pointer text-amber-500 focus:text-amber-500">
                <LogOut className="mr-2 h-4 w-4" />
                <span>Cambiar Vendedor</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={handleFullLogout}
                className="cursor-pointer text-destructive focus:text-destructive">
                <LogOut className="mr-2 h-4 w-4" />
                <span>Cerrar Sesión Admin</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Formulario Principal de Facturación */}
      <form
        ref={formRef}
        className="flex-grow min-h-0 flex flex-col gap-3 overflow-hidden p-2 sm:p-3"
        data-sell-type={sellType}
        data-is-editing={isEditing}
        onKeyDown={(e) => handleKeyDown({ event: e, formRef, buttonRef })}
        onSubmit={handleSubmit(onSubmit)}>
        <ProductTable
          sellType={sellType}
          advancedPricing={advancedPricing}
          verifiedTotal={verifiedQuoteTotal}
          verifiedLines={
            quoteReady ? mapVerifiedPricingLines(productsSelected, verifiedQuoteItems) : undefined
          }
          productSearchRef={productSearchRef}
          headerContent={
            <section className="flex-shrink-0 relative rounded-md shadow-xs px-3.5 py-2.5 border mb-0 before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-sale-accent-strong before:rounded-t-md bg-card">
              <div className="flex justify-between items-center pb-2 border-b border-border/60">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-sm sm:text-base font-bold text-foreground">
                    {isEditing
                      ? `Editando Factura #${editingInvoiceNumber}`
                      : activeDraft
                        ? `Borrador: ${activeDraft.reference_name || activeDraft.client_name || 'En curso'}`
                        : 'Nueva Factura'}
                  </h1>
                  {activeDraft && !isEditing && (
                    <span className="text-[10px] bg-amber-500 text-amber-950 font-bold px-2 py-0.5 rounded-full">
                      Borrador activo
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground hidden sm:inline">
                    {isEditing
                      ? '• Modifique los datos y guarde para anular la anterior'
                      : activeDraft
                        ? '• Venta pausada cargada en pantalla'
                        : '• Datos de la transacción'}
                  </span>
                </div>
                {isEditing && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs border-sale-accent text-sale-accent hover:bg-sale-accent-soft px-2.5"
                    onClick={() => {
                      dispatch(cancelEditingInvoice());
                      clearForm();
                      toast({
                        title: 'Edición cancelada',
                        description: 'Se ha regresado al modo de nueva factura.',
                        variant: 'default'
                      });
                    }}>
                    Cancelar Edición
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                <div className="w-full">
                  <Label
                    htmlFor="client_id"
                    className="text-xs font-semibold text-muted-foreground mb-1 block">
                    Agregar Cliente *
                  </Label>

                  <Controller
                    control={control}
                    name="client_id"
                    render={({ field }) => (
                      <SearchSelect
                        id="client_id"
                        triggerRef={clientTriggerRef}
                        items={clients}
                        selectedItem={getValues('client_name')!}
                        onSelect={(client) => {
                          setValue('client_id', client.id);
                          setValue('client_name', client.name);
                          setIsClientSelected(true);
                          setPriceTier(
                            advancedPricing && (client.wholesale_tier_id || client.wholesaler) ? 'wholesale' : 'retail'
                          );
                        }}
                        onAfterSelect={() => focusElement(productSearchRef.current)}
                        placeholder="Seleccionar Cliente"
                        searchPlaceholder="Buscar Cliente"
                        field={field}
                        getCallback={handleSearchClients}
                        addRecord={addNewClient}
                      />
                    )}
                  />
                  {advancedPricing && <div className="mt-2 flex items-center gap-2">
                    <Label
                      htmlFor="price-tier"
                      className="text-[11px] text-muted-foreground whitespace-nowrap">
                      Tarifa
                    </Label>
                    <Select
                      value={priceTier}
                      onValueChange={(value: 'retail' | 'wholesale') => setPriceTier(value)}>
                      <SelectTrigger
                        id="price-tier"
                        className="h-8 text-xs"
                        disabled={!selectedClientId || !isOnline}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="retail">Precio regular</SelectItem>
                        <SelectItem value="wholesale">Precio mayorista</SelectItem>
                      </SelectContent>
                    </Select>
                    {!selectedClientId && (
                      <span className="text-[10px] text-muted-foreground">
                        Selecciona un cliente registrado
                      </span>
                    )}
                  </div>}
                </div>

                <div className="w-full">
                  <Label
                    htmlFor="seller"
                    className="text-xs font-semibold text-muted-foreground mb-1 block">
                    Vendedor
                  </Label>
                  <Input
                    id="seller"
                    readOnly
                    disabled
                    className="h-9 bg-muted/50 font-medium text-xs sm:text-sm"
                    value={currentUser.sellerName || currentUser.email || ''}
                  />
                  <Input type="hidden" {...register('seller_id')} value={currentUser.id || ''} />
                </div>

                <div className="w-full flex flex-col">
                  <Label
                    htmlFor="invoice_note"
                    className="text-xs font-semibold text-muted-foreground mb-1 block">
                    Detalles de la factura (Notas)
                  </Label>
                  <Textarea
                    id="invoice_note"
                    tabIndex={4}
                    placeholder="Ej. Entregar en empaque de regalo, observaciones..."
                    className="h-9 min-h-[36px] max-h-[80px] py-1.5 px-3 text-xs sm:text-sm rounded-md border border-input bg-background shadow-xs transition-all duration-200 placeholder:text-muted-foreground/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sale-accent disabled:cursor-not-allowed disabled:opacity-50 resize-none"
                    {...invoiceNoteField}
                    ref={(node) => {
                      invoiceNoteField.ref(node);
                      invoiceNoteRef.current = node;
                    }}
                  />
                </div>
              </div>
            </section>
          }>
          <div className="border-t pt-2 w-full grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 items-center">
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="submit"
                    tabIndex={-1}
                    ref={buttonRef}
                    disabled={
                      isSubmittingSale ||
                      (advancedPricing && isOnline && productsSelected.some(isBillableProduct) && !quoteReady)
                    }
                    className="hidden lg:inline-flex w-full min-w-0 flex-wrap whitespace-normal bg-sale-accent text-sale-accent-foreground hover:bg-sale-accent/90 gap-x-2 gap-y-1 h-auto min-h-11 px-2 text-base font-black shadow-md border border-border">
                    <span className="min-w-0">{isEditing ? 'Guardar' : 'Realizar venta'}</span>
                    <kbd className="hidden [@media(hover:hover)_and_(pointer:fine)]:inline-flex shrink-0 items-center whitespace-nowrap rounded border border-sale-accent-foreground/30 bg-sale-accent-foreground/10 px-1.5 py-0.5 text-[10px] font-medium leading-none">
                      ⇧ Enter
                    </kbd>
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Atajo: Shift + Enter / Cobrar</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            {allowProformas && (
              <Button
                onClick={() => {
                  setSellType(SELL_TYPES.PROFORMA);
                  setValue('isCredit', false, { shouldValidate: true });
                  buttonRef.current?.click();
                }}
                type="button"
                tabIndex={-1}
                disabled={isSubmittingSale}
                className="w-full min-w-0 h-auto min-h-11 whitespace-normal px-2 text-sm font-bold bg-amber-400 hover:bg-amber-500 text-amber-950 border-0">
                Realizar proforma
              </Button>
            )}

            {allowInvoiceDrafts && (
              <Button
                onClick={() => {
                  if (productsSelected.length === 0) {
                    toast({
                      title: 'No hay productos en el carrito',
                      description: 'Agrega al menos un producto antes de guardar como borrador.',
                      variant: 'error'
                    });
                    return;
                  }
                  setIsSaveDraftModalOpen(true);
                }}
                type="button"
                tabIndex={-1}
                disabled={
                  isSubmittingSale ||
                  isEditing ||
                  (advancedPricing && isOnline && productsSelected.some(isBillableProduct) && !quoteReady)
                }
                variant="outline"
                className="w-full min-w-0 h-auto min-h-11 whitespace-normal px-2 text-sm font-bold border-amber-500/50 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30">
                <Bookmark className="w-4 h-4 mr-1.5 text-amber-500" />
                {activeDraft ? 'Actualizar borrador' : 'Guardar borrador'}
              </Button>
            )}

            <Button
              onClick={handleCancelInvoice}
              type="button"
              tabIndex={-1}
              variant={'outline'}
              className="w-full min-w-0 hover:bg-secondary hover:text-primary hover:border h-auto min-h-11 whitespace-normal px-2 text-sm font-bold border-2">
              Cancelar factura
            </Button>
          </div>
        </ProductTable>
        {!advancedPricing && needsReprice && <p className="text-xs text-destructive">Este documento contiene precios avanzados. Habilitá la configuración o volvé a agregar los productos.</p>}
        {advancedPricing && isOnline && productsSelected.some(isBillableProduct) && (
          <section
            aria-live="polite"
            className="rounded-md border px-3 py-2 text-xs bg-card flex-shrink-0">
            {savedWholesaleNeedsRetail && (
              <p className="text-destructive">
                Para usar precio regular, elimina los productos guardados con tarifa mayorista y
                agrégalos de nuevo desde el catálogo.
              </p>
            )}
            {quoteStatus === 'loading' && (
              <p className="text-muted-foreground">Verificando precio, descuentos y regalos…</p>
            )}
            {quoteStatus === 'error' && (
              <div className="flex items-center justify-between gap-2">
                <p className="text-destructive">{quoteError}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setQuoteRefresh((value) => value + 1)}>
                  Reintentar
                </Button>
              </div>
            )}
            {quoteReady && (
              <div className="space-y-1">
                <div className="flex justify-between gap-3 font-semibold">
                  <span>
                    {priceTier === 'wholesale'
                      ? 'Cotización mayorista verificada'
                      : 'Cotización verificada'}
                  </span>
                  <span>C$ {(verifiedQuoteTotal ?? 0).toFixed(2)}</span>
                </div>
                <div className="max-h-28 overflow-y-auto divide-y divide-border/60">
                  {verifiedQuoteItems.map((item, index) => (
                    <div
                      key={`${item.product_id || 'free'}-${index}`}
                      className="flex items-start justify-between gap-3 py-1">
                      <span
                        className={
                          item.item_type === 'gift'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-muted-foreground'
                        }>
                        {item.item_type === 'gift' ? '🎁 Regalo · ' : ''}
                        {item.product_name ||
                          item.name ||
                          (item.item_type === 'gift' ? 'Producto promocional' : 'Producto')}{' '}
                        × {item.quantity} · C$ {Number(item.price || 0).toFixed(2)} c/u
                        {Number(item.discount || 0) > 0 && (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {' '}
                            · −C$ {Number(item.discount).toFixed(2)}
                            {item.promotion_id ? ' promo' : ''}
                          </span>
                        )}
                      </span>
                      <span className="font-medium whitespace-nowrap">
                        C$ {Number(item.grand_total ?? item.total ?? 0).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
                {priceTier === 'wholesale' && (
                  <p className="text-muted-foreground">
                    La tarifa mayorista solo se confirma para el cliente registrado seleccionado.
                  </p>
                )}
              </div>
            )}
          </section>
        )}
        {!isOnline && productsSelected.length > 0 && (
          <p
            role="status"
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            Sin conexión: no se pueden verificar promociones ni precios mayoristas. La venta queda
            en cola con precio regular y el servidor puede recalcularla al sincronizar.
          </p>
        )}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t pt-2 lg:hidden">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Total</p>
            <strong className="tabular-nums">
              C$ {Number(verifiedQuoteTotal ?? invoiceCreated.grand_total ?? 0).toFixed(2)}
            </strong>
          </div>
          <Button
            type="button"
            className="min-h-11 bg-sale-accent text-sale-accent-foreground"
            disabled={
              isSubmittingSale ||
              (advancedPricing && isOnline && productsSelected.some(isBillableProduct) && !quoteReady)
            }
            onClick={() => buttonRef.current?.click()}>
            {isEditing ? 'Guardar' : 'Cobrar'}
          </Button>
        </div>
      </form>

      <ConfirmSaleModal
        open={
          confirmSaleOpen && (!advancedPricing || !isOnline || !productsSelected.some(isBillableProduct) || quoteReady)
        }
        sellType={sellType}
        clientName={getValues('client_name') ?? ''}
        total={verifiedQuoteTotal ?? invoiceCreated.grand_total ?? 0}
        expirationDate={
          sellType === SELL_TYPES.CREDITO && pendingFormValues?.invoice_expiration
            ? format(new Date(pendingFormValues.invoice_expiration), "d 'de' MMMM, yyyy", {
                locale: es
              })
            : undefined
        }
        isSubmitting={isSubmittingSale}
        onCancel={() => {
          if (isSubmittingSale) return;
          setConfirmSaleOpen(false);
          setPendingFormValues(null);
          confirmedOnlineQuote.current = null;
        }}
        onConfirm={handleConfirmedSubmit}
      />

      <CheckClientModal
        open={checkClientModalOpen}
        newClientName={pendingClientName}
        similarClients={similarClients}
        isGeneric={isGenericName}
        onCancel={handleCancelCheck}
        onSelectExisting={handleSelectExisting}
        onConfirmNew={handleConfirmNew}
      />

      {allowInvoiceDrafts && (
        <DraftsModal
          open={isDraftsModalOpen}
          onOpenChange={setIsDraftsModalOpen}
          drafts={drafts}
          hasLoadError={draftsError}
          activeDraftId={activeDraft?.id}
          onContinueDraft={(draft) => setSearchParams({ draft_id: draft.id })}
          onInvoiceDraft={(draft) => setSearchParams({ draft_id: draft.id, action: 'checkout' })}
          onDeleteDraft={async (id) => {
            try {
              await deleteDraft(id);
              if (activeDraftRef.current?.id === id) {
                setActiveDraft(null);
                activeDraftRef.current = null;
              }
              toast({ title: 'Borrador eliminado', variant: 'default' });
            } catch (error) {
              toast({
                title: getDraftErrorMessage(error, 'No se pudo eliminar el borrador.'),
                variant: 'error'
              });
            }
          }}
        />
      )}

      {allowInvoiceDrafts && (
        <SaveDraftModal
          open={isSaveDraftModalOpen}
          onCancel={() => {
            if (!draftSaveInProgress.current) setIsSaveDraftModalOpen(false);
          }}
          onSave={handleSaveDraft}
          clientName={getValues('client_name') || 'EVENTUAL'}
          totalItems={productsSelected.reduce((acc, p) => acc + (p.quantity || 0), 0)}
          grandTotal={
            verifiedQuoteTotal ?? productsSelected.reduce((acc, p) => acc + (p.grand_total || 0), 0)
          }
          initialReference={activeDraft?.reference_name || ''}
          isExistingDraft={!!activeDraft}
          isSaving={isSavingDraft}
        />
      )}

      <AlertDialog open={isPriceDialogOpen} onOpenChange={setIsPriceDialogOpen}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Cambios de precio detectados</AlertDialogTitle>
            <AlertDialogDescription>
              Se encontraron diferencias entre los precios de la cotización y las tarifas actuales
              del inventario. ¿Cómo deseas proceder?
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="my-4 max-h-40 overflow-y-auto border rounded p-2 text-sm">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b">
                  <th className="pb-1 font-semibold">Producto</th>
                  <th className="pb-1 font-semibold text-right">Precio Proforma</th>
                  <th className="pb-1 font-semibold text-right">Precio Actual</th>
                </tr>
              </thead>
              <tbody>
                {priceDiscrepancies.map((disc, idx) => (
                  <tr key={idx} className="border-b last:border-0">
                    <td className="py-2">{disc.detail.product_name}</td>
                    <td className="py-2 text-right text-muted-foreground">
                      C$ {parseFloat(disc.detail.price).toFixed(2)}
                    </td>
                    <td className="py-2 text-right font-medium text-emerald-600">
                      C$ {disc.currentPrice.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <AlertDialogFooter className="flex gap-2">
            <AlertDialogCancel onClick={() => handleResolvePrices(false)}>
              Respetar Cotización
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => handleResolvePrices(true)}
              className="bg-theme_blue hover:bg-theme_blue/90">
              Actualizar Precios
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={isOpenDialogAfterInvoice}
        onOpenChange={(open) => {
          setIsOpenDialogAfterInvoice(open);

          if (!open) {
            handlePostSaleDecision();
          }
        }}>
        <AlertDialogContent
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            focusElement(printDialogButtonRef.current);
          }}>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-center">¿Que deseas hacer?</AlertDialogTitle>
          </AlertDialogHeader>
          <p className="text-sm text-center text-muted-foreground">
            `Enter` imprime, `D` descarga el PDF y `Esc` cierra esta ventana.
          </p>
          <AlertDialogFooter className="sm:justify-center sm:gap-2">
            {invoiceRecentCreated && (
              <ActionButtons
                invoice={invoiceRecentCreated}
                printButtonRef={printDialogButtonRef}
                downloadButtonRef={downloadDialogButtonRef}
              />
            )}
            <AlertDialogCancel>Nada</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Barra de atajos flotante al final (solo desktop: los atajos de teclado
          no aplican con dedos y en móvil pisaban la navegación inferior). */}
      <div className="shrink-0 bg-background/95 backdrop-blur border-t py-2 px-4 hidden xl:flex flex-wrap justify-center gap-x-6 gap-y-1.5 text-[11px] text-muted-foreground select-none z-40 shadow-lg">
        <div className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border text-[9px] font-extrabold shadow-sm">
            F1
          </kbd>
          <span>Buscar Producto</span>
        </div>
        <div className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border text-[9px] font-extrabold shadow-sm">
            F2
          </kbd>
          <span>Seleccionar Cliente</span>
        </div>
        <div className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border text-[9px] font-extrabold shadow-sm">
            F3
          </kbd>
          <span>Contado / Crédito / Proforma</span>
        </div>
        <div className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border text-[9px] font-extrabold shadow-sm">
            F4
          </kbd>
          <span>Pagar (Cobrar)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-muted border border-border text-[9px] font-extrabold shadow-sm">
            F8
          </kbd>
          <span>Limpiar Pantalla</span>
        </div>
        <div className="h-4 w-px bg-border hidden md:block" />
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-[10px] font-medium">Lectora Activa</span>
        </div>
      </div>
    </div>
  );
};

export default Billing;
