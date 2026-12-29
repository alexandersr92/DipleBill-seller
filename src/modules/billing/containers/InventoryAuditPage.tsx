import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppSelector } from '@/store/hooks';
import { db } from '@/modules/offline/db';
import axiosInstance from '@/helpers/axiosInstance';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ReactNode } from 'react';
import { exactScanMatches, isValidGtin } from '../helpers/barcodeScan';
const Card=({children}:{children:ReactNode})=><section className="rounded-lg border bg-background shadow-sm">{children}</section>;
const CardContent=({children,className}:{children:ReactNode;className?:string})=><div className={className}>{children}</div>;

type Summary={expected:number;counted:number;pending:number;correct:number;incorrect:number};
type Match={id:string;product_name:string;sku?:string;barcode?:string;quantity:number;price:number;already_counted:boolean};
type Row={id:string;product_name:string;sku?:string;barcode?:string;expected_quantity:number;actual_quantity:number;expected_price:number|string;actual_price:number|string;counted_at:string;sold_after_count?:number;movement_delta?:number;adjusted_quantity?:number;quantity_conflict?:boolean};
type Page<T>={data:T[];last_page:number;current_page:number;total:number};
type Audit={id:string;name:string;started_at:string;summary:Summary;records:Page<Row>};
const money=(n:number|string)=>Number(n).toLocaleString('es-NI',{minimumFractionDigits:2,maximumFractionDigits:2});
const date=(v:string)=>new Date(v.replace(' ','T')+(v.includes('Z')||v.includes('+')?'':'Z')).toLocaleString('es-NI',{timeZone:'America/Managua'});
const errorText=(e:unknown)=>{const x=e as {code?:string;response?:{data?:{message?:string}}};return x?.response?.data?.message||(x?.code==='ECONNABORTED'?'La conexión tardó demasiado. Actualizá el inventario para comprobar si se guardó el registro.':'No se pudo completar. Revisá tu conexión.');};

export default function InventoryAuditPage(){
 const navigate=useNavigate();
 const user=useAppSelector(s=>s.userSlice);
 const store=useAppSelector(s=>s.storeSlice.store);
 const online=useAppSelector(s=>s.offlineSlice.isOnline);
 const storeId=store?.id||localStorage.getItem('currentStoreId')||'';
 const sellerId=user.sellerId||'';
 const currency=store?.store_currency==='USD'?'$':'C$';
 const [token,setToken]=useState('');
 const [pin,setPin]=useState('');
 const [audit,setAudit]=useState<Audit|null>(null);
 const [page,setPage]=useState(1);
 const [q,setQ]=useState('');
 const searchRef=useRef<HTMLInputElement>(null);
 const busySearch=useRef(false);
 const saving=useRef(false);
 const idleTimer=useRef<number|null>(null);
 const burst=useRef({last:0,count:0});
 const cancelIdle=()=>{if(idleTimer.current!==null){window.clearTimeout(idleTimer.current);idleTimer.current=null}};
 const scanCandidate=(v:string)=>isValidGtin(v)||(/^[a-z0-9._-]{5,}$/i.test(v)&&/\d/.test(v));
 const [matches,setMatches]=useState<Match[]>([]);
 const [selected,setSelected]=useState<Match|null>(null);
 const [qtyCorrect,setQtyCorrect]=useState<boolean|null>(null);
 const [priceCorrect,setPriceCorrect]=useState<boolean|null>(null);
 const [qty,setQty]=useState('');
 const [price,setPrice]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [pendingSales,setPendingSales]=useState(0);
 const [done,setDone]=useState(false);const finishing=useRef(false);
 const header=useCallback(()=>({'X-Inventory-Audit-Token':token}),[token]);
 const load=useCallback(async()=>{
   if(!token||!online||done||finishing.current)return;
   try{
     const response=await axiosInstance.get('/v1/inventory-audits/seller/session',{timeout:12000,headers:header(),params:{page}});
     setAudit(response.data.data);
   }catch(e){
     const status=(e as {response?:{status?:number}})?.response?.status;
     if(finishing.current)return;setError(errorText(e)); if(status===403){setToken('');setAudit(null);} if(status===404)setAudit(null);
   }
 },[token,online,done,header,page]);
 useEffect(()=>{let alive=true;const check=async()=>{try{const pending=await db.offline_invoices.where('store_id').equals(storeId).filter(r=>r.status!=='synced').count();if(alive)setPendingSales(pending)}catch{if(alive)setPendingSales(1)}};void check();const t=window.setInterval(()=>void check(),3000);return()=>{alive=false;window.clearInterval(t)}},[storeId]);
 useEffect(()=>{void load();const t=window.setInterval(()=>void load(),15000);return()=>window.clearInterval(t)},[load]);
 useEffect(()=>{setToken('');setAudit(null);setSelected(null);setDone(false);setPin('')},[storeId,sellerId]);
 const unlock=async(e:FormEvent)=>{
   e.preventDefault();setBusy(true);setError('');
   try{const r=await axiosInstance.post('/v1/inventory-audits/seller/authorize',{store_id:storeId,seller_id:sellerId,pin},{timeout:12000});setToken(r.data.token);setPin('')}
   catch(e){setError(errorText(e))}finally{setBusy(false)}
 };
 const select=(r:Match)=>{setSelected(r);setQtyCorrect(null);setPriceCorrect(null);setQty(String(r.quantity));setPrice(String(r.price));setNotice(r.already_counted?'Producto ya registrado. Podés volver a contarlo antes de finalizar; se conserva el historial.':'');};
 const searchCode=async(raw:string,scan=false)=>{
   const code=raw.trim();
   if(!audit||!code||busy||busySearch.current||selected||!online||done)return;
   cancelIdle();burst.current={last:0,count:0};busySearch.current=true;
   setBusy(true);setError('');setNotice('');setMatches([]);setQ('');
   try{
     const r=await axiosInstance.get('/v1/inventory-audits/seller/search',{timeout:12000,headers:header(),params:{audit_id:audit.id,q:code}});
     const results=(r.data.data||[]) as Match[];
     const exact=exactScanMatches(results,code);
     const found=scan?exact:(exact.length?exact:results);
     setMatches(found);
     if(found.length===1)select(found[0]);
     if(!found.length)setNotice('Código no encontrado en este almacén: '+code);
   }catch(e){setError(errorText(e))}
   finally{busySearch.current=false;setBusy(false)}
 };
 const search=(e:FormEvent)=>{e.preventDefault();void searchCode(q)};
 const scanRef=useRef(searchCode);scanRef.current=searchCode;
 const ready=!!audit&&!!token&&!selected&&!busy&&online&&!done;
 const readyRef=useRef(ready);readyRef.current=ready;
 useEffect(()=>{if(ready&&matches.length<=1){const id=window.setTimeout(()=>searchRef.current?.focus(),0);return()=>window.clearTimeout(id)}},[ready,matches.length]);
 useEffect(()=>()=>cancelIdle(),[]);
 useEffect(()=>{
   let buffer='',last=0,timer:number|null=null;
   const reset=()=>{buffer='';last=0;if(timer!==null){window.clearTimeout(timer);timer=null}};
   const key=(e:globalThis.KeyboardEvent)=>{
     const target=e.target instanceof HTMLElement?e.target:null;
     if(e.key==='F1'&&readyRef.current){e.preventDefault();reset();searchRef.current?.focus();return}
     if(!readyRef.current||e.repeat||e.ctrlKey||e.metaKey||e.altKey||target?.closest('input,textarea,select,[contenteditable=true],[role=dialog],[role=alertdialog]')||document.querySelector('[role=dialog][data-state=open],[role=alertdialog][data-state=open]')){reset();return}
     const now=performance.now(),gap=now-last;
     if(e.key==='Enter'||(e.key==='Tab'&&!e.shiftKey)){
       const code=buffer;reset();
       if(code.length>=3&&gap<100){e.preventDefault();e.stopPropagation();void scanRef.current(code,true)}
       return;
     }
     if(e.key.length!==1){reset();return}
     buffer=gap<90?buffer+e.key:e.key;last=now;
     if(timer!==null)window.clearTimeout(timer);
     if(buffer.length>=5&&scanCandidate(buffer)){timer=window.setTimeout(()=>{const code=buffer;reset();void scanRef.current(code,true)},180)}
   };
   window.addEventListener('keydown',key,true);window.addEventListener('blur',reset);document.addEventListener('visibilitychange',reset);
   return()=>{window.removeEventListener('keydown',key,true);window.removeEventListener('blur',reset);document.removeEventListener('visibilitychange',reset);reset()};
 },[]);
 const onSearchKey=(e:React.KeyboardEvent<HTMLInputElement>)=>{
   const now=performance.now(),gap=now-burst.current.last;
   const fast=burst.current.count>=3&&gap<100;
   if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey)burst.current={last:now,count:gap<90?burst.current.count+1:1};
   if(e.key==='Enter'||(e.key==='Tab'&&fast&&!e.shiftKey)){
     e.preventDefault();e.stopPropagation();cancelIdle();burst.current={last:0,count:0};
     void searchCode(e.currentTarget.value,fast);
   }else if(e.key==='Escape'){cancelIdle();setQ('');setMatches([]);burst.current={last:0,count:0}}
 };
 const onSearchChange=(e:React.ChangeEvent<HTMLInputElement>)=>{
   const value=e.target.value;setQ(value);cancelIdle();
   const code=value.trim();
   if((burst.current.count>=4||value.length-q.length>=5)&&scanCandidate(code))idleTimer.current=window.setTimeout(()=>void scanRef.current(code,true),180);
 };
 const validQty=qtyCorrect===true||(qtyCorrect===false&&qty.trim()!==''&&Number.isInteger(Number(qty))&&Number(qty)>=0&&Number(qty)<=2147483647);
 const validPrice=priceCorrect===true||(priceCorrect===false&&price.trim()!==''&&Number.isFinite(Number(price))&&Number(price)>=0&&Number(price)<=9999999999.99);
 const save=async(e:FormEvent)=>{
   e.preventDefault();if(!audit||!selected||!validQty||!validPrice||busy||saving.current)return;
   saving.current=true;setBusy(true);setError('');
   try{
     if(await db.offline_invoices.where('store_id').equals(storeId).filter(r=>r.status!=='synced').count()){setError('Sincronizá las ventas pendientes de esta terminal antes de registrar el conteo.');return}
     await axiosInstance.post('/v1/inventory-audits/seller/records',{
       audit_id:audit.id,scope_id:selected.id,observed_quantity:selected.quantity,observed_price:selected.price,
       quantity_correct:qtyCorrect,price_correct:priceCorrect,actual_quantity:qtyCorrect?selected.quantity:Number(qty),actual_price:priceCorrect?selected.price:Number(price)
     },{headers:header(),timeout:15000});
     setNotice('Registro guardado. Escaneá el siguiente producto.');setSelected(null);setMatches([]);setQ('');setPage(1);await load();requestAnimationFrame(()=>searchRef.current?.focus());
   }catch(e){setError(errorText(e))}finally{saving.current=false;setBusy(false)}
 };
 const finish=async()=>{
   if(!audit||!window.confirm('¿Finalizar el inventario y enviarlo al administrador? Los productos no contados quedarán pendientes. Después no podrás editarlo.'))return;
   finishing.current=true;setBusy(true);setError('');
   try{await axiosInstance.post('/v1/inventory-audits/seller/finish',{audit_id:audit.id},{headers:header(),timeout:15000});setDone(true);setError('');setSelected(null);setNotice('Inventario enviado al administrador. Los registros quedaron bloqueados.')}
   catch(e){finishing.current=false;setError(errorText(e))}finally{setBusy(false)}
 };
 const choices=(label:string,value:boolean|null,change:(v:boolean)=>void)=><div className="grid grid-cols-2 gap-2"><Button type="button" aria-label={label+' correcto'} variant={value===true?'default':'outline'} onClick={()=>change(true)}>Correcto</Button><Button type="button" aria-label={label+' incorrecto'} variant={value===false?'destructive':'outline'} onClick={()=>change(false)}>Incorrecto</Button></div>;
 return <main className="mx-auto w-full max-w-5xl space-y-4 p-1 sm:p-3">
 <header className="flex items-center justify-between gap-2"><div><h1 className="text-2xl font-bold">Realizar inventario</h1><p className="text-sm text-muted-foreground">Contá y verificá productos; el administrador aprobará las correcciones.</p></div><Button variant="outline" onClick={()=>navigate('/venta')}>Volver a ventas</Button></header>
 {pendingSales>0&&<p role="alert" className="rounded border p-3 text-sm">Tenés {pendingSales} ventas pendientes de sincronizar. Sincronizalas antes de guardar el conteo.</p>}
 {!online&&<p role="alert" className="rounded border p-3 text-sm">Sin conexión. Los registros ya guardados están protegidos; reconectate para continuar.</p>}
 {!done&&error&&<p role="alert" className="rounded border border-destructive p-3 text-sm text-destructive">{error}</p>}
 {notice&&<p role="status" className="rounded border p-3 text-sm">{notice}</p>}
 {!token&&!done&&<Card><CardContent className="p-4"><form className="space-y-3" onSubmit={unlock}><h2 className="font-semibold">Confirmá tu PIN de vendedor</h2><p className="text-sm">{user.sellerName||'Vendedor actual'} · {store?.name||'Sucursal actual'}</p><Input aria-label="PIN de vendedor" type="password" inputMode="numeric" autoComplete="off" maxLength={10} value={pin} onChange={e=>setPin(e.target.value)} required/><Button disabled={!online||busy||!sellerId||!storeId||pin.length<4}>Entrar al inventario</Button></form></CardContent></Card>}
 {token&&audit&&<><Card><CardContent className="space-y-3 p-4"><h2 className="text-lg font-semibold">{audit.name}</h2><p className="text-xs text-muted-foreground">Inicio: {date(audit.started_at)} · No se detienen las ventas.</p><div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{[['Programados',audit.summary.expected],['Contados',audit.summary.counted],['Pendientes',audit.summary.pending],['Correctos',audit.summary.correct],['Diferencias',audit.summary.incorrect]].map(([label,total])=><div key={label} className="rounded border p-2 text-center"><div className="text-xs text-muted-foreground">{label}</div><b className="text-xl">{total}</b></div>)}</div></CardContent></Card>
 {!done&&<Card><CardContent className="space-y-3 p-4"><form className="flex gap-2" onSubmit={search}><Input ref={searchRef} aria-label="Escanear o escribir código" placeholder="Código de barras, SKU o nombre" autoFocus onKeyDown={onSearchKey} disabled={busy||!!selected||!online} value={q} onChange={onSearchChange}/><Button disabled={busy||!online||!!selected||!q.trim()}>Buscar</Button></form><p className="text-xs text-muted-foreground">Lector activo · Escaneá el código o escribilo y presioná Enter. F1 vuelve al buscador. Verificá y guardá cada producto antes de escanear el siguiente.</p>
 {matches.length>1&&!selected&&<div className="space-y-1">{matches.map(m=><Button type="button" key={m.id} variant="outline" className="h-auto w-full justify-start whitespace-normal" onClick={()=>select(m)}>{m.product_name} · {m.sku||m.barcode} · {m.quantity} un.</Button>)}</div>}
 {selected&&<form className="space-y-4" onSubmit={save}><div><h3 className="text-xl font-semibold">{selected.product_name}</h3><p className="text-sm text-muted-foreground">{selected.sku} · {selected.barcode}</p></div><div className="grid gap-4 sm:grid-cols-2"><section className="space-y-2 rounded border p-3"><p className="text-sm">Cantidad sistema</p><b className="text-2xl">{selected.quantity}</b>{choices('Cantidad',qtyCorrect,setQtyCorrect)}{qtyCorrect===false&&<Input aria-label="Cantidad real" type="number" inputMode="numeric" min="0" max="2147483647" step="1" value={qty} onChange={e=>setQty(e.target.value)} required/>}</section><section className="space-y-2 rounded border p-3"><p className="text-sm">Precio regular sistema</p><b className="text-2xl">{currency} {money(selected.price)}</b>{choices('Precio',priceCorrect,setPriceCorrect)}{priceCorrect===false&&<Input aria-label="Precio correcto" type="number" inputMode="decimal" min="0" max="9999999999.99" step="0.01" value={price} onChange={e=>setPrice(e.target.value)} required/>}</section></div><div className="flex gap-2"><Button type="button" variant="outline" onClick={()=>{setSelected(null);setMatches([]);setQ('');requestAnimationFrame(()=>searchRef.current?.focus())}}>Cancelar</Button><Button className="flex-1 h-12" disabled={busy||!online||pendingSales>0||!validQty||!validPrice}>Guardar verificación</Button></div></form>}
 </CardContent></Card>}
 <Card><CardContent className="space-y-3 p-4"><div className="flex justify-between gap-2"><h2 className="font-semibold">Productos registrados</h2><Button variant="outline" size="sm" disabled={!online} onClick={()=>void load()}>Actualizar</Button></div>
 {audit.records.data.length===0&&<p className="text-sm text-muted-foreground">Todavía no hay productos verificados.</p>}
 <div className="space-y-2">{audit.records.data.map(r=><div key={r.id} className="rounded border p-3"><div className="flex items-center justify-between gap-2"><b>{r.product_name}</b><span className={r.expected_quantity===r.actual_quantity&&Number(r.expected_price)===Number(r.actual_price)?'text-green-600':'text-amber-600'}>{r.expected_quantity===r.actual_quantity&&Number(r.expected_price)===Number(r.actual_price)?'Correcto':'Diferencia'}</span></div><p className="text-xs text-muted-foreground">{r.sku} · {date(r.counted_at)}</p><div className="grid gap-1 text-sm sm:grid-cols-2"><span>Unidades: {r.expected_quantity} → {r.actual_quantity}</span><span>Precio: {currency} {money(r.expected_price)} → {currency} {money(r.actual_price)}</span>{!!r.movement_delta&&<span>Movimientos posteriores: {r.movement_delta}; propuesta actual: {r.adjusted_quantity??"pendiente de conciliar"}</span>}{r.quantity_conflict&&<span className="text-destructive">Movimiento pendiente de conciliar</span>}</div></div>)}</div>
 <div className="flex items-center justify-between"><Button variant="outline" size="sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Anterior</Button><span className="text-xs">{page} / {audit.records.last_page}</span><Button variant="outline" size="sm" disabled={page>=audit.records.last_page} onClick={()=>setPage(p=>p+1)}>Siguiente</Button></div></CardContent></Card>
 {!done&&<Button className="h-12 w-full" disabled={!online||busy||audit.summary.counted===0||!!selected} onClick={()=>void finish()}>Finalizar inventario</Button>}</>}
 {done&&<Button onClick={()=>navigate('/venta')}>Regresar a ventas</Button>}
 </main>;
}
