import { CornerDownLeft, Loader2Icon, Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ChangeEvent, KeyboardEvent, RefObject, useEffect, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { IInvoiceProduct } from '@diplebill/core';
import { addProductsToBilling } from '../slices/billingSlice';
import { getBillingProductsApi } from '../services/billingApi';
import { searchByBarcodeOffline, searchProductsOffline, searchExactScannerOffline } from '@/modules/offline/productSearch';
import { store } from '@/store/store';
import axios from 'axios';
import { useToast } from '@/components/hooks/use-toast';
import { isIPad } from '@/helpers/isIPad';
import CameraBarcodeScanner from './CameraBarcodeScanner';
import { formatQuantity } from '../helpers';
import { BarcodeScanQueue, exactScanMatches, isNumericBarcode, isValidGtin } from '../helpers/barcodeScan';

interface ISearchInputProps {
  tabIndex?: number;
  placeholder: string;
  inputRef?: RefObject<HTMLInputElement>;
  onProductAdded?: (productId: string) => void;
  onScanPendingChange?: (pending:number)=>void;
  scannerBlocked?:boolean;
  scanResetKey?:number;
}

export default function CustomSearchInputSuggetions({
  tabIndex,
  placeholder,
  inputRef,
  onProductAdded,
  onScanPendingChange,
  scannerBlocked=false,
  scanResetKey=0
}: ISearchInputProps) {
  const { toast } = useToast();
  const storeId =
    useAppSelector((state) => state.storeSlice.store?.id) ||
    localStorage.getItem('currentStoreId') ||
    undefined;

  const dispatch = useAppDispatch();
  const resultsListRef = useRef<HTMLUListElement | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [results, setResults] = useState<IInvoiceProduct[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searchByBarcode, setSearchByBarcode] = useState(false);
  const [showCamera] = useState(() => isIPad());
  const [scanSequence, setScanSequence] = useState(0);
  const [scannerMode,setScannerMode]=useState(true);
  const [pendingScans,setPendingScans]=useState(0);
  const [scanStatus,setScanStatus]=useState('');
  const [ambiguous,setAmbiguous]=useState<{code:string;products:IInvoiceProduct[]}|null>(null);
  const pendingChoice=useRef<((value:IInvoiceProduct|null)=>void)|null>(null);
  const latest=useRef({storeId,scanResetKey,scannerBlocked,onScanPendingChange,scannerMode});
  latest.current={storeId,scanResetKey,scannerBlocked,onScanPendingChange,scannerMode};
  const queue=useRef<BarcodeScanQueue|null>(null);
  if(!queue.current)queue.current=new BarcodeScanQueue(n=>{setPendingScans(n);latest.current.onScanPendingChange?.(n)});
  const idleTimer=useRef<number|null>(null);
  const burst=useRef({last:0,count:0});
  const globalBurst=useRef({last:0,buffer:''});
  const cancelTimer=()=>{if(idleTimer.current!==null){window.clearTimeout(idleTimer.current);idleTimer.current=null}};
  const resolveChoice=(p:IInvoiceProduct|null)=>{const resolve=pendingChoice.current;pendingChoice.current=null;setAmbiguous(null);resolve?.(p);inputRef?.current?.focus()};
  useEffect(()=>{
    queue.current?.cancel();
    resolveChoice(null);cancelTimer();burst.current={last:0,count:0};globalBurst.current={last:0,buffer:''};
    setSearchTerm('');setResults([]);setScanStatus('');
    return()=>{
      const resolve=pendingChoice.current;pendingChoice.current=null;resolve?.(null);queue.current?.cancel();cancelTimer();
    };
  },[storeId,scanResetKey]);
  useEffect(()=>{
    if(!scannerBlocked&&scannerMode){const t=window.setTimeout(()=>inputRef?.current?.focus(),0);return()=>window.clearTimeout(t)}
  },[scannerBlocked,scannerMode,scanResetKey]);
  const noPrice=(product:IInvoiceProduct)=>product.price===null||product.price===undefined||String(product.price)===''||!Number.isFinite(Number(product.price))||Number(product.price)<0;
  const enqueueScan=(raw:string)=>{
    const code=raw.trim();const ctx={...latest.current};
    if(!code||!ctx.storeId||ctx.scannerBlocked||!ctx.scannerMode)return;
    cancelTimer();
    setSearchTerm('');setResults([]);setActiveIndex(-1);setSearchByBarcode(false);
    inputRef?.current?.focus();
    void queue.current?.enqueue(code,async(code,isCurrent)=>{
      const stillCurrent=()=>isCurrent()&&latest.current.storeId===ctx.storeId&&latest.current.scanResetKey===ctx.scanResetKey;
      try{
        let matches:IInvoiceProduct[]=[];
        const storeKey=ctx.storeId!;
        if(!store.getState().offlineSlice.isOnline)matches=await searchExactScannerOffline(storeKey,code);
        else{
          try{
            const res=await getBillingProductsApi({search:code,search_by:'barcode',storeId:storeKey});
            const items=Array.isArray(res?.data)?res.data:[];
            matches=exactScanMatches(items,code);
            if(!matches.length){
              const sku=await getBillingProductsApi({search:code,search_by:'sku',storeId:storeKey});
              matches=exactScanMatches(Array.isArray(sku?.data)?sku.data:[],code);
            }
          }catch(e){if(axios.isAxiosError(e)&&!e.response)matches=await searchExactScannerOffline(storeKey,code);else throw e}
        }
        if(!stillCurrent())return;
        if(!matches.length){setScanStatus('No encontrado: '+code);toast({title:'Código no encontrado: '+code,variant:'error'});return}
        const product=matches.length===1?matches[0]:await new Promise<IInvoiceProduct|null>(resolve=>{pendingChoice.current=resolve;setAmbiguous({code,products:matches})});
        if(!stillCurrent()||!product)return;
        if(noPrice(product)){setScanStatus('Producto sin precio: '+product.name);toast({title:'Producto sin precio válido: '+product.name,variant:'error'});return}
        if((product as IInvoiceProduct & {product_usage?:string}).product_usage==='supply'){setScanStatus('Insumo no vendible');return}
        const price=Number(product.price);
        dispatch(addProductsToBilling({...product,price,quantity:1,total:price,tax:0,grand_total:price,discount:0}));
        setScanStatus('Agregado: '+product.name+' · +1 unidad');
        if(!latest.current.scannerBlocked&&document.activeElement===inputRef?.current)inputRef?.current?.focus();
      }catch(e){if(stillCurrent()){setScanStatus('Error leyendo '+code);toast({title:'No se pudo leer '+code,variant:'error'})}}
    });
  };
  // Global capture only when the cashier is NOT editing an input or in a dialog.
  // Scans in the search input are handled by its own Enter/Tab logic below.
  const enqueueRef=useRef(enqueueScan);enqueueRef.current=enqueueScan;
  useEffect(()=>{
    const reset=()=>{globalBurst.current={last:0,buffer:''}};
    const key=(e:globalThis.KeyboardEvent)=>{
      const current=latest.current;
      const target=e.target instanceof HTMLElement?e.target:null;
      if(!current.scannerMode||current.scannerBlocked||e.repeat||e.ctrlKey||e.metaKey||e.altKey||target?.closest('input,textarea,select,[contenteditable=true],[role=dialog],[role=alertdialog]')||document.querySelector('[role=dialog][data-state=open],[role=alertdialog][data-state=open]')){reset();return}
      const now=performance.now(),gap=now-globalBurst.current.last;
      if(e.key==='Enter'||e.key==='Tab'){
        const code=globalBurst.current.buffer;reset();
        if(code.length>=3&&gap<100){e.preventDefault();e.stopPropagation();enqueueRef.current(code)}
        return;
      }
      if(e.key.length!==1){reset();return}
      globalBurst.current={last:now,buffer:gap<80?globalBurst.current.buffer+e.key:e.key};
    };
    window.addEventListener('keydown',key,true);window.addEventListener('blur',reset);document.addEventListener('visibilitychange',reset);
    return()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('blur',reset);document.removeEventListener('visibilitychange',reset)}
  },[]);


  const addProductToInvoice = (product: IInvoiceProduct) => {
    const cleanPrice = product.price ? parseFloat(product.price.toString()) : 0;
    dispatch(
      addProductsToBilling({
        ...product,
        price: cleanPrice,
        quantity: 1,
        total: cleanPrice,
        tax: 0,
        grand_total: cleanPrice,
        discount: 0
      })
    );

    onProductAdded?.(product.id);
    setSearchTerm('');
    setResults([]);
    setActiveIndex(-1);
  };

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setSearchByBarcode(false);
    setSearchTerm(value);
    setActiveIndex(-1);
    cancelTimer();
    if(scannerMode&&!scannerBlocked&&burst.current.count>=3&&isValidGtin(value.trim()))idleTimer.current=window.setTimeout(()=>enqueueRef.current(value),140);
  };

  const handleClearSearch = () => {
    cancelTimer();
    setSearchByBarcode(false);
    setSearchTerm('');
    setResults([]);
    setActiveIndex(-1);
    inputRef?.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const time=performance.now(),gap=time-burst.current.last;
    const fast=burst.current.count>=3&&gap<100;
    if(event.key.length===1&&!event.ctrlKey&&!event.metaKey&&!event.altKey){burst.current={last:time,count:gap<80?burst.current.count+1:1};}
    if (event.key === 'ArrowDown') {
      cancelTimer();burst.current={last:0,count:0};
      event.preventDefault();event.stopPropagation();
      setActiveIndex((prevIndex) => (prevIndex < results.length - 1 ? prevIndex + 1 : prevIndex));
    } else if (event.key === 'ArrowUp') {
      cancelTimer();burst.current={last:0,count:0};
      event.preventDefault();event.stopPropagation();
      setActiveIndex((prevIndex) => (prevIndex > 0 ? prevIndex - 1 : -1));
    } else if (event.key === 'Enter'||(event.key==='Tab'&&fast&&scannerMode&&!event.shiftKey)) {
      if (event.shiftKey) return;
      cancelTimer();burst.current={last:0,count:0};
      event.preventDefault();event.stopPropagation();
      const raw=event.currentTarget.value.trim(),normalized=raw.toLowerCase();
      const codeMatch=exactScanMatches(results,raw);
      if(scannerMode&&!scannerBlocked&&activeIndex<0&&(fast||isNumericBarcode(raw)||codeMatch.length>0||(!results.length&&/[0-9]/.test(raw)&&!raw.includes(' ')))){
        enqueueScan(raw);return;
      }
      if(isLoading)return; // Never select stale or incomplete asynchronous search results.
      const exactMatch=results.find(product=>product.name.toLowerCase()===normalized||product.sku?.toLowerCase()===normalized||product.barcode?.toLowerCase()===normalized);
      const product=exactMatch??(activeIndex>=0?results[activeIndex]:undefined)??results[0];
      if(product){if(noPrice(product)){toast({title:'El producto no tiene precio válido.',variant:'error'});return}addProductToInvoice(product)}
    } else if (event.key === 'Escape') {
      cancelTimer();burst.current={last:0,count:0};
      event.preventDefault();event.stopPropagation();setResults([]);setActiveIndex(-1);
    }
  };

  const handleResultClick = (product: IInvoiceProduct) => {
    const hasNoPrice =
      product.price === null ||
      product.price === undefined ||
      String(product.price) === '' ||
      isNaN(Number(product.price));
    if (hasNoPrice) {
      toast({
        title: `El producto "${product.name}" no tiene precio configurado en el inventario "${product.inventory_name}" y no se puede facturar.`,
        variant: 'error'
      });
      return;
    }
    addProductToInvoice(product);
  };

  useEffect(() => {
    const value = searchTerm.trim();
    if (value.length < (searchByBarcode ? 1 : 2)) {
      setResults([]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setResults([]);
    setIsLoading(true);

    const updateResults = (items: IInvoiceProduct[]) => {
      if (cancelled) return;
      const matches = searchByBarcode
        ? items.filter((item) => item.barcode?.toLowerCase() === value.toLowerCase())
        : items;
      setResults(matches);
    };

    const fetchProducts = async () => {
      const searchOffline = searchByBarcode ? searchByBarcodeOffline : searchProductsOffline;
      try {
        if (!store.getState().offlineSlice.isOnline && storeId) {
          updateResults(await searchOffline(storeId, value));
          return;
        }
        try {
          const fields = searchByBarcode ? ['barcode'] : ['name', 'sku'];
          const responses = await Promise.all(
            fields.map((search_by) =>
              getBillingProductsApi({ search: value, storeId: storeId || '', search_by })
            )
          );
          const items: IInvoiceProduct[] = responses.flatMap((response) =>
            Array.isArray(response?.data) ? response.data : []
          );
          updateResults(
            Array.from(new Map(items.map((item) => [item.id || item.product_id, item])).values())
          );
        } catch (error) {
          if (axios.isAxiosError(error) && !error.response && storeId) {
            updateResults(await searchOffline(storeId, value));
          } else {
            throw error;
          }
        }
      } catch (error) {
        if (!cancelled) {
          if (import.meta.env.DEV) console.error('Error fetching products:', error);
          setResults([]);
          toast({ title: 'No se pudo buscar el producto. Inténtalo de nuevo.', variant: 'error' });
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    const timer = window.setTimeout(() => void fetchProducts(), searchByBarcode ? 0 : 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchTerm, storeId, searchByBarcode, scanSequence, toast]);

  useEffect(() => {
    if (activeIndex < 0 || !resultsListRef.current) return;

    const activeItem = resultsListRef.current.querySelector<HTMLElement>(
      `[data-result-index="${activeIndex}"]`
    );

    activeItem?.scrollIntoView({
      block: 'nearest'
    });
  }, [activeIndex]);

  const shouldShowResults = searchTerm.trim().length >= (searchByBarcode ? 1 : 2);
  const noResults = !isLoading && shouldShowResults && results.length === 0;
  const hasVisibleResults = results.length > 0 && !isLoading;

  return (
    <div className="relative w-full">
      <div className="flex items-center gap-2 mb-1">
        <button type="button" aria-pressed={scannerMode} className="rounded border px-2 py-1 text-[11px] font-semibold" onClick={()=>{cancelTimer();setScannerMode(v=>!v);if(!scannerMode)inputRef?.current?.focus()}}>{scannerMode?'Lector rápido: activo':'Lector rápido: desactivado'}</button>
        {pendingScans>0&&<span role="status" className="text-xs text-muted-foreground">{pendingScans} lectura(s) en proceso</span>}
      </div>
      {scanStatus&&<p role="status" className="text-xs text-muted-foreground mb-1">{scanStatus}</p>}
      {ambiguous&&<div className="rounded-md border p-2 mb-2 bg-popover" role="group" aria-label="Elegir almacén del código escaneado"><p className="text-xs font-medium">Código {ambiguous.code}: elegí el almacén antes de continuar.</p>{ambiguous.products.map(p=><button type="button" key={p.id||p.inventory_id} className="block w-full rounded border text-left px-2 py-1 mt-1 text-sm" onClick={()=>resolveChoice(p)}>{p.name} · {p.inventory_name} · {p.quantity} un.</button>)}<button type="button" className="text-xs underline mt-1" onClick={()=>resolveChoice(null)}>Omitir esta lectura</button></div>}
      <div className="flex flex-col group">
        <div className="w-full relative flex items-center rounded-lg border-2 border-border/80 bg-background shadow-xs hover:border-muted-foreground/40 focus-within:border-sale-accent focus-within:ring-2 focus-within:ring-sale-accent/15 transition-all duration-200">
          <div className="pl-3 pr-1 flex items-center pointer-events-none text-muted-foreground group-focus-within:text-sale-accent transition-colors">
            <Search className="w-4 h-4 shrink-0" />
          </div>

          <Input
            ref={inputRef}
            tabIndex={tabIndex}
            id="product-search"
            type="text"
            placeholder={placeholder}
            value={searchTerm}
            onChange={handleSearchChange}
            onKeyDown={handleKeyDown}
            autoComplete="off"
            aria-controls="search-results"
            aria-expanded={results.length > 0}
            data-enter-behavior="native"
            className="min-w-0 h-9 sm:h-9.5 border-0 bg-transparent px-2 text-xs sm:text-sm text-foreground font-medium placeholder:text-muted-foreground/60 focus-visible:ring-0 focus-visible:ring-offset-0"
          />

          <div className="flex items-center gap-1.5 pr-2.5 shrink-0">
            {isLoading && (
              <Loader2Icon className="animate-spin w-3.5 h-3.5 text-sale-accent shrink-0" />
            )}

            {searchTerm && !isLoading && (
              <button
                type="button"
                tabIndex={-1}
                onClick={handleClearSearch}
                className="h-5 w-5 rounded-full hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors"
                title="Limpiar búsqueda">
                <X className="w-3 h-3" />
              </button>
            )}

            {showCamera ? (
              <CameraBarcodeScanner
                onDetected={(barcode) => {
                  setSearchByBarcode(true);
                  setSearchTerm(barcode);
                  setActiveIndex(-1);
                  setResults([]);
                  setIsLoading(true);
                  setScanSequence((value) => value + 1);
                }}
              />
            ) : (
              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.2 text-[10px] font-mono font-bold text-muted-foreground bg-muted/80 border border-border rounded shadow-xs select-none">
                F1
              </kbd>
            )}
          </div>
        </div>

        {shouldShowResults && (
          <div
            id="search-results"
            className="absolute z-50 w-full mt-2 bg-popover text-popover-foreground border border-border/80 rounded-xl shadow-2xl overflow-hidden top-full animate-in fade-in-0 zoom-in-95 duration-100">
            {isLoading && (
              <div className="py-6 flex flex-col items-center justify-center gap-2 text-muted-foreground">
                <Loader2Icon className="animate-spin w-6 h-6 text-sale-accent" />
                <span className="text-xs font-medium">Buscando productos...</span>
              </div>
            )}

            {noResults && (
              <div className="py-6 px-4 text-center">
                <p className="font-semibold text-sm text-foreground">No se encontraron productos</p>
                <p className="text-xs text-muted-foreground mt-1">
                  No hay coincidencias para{' '}
                  <strong className="text-foreground">&quot;{searchTerm}&quot;</strong>
                </p>
              </div>
            )}

            {hasVisibleResults && (
              <>
                <div className="px-3.5 py-2 border-b bg-muted/40 flex items-center justify-between text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  <span>Resultados ({results.length})</span>
                  <span>Stock / Precio</span>
                </div>

                <ul
                  ref={resultsListRef}
                  role="listbox"
                  aria-labelledby="suggestions-label"
                  className="p-1.5 max-h-72 overflow-y-auto divide-y divide-border/40
                    [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-muted/30 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30">
                  {results.map((product, index) => {
                    const hasNoPrice =
                      product.price === null ||
                      product.price === undefined ||
                      String(product.price) === '' ||
                      isNaN(Number(product.price));
                    const isSelected = index === activeIndex;

                    return (
                      <li
                        key={product.id}
                        id={`search-result-${product.id}`}
                        data-result-index={index}
                        role="option"
                        aria-selected={isSelected}
                        className={`p-2.5 sm:p-3 rounded-lg flex items-center justify-between gap-3 transition-colors duration-150 select-none ${
                          hasNoPrice
                            ? 'opacity-60 cursor-not-allowed bg-transparent'
                            : isSelected
                              ? 'bg-sale-accent/10 border-l-4 border-sale-accent pl-2 text-foreground font-medium cursor-pointer'
                              : 'hover:bg-muted/60 text-foreground cursor-pointer'
                        }`}
                        onClick={() => handleResultClick(product)}>
                        <div className="flex flex-col min-w-0 pr-2">
                          <span className="text-sm font-bold truncate">{product.name}</span>
                          <div className="flex items-center gap-2 mt-0.5 text-xs text-muted-foreground">
                            {product.sku && (
                              <span className="font-mono bg-muted px-1.5 py-0.2 rounded text-[11px]">
                                {product.sku}
                              </span>
                            )}
                            <span className="truncate text-[11px]">{product.inventory_name}</span>
                          </div>
                        </div>

                        <div className="flex flex-col items-end shrink-0 gap-1">
                          {hasNoPrice ? (
                            <span className="text-[10px] bg-destructive/15 text-destructive border border-destructive/20 px-1.5 py-0.5 rounded font-bold">
                              Sin Precio
                            </span>
                          ) : (
                            <span className="text-sm font-extrabold text-sale-accent font-mono">
                              ${parseFloat(product.price?.toString() || '0').toFixed(2)}
                            </span>
                          )}

                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full font-semibold border ${
                              Number(product.quantity ?? 0) <= 0
                                ? 'bg-destructive/10 text-destructive border-destructive/20'
                                : 'bg-primary/10 text-primary border-primary/20'
                            }`}>
                            {Number(product.quantity ?? 0) <= 0
                              ? 'Agotado (0)'
                              : `Stock: ${formatQuantity(product.quantity)}`}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                <div className="px-3 py-1.5 border-t bg-muted/30 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <kbd className="px-1 py-0.5 bg-background border rounded font-mono text-[10px]">
                      ↑↓
                    </kbd>
                    Navegar
                  </span>
                  <span className="flex items-center gap-1">
                    <kbd className="px-1.5 py-0.5 bg-background border rounded font-mono text-[10px] flex items-center gap-0.5">
                      <CornerDownLeft className="w-2.5 h-2.5" /> Enter
                    </kbd>
                    Agregar a venta
                  </span>
                  <span className="flex items-center gap-1">
                    <kbd className="px-1 py-0.5 bg-background border rounded font-mono text-[10px]">
                      Esc
                    </kbd>
                    Cerrar
                  </span>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
