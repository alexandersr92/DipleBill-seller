import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppSelector } from '@/store/hooks';
import { db } from '@/modules/offline/db';
import axiosInstance from '@/helpers/axiosInstance';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import type { ReactNode } from 'react';
import { BarcodeScanQueue, exactScanMatches, isValidGtin } from '../helpers/barcodeScan';
import {
  auditDraftPayload,
  auditDraftUnchanged,
  auditDraftValid,
  createAuditDraft,
  recountAuditDraft,
  type AuditDraft,
  type AuditMatch
} from '../helpers/inventoryAuditDraft';

const Card = ({ children }: { children: ReactNode }) => (
  <section className="rounded-lg border bg-background shadow-sm">{children}</section>
);
const CardContent = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={className}>{children}</div>
);
type Summary = {
  expected: number;
  counted: number;
  pending: number;
  correct: number;
  incorrect: number;
};
type Row = {
  id: string;
  scope_id: string;
  product_name: string;
  sku?: string;
  barcode?: string;
  expected_quantity: number;
  actual_quantity: number;
  expected_price: number | string;
  actual_price: number | string;
  counted_at: string;
  sold_after_count?: number;
  movement_delta?: number;
  adjusted_quantity?: number;
  quantity_conflict?: boolean;
};
type Page<T> = { data: T[]; last_page: number; current_page: number; total: number };
type Audit = { id: string; name: string; started_at: string; summary: Summary; records: Page<Row> };
const money = (n: number | string) =>
  Number(n).toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (v: string) =>
  new Date(v.replace(' ', 'T') + (v.includes('Z') || v.includes('+') ? '' : 'Z')).toLocaleString(
    'es-NI',
    { timeZone: 'America/Managua' }
  );
const errorText = (e: unknown) => {
  const x = e as { code?: string; response?: { data?: { message?: string } }; message?: string };
  return (
    x?.response?.data?.message ||
    (x?.code === 'ECONNABORTED'
      ? 'La conexión tardó demasiado. Actualizá el inventario para comprobar si se guardó el registro.'
      : x?.code
        ? 'No se pudo completar. Revisá tu conexión.'
        : x?.message || 'No se pudo completar. Revisá tu conexión.')
  );
};
const isConflict = (e: unknown) =>
  (e as { response?: { status?: number } })?.response?.status === 409;
const scanCandidate = (v: string) =>
  isValidGtin(v) || (/^[a-z0-9._-]{5,}$/i.test(v) && /\d/.test(v));

export default function InventoryAuditPage() {
  const navigate = useNavigate();
  const user = useAppSelector((s) => s.userSlice);
  const store = useAppSelector((s) => s.storeSlice.store);
  const online = useAppSelector((s) => s.offlineSlice.isOnline);
  const storeId = store?.id || localStorage.getItem('currentStoreId') || '';
  const sellerId = user.sellerId || '';
  const currency = store?.store_currency === 'USD' ? '$' : 'C$';
  const [token, setToken] = useState('');
  const [pin, setPin] = useState('');
  const [audit, setAudit] = useState<Audit | null>(null);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [matches, setMatches] = useState<AuditMatch[]>([]);
  const [draft, setDraftState] = useState<AuditDraft | null>(null);
  const draftRef = useRef<AuditDraft | null>(null);
  const setDraft = (value: AuditDraft | null) => {
    draftRef.current = value;
    setDraftState(value);
  };
  const [stale, setStale] = useState(false);
  const staleRef = useRef(false);
  const markStale = (value: boolean) => {
    staleRef.current = value;
    setStale(value);
  };
  const [busy, setBusy] = useState(false);
  const [pendingActions, setPendingActions] = useState(0);
  const pendingRef = useRef(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingSales, setPendingSales] = useState(0);
  const [done, setDone] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const finishing = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const idleTimer = useRef<number | null>(null);
  const burst = useRef({ last: 0, count: 0 });
  const loadGeneration = useRef(0);
  const auditIdentity = useRef('');
  const latest = useRef({ token, auditId: audit?.id || '', storeId, sellerId, online, done });
  latest.current = { token, auditId: audit?.id || '', storeId, sellerId, online, done };
  const queue = useRef<BarcodeScanQueue | null>(null);
  if (!queue.current)
    queue.current = new BarcodeScanQueue((n) => {
      pendingRef.current = n;
      setPendingActions(n);
    });
  const busyWork = busy || pendingActions > 0;
  const cancelIdle = () => {
    if (idleTimer.current !== null) {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
  };
  const focusSearch = () => requestAnimationFrame(() => searchRef.current?.focus());
  const header = useCallback(() => ({ 'X-Inventory-Audit-Token': token }), [token]);
  const load = useCallback(
    async (targetPage = page) => {
      if (!token || !online || done || finishing.current) return;
      const request = ++loadGeneration.current;
      try {
        const response = await axiosInstance.get('/v1/inventory-audits/seller/session', {
          timeout: 12000,
          headers: header(),
          params: { page: targetPage }
        });
        if (request !== loadGeneration.current || finishing.current) return;
        const next = response.data.data as Audit;
        if (auditIdentity.current && auditIdentity.current !== next.id) {
          queue.current?.cancel();
          setDraft(null);
          markStale(false);
          setMatches([]);
          setQ('');
        }
        auditIdentity.current = next.id;
        setAudit(next);
      } catch (e) {
        if (request !== loadGeneration.current || finishing.current) return;
        const status = (e as { response?: { status?: number } })?.response?.status;
        setError(errorText(e));
        if (status === 403 || status === 404) {
          queue.current?.cancel();
          setAudit(null);
          setMatches([]);
        }
        if (status === 403) setToken('');
      }
    },
    [token, online, done, header, page]
  );
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const pending = await db.offline_invoices
          .where('store_id')
          .equals(storeId)
          .filter((r) => r.status !== 'synced')
          .count();
        if (alive) setPendingSales(pending);
      } catch {
        if (alive) setPendingSales(1);
      }
    };
    void check();
    const t = window.setInterval(() => void check(), 3000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [storeId]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 15000);
    return () => {
      window.clearInterval(t);
      loadGeneration.current++;
    };
  }, [load]);
  useEffect(() => {
    queue.current?.cancel();
    loadGeneration.current++;
    auditIdentity.current = '';
    finishing.current = false;
    setToken('');
    setAudit(null);
    setDraft(null);
    markStale(false);
    setMatches([]);
    setDone(false);
    setPin('');
    setQ('');
    setPage(1);
    return () => {
      queue.current?.cancel();
      loadGeneration.current++;
      cancelIdle();
    };
  }, [storeId, sellerId]);
  const ready = !!audit && !!token && online && !done && !busy && !confirmFinish;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  useEffect(() => {
    if (ready) {
      const id = window.setTimeout(() => searchRef.current?.focus(), 0);
      return () => window.clearTimeout(id);
    }
  }, [ready, audit?.id]);
  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await axiosInstance.post(
        '/v1/inventory-audits/seller/authorize',
        { store_id: storeId, seller_id: sellerId, pin },
        { timeout: 12000 }
      );
      setToken(r.data.token);
      setPin('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  // Do not abandon a draft silently on navigation/reload.
  useEffect(() => {
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (draftRef.current && !auditDraftUnchanged(draftRef.current)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);
  const clearDraft = () => {
    setDraft(null);
    markStale(false);
    setMatches([]);
  };
  const updateField = (field: 'qty' | 'price', value: string) => {
    if (pendingRef.current || finishing.current) return;
    const current = draftRef.current;
    if (current) setDraft({ ...current, [field]: value });
  };
  const saveCurrent = async (isCurrent: () => boolean, explicit = false) => {
    const current = draftRef.current;
    if (!current) return;
    if (staleRef.current)
      throw new Error('Actualizá los datos del producto y volvé a verificar antes de guardar.');
    if (!auditDraftValid(current))
      throw new Error(
        'Ingresá una cantidad entera y un precio válido antes de pasar al siguiente producto.'
      );
    if (!audit || !online) throw new Error('Reconectate para guardar el producto.');
    if (auditDraftUnchanged(current) && !explicit) {
      if (isCurrent()) clearDraft();
      return;
    }
    if (
      await db.offline_invoices
        .where('store_id')
        .equals(storeId)
        .filter((r) => r.status !== 'synced')
        .count()
    )
      throw new Error(
        'Sincronizá las ventas pendientes de esta terminal antes de guardar el conteo.'
      );
    if (!isCurrent()) return;
    try {
      const r = await axiosInstance.post(
        '/v1/inventory-audits/seller/records',
        auditDraftPayload(audit.id, current),
        { headers: header(), timeout: 15000 }
      );
      if (!isCurrent()) return;
      clearDraft();
      setAudit((a) =>
        a && a.id === audit.id ? { ...a, summary: r.data.summary || a.summary } : a
      );
      setNotice('Guardado: ' + current.match.product_name);
      setPage(1);
      if (!finishing.current) void load(1);
    } catch (e) {
      if (isCurrent() && isConflict(e)) markStale(true);
      throw e;
    }
  };
  const enqueueAction = (label: string, worker: (current: () => boolean) => Promise<void>) => {
    const context = { ...latest.current };
    if (
      !context.token ||
      !context.auditId ||
      !context.online ||
      context.done ||
      finishing.current ||
      busy
    )
      return;
    void queue.current?.enqueue(label, async (_, isCurrent) => {
      const current = () =>
        isCurrent() &&
        latest.current.storeId === context.storeId &&
        latest.current.sellerId === context.sellerId &&
        latest.current.token === context.token &&
        latest.current.auditId === context.auditId;
      if (!current()) return;
      setError('');
      try {
        if (!latest.current.online)
          throw new Error('Sin conexión. Reconectate y volvé a escanear.');
        await worker(current);
      } catch (e) {
        if (!current()) return;
        const remaining = Math.max(0, pendingRef.current - 1);
        queue.current?.cancel();
        setError(
          errorText(e) +
            (remaining
              ? ' · ' + remaining + ' lecturas pendientes no se procesaron. Volvé a escanearlas.'
              : '')
        );
        focusSearch();
      }
    });
  };
  const transition = async (match: AuditMatch, current: () => boolean) => {
    const previous = draftRef.current;
    if (previous?.match.id === match.id) {
      setMatches([]);
      setNotice('Ya estás verificando ' + match.product_name + '.');
      focusSearch();
      return;
    }
    // Refuse outdated APIs and ambiguous data before writing the previous count.
    const next = createAuditDraft(match);
    if (previous) await saveCurrent(current);
    if (!current()) return;
    setDraft(next);
    markStale(false);
    setMatches([]);
    if (next.mustRecount)
      setNotice(
        'El conteo anterior tiene movimientos por conciliar. Volvé a contar físicamente este producto.'
      );
    else if (match.already_counted)
      setNotice('Producto ya registrado. Podés corregir sus valores; se conserva el historial.');
    else if (!previous) setNotice('');
    focusSearch();
  };
  const fetchMatches = async (params: { q?: string; scope_id?: string }, auditId: string) => {
    const r = await axiosInstance.get('/v1/inventory-audits/seller/search', {
      timeout: 12000,
      headers: header(),
      params: { audit_id: auditId, ...params }
    });
    return (r.data.data || []) as AuditMatch[];
  };
  const searchCode = (raw: string, scan = false) => {
    const code = raw.trim();
    if (!readyRef.current || !code || !audit || finishing.current) return;
    cancelIdle();
    burst.current = { last: 0, count: 0 };
    setQ('');
    setMatches([]);
    enqueueAction(code, async (current) => {
      const results = await fetchMatches({ q: code }, audit.id);
      if (!current()) return;
      const exact = exactScanMatches(results, code);
      const found = scan ? exact : exact.length ? exact : results;
      if (found.length === 1) {
        await transition(found[0], current);
        return;
      }
      const remaining = Math.max(0, pendingRef.current - 1);
      queue.current?.cancel();
      setMatches(found);
      setNotice(
        (found.length
          ? 'Elegí el producto correcto para continuar.'
          : 'Código no encontrado en este almacén: ' + code) +
          (remaining
            ? ' ' + remaining + ' lecturas pendientes no se procesaron; volvé a escanearlas.'
            : '')
      );
      focusSearch();
    });
  };
  const choose = (match: AuditMatch) =>
    enqueueAction(match.id, async (current) => {
      await transition(match, current);
    });
  const editRow = (row: Row) => {
    if (!audit || busyWork) return;
    enqueueAction(row.scope_id, async (current) => {
      const items = await fetchMatches({ scope_id: row.scope_id }, audit.id);
      if (!current()) return;
      const match = items.find((m) => m.id === row.scope_id);
      if (!match) throw new Error('El producto ya no está disponible en este inventario.');
      await transition(match, current);
    });
  };
  const refreshDraft = () => {
    const previous = draftRef.current;
    if (!audit || !previous || busyWork) return;
    enqueueAction(previous.match.id, async (current) => {
      const items = await fetchMatches({ scope_id: previous.match.id }, audit.id);
      if (!current()) return;
      const match = items.find((m) => m.id === previous.match.id);
      if (!match) throw new Error('El producto ya no está disponible.');
      setDraft(recountAuditDraft(match));
      markStale(false);
      setNotice(
        'Datos actualizados. Ingresá nuevamente la cantidad física y el precio verificado.'
      );
    });
  };
  const search = (e: FormEvent) => {
    e.preventDefault();
    searchCode(q);
  };
  const scanRef = useRef(searchCode);
  scanRef.current = searchCode;
  useEffect(() => {
    let buffer = '',
      last = 0,
      timer: number | null = null;
    const reset = () => {
      buffer = '';
      last = 0;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const key = (e: globalThis.KeyboardEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (e.key === 'F1' && readyRef.current && !finishing.current) {
        e.preventDefault();
        reset();
        searchRef.current?.focus();
        return;
      }
      if (
        !readyRef.current ||
        finishing.current ||
        e.repeat ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        target?.closest(
          'input,textarea,select,[contenteditable=true],[role=dialog],[role=alertdialog]'
        ) ||
        document.querySelector('[role=dialog][data-state=open],[role=alertdialog][data-state=open]')
      ) {
        reset();
        return;
      }
      const now = performance.now(),
        gap = now - last;
      if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
        const code = buffer;
        reset();
        if (code.length >= 3 && gap < 100) {
          e.preventDefault();
          e.stopPropagation();
          scanRef.current(code, true);
        }
        return;
      }
      if (e.key.length !== 1) {
        reset();
        return;
      }
      buffer = gap < 90 ? buffer + e.key : e.key;
      last = now;
      if (timer !== null) window.clearTimeout(timer);
      if (buffer.length >= 5 && scanCandidate(buffer)) {
        timer = window.setTimeout(() => {
          const code = buffer;
          reset();
          scanRef.current(code, true);
        }, 180);
      }
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
      reset();
    };
  }, []);
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const now = performance.now(),
      gap = now - burst.current.last;
    const fast = burst.current.count >= 3 && gap < 100;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)
      burst.current = { last: now, count: gap < 90 ? burst.current.count + 1 : 1 };
    if (e.key === 'Enter' || (e.key === 'Tab' && fast && !e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      cancelIdle();
      burst.current = { last: 0, count: 0 };
      searchCode(e.currentTarget.value, fast);
    } else if (e.key === 'Escape') {
      cancelIdle();
      setQ('');
      setMatches([]);
      burst.current = { last: 0, count: 0 };
    }
  };
  const onSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setQ(value);
    cancelIdle();
    const code = value.trim();
    if ((burst.current.count >= 4 || value.length - q.length >= 5) && scanCandidate(code))
      idleTimer.current = window.setTimeout(() => scanRef.current(code, true), 180);
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!draftRef.current || busyWork) return;
    enqueueAction('guardar', async (current) => {
      await saveCurrent(current, true);
      if (current()) {
        setNotice('Registro guardado. Escaneá el siguiente producto.');
        focusSearch();
      }
    });
  };
  const discard = () => {
    if (busyWork) return;
    if (
      draftRef.current &&
      !auditDraftUnchanged(draftRef.current) &&
      !window.confirm('¿Descartar la verificación sin guardar?')
    )
      return;
    clearDraft();
    setNotice('');
    setError('');
    focusSearch();
  };
  const finish = async () => {
    if (!audit || busyWork || finishing.current || !online || pendingSales > 0) return;
    if (draftRef.current && (!auditDraftValid(draftRef.current) || staleRef.current)) {
      setError('Completá y verificá el producto actual antes de finalizar.');
      return;
    }
    setConfirmFinish(false);
    finishing.current = true;
    setBusy(true);
    setError('');
    cancelIdle();
    const session = audit.id;
    try {
      const current = () => latest.current.auditId === session && latest.current.token === token;
      if (draftRef.current) await saveCurrent(current);
      if (
        await db.offline_invoices
          .where('store_id')
          .equals(storeId)
          .filter((r) => r.status !== 'synced')
          .count()
      )
        throw new Error('Sincronizá las ventas pendientes antes de finalizar.');
      if (!current()) return;
      const result = await axiosInstance.post(
        '/v1/inventory-audits/seller/finish',
        { audit_id: session },
        { headers: header(), timeout: 15000 }
      );
      if (!current()) return;
      setAudit((a) =>
        a && a.id === session
          ? {
              ...a,
              summary: result.data.summary ?? a.summary,
              records: result.data.records ?? a.records
            }
          : a
      );
      setPage(1);
      setDone(true);
      setError('');
      clearDraft();
      setNotice('Inventario enviado al administrador. Los registros quedaron bloqueados.');
    } catch (e) {
      finishing.current = false;
      setError(errorText(e));
      void load(1);
    } finally {
      setBusy(false);
    }
  };
  const backToSales = () => {
    if (busyWork) return;
    if (
      draftRef.current &&
      !auditDraftUnchanged(draftRef.current) &&
      !window.confirm('Hay una verificación sin guardar. ¿Volver a ventas sin guardarla?')
    )
      return;
    navigate('/venta');
  };
  const selected = draft?.match;
  const qtyDifferent =
    !!draft && draft.qty.trim() !== '' && Number(draft.qty) !== draft.match.quantity;
  const priceDifferent =
    !!draft &&
    draft.price.trim() !== '' &&
    Math.round(Number(draft.price) * 100) !== Math.round(draft.match.price * 100);
  return (
    <main className="mx-auto w-full max-w-5xl space-y-4 p-1 sm:p-3">
      <header className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Realizar inventario</h1>
          <p className="text-sm text-muted-foreground">
            Escaneá, verificá y seguí. El administrador aprobará las correcciones.
          </p>
        </div>
        <Button variant="outline" disabled={busyWork} onClick={backToSales}>
          Volver a ventas
        </Button>
      </header>
      {pendingSales > 0 && (
        <p role="alert" className="rounded border p-3 text-sm">
          Tenés {pendingSales} ventas pendientes de sincronizar. Sincronizalas antes de guardar el
          conteo.
        </p>
      )}
      {!online && (
        <p role="alert" className="rounded border p-3 text-sm">
          Sin conexión. Los registros ya guardados están protegidos; reconectate para continuar.
        </p>
      )}
      {!done && error && (
        <p role="alert" className="rounded border border-destructive p-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded border p-3 text-sm">
          {notice}
        </p>
      )}
      {!token && !done && (
        <Card>
          <CardContent className="p-4">
            <form className="space-y-3" onSubmit={unlock}>
              <h2 className="font-semibold">Confirmá tu PIN de vendedor</h2>
              <p className="text-sm">
                {user.sellerName || 'Vendedor actual'} · {store?.name || 'Sucursal actual'}
              </p>
              <Input
                aria-label="PIN de vendedor"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
              />
              <Button disabled={!online || busy || !sellerId || !storeId || pin.length < 4}>
                Entrar al inventario
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
      {token && audit && (
        <>
          <Card>
            <CardContent className="space-y-3 p-4">
              <h2 className="text-lg font-semibold">{audit.name}</h2>
              <p className="text-xs text-muted-foreground">
                Inicio: {date(audit.started_at)} · No se detienen las ventas.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {[
                  ['Programados', audit.summary.expected],
                  ['Contados', audit.summary.counted],
                  ['Pendientes', audit.summary.pending],
                  ['Correctos', audit.summary.correct],
                  ['Diferencias', audit.summary.incorrect]
                ].map(([label, total]) => (
                  <div key={label} className="rounded border p-2 text-center">
                    <div className="text-xs text-muted-foreground">{label}</div>
                    <b className="text-xl">{total}</b>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
          {!done && (
            <Card>
              <CardContent className="space-y-3 p-4">
                <form className="flex gap-2" onSubmit={search}>
                  <Input
                    ref={searchRef}
                    aria-label="Escanear o escribir código"
                    placeholder="Escaneá el siguiente código..."
                    autoFocus
                    onKeyDown={onSearchKey}
                    disabled={busy || !online}
                    value={q}
                    onChange={onSearchChange}
                  />
                  <Button disabled={busy || !online || !q.trim()}>Buscar</Button>
                </form>
                <p className="text-xs text-muted-foreground">
                  Si cantidad y precio coinciden, escaneá el siguiente producto: el actual se guarda
                  automáticamente. F1 enfoca el lector; Enter en un campo guarda el producto.
                </p>
                {pendingActions > 0 && (
                  <p role="status" className="text-sm text-muted-foreground">
                    Procesando {pendingActions} {pendingActions === 1 ? 'lectura' : 'lecturas'}…
                  </p>
                )}
                {matches.length > 1 && (
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Seleccioná el producto correcto:</p>
                    {matches.map((m) => (
                      <Button
                        type="button"
                        key={m.id}
                        variant="outline"
                        disabled={busyWork}
                        className="h-auto w-full justify-start whitespace-normal"
                        onClick={() => choose(m)}>
                        {m.product_name} · {m.sku || m.barcode} · {m.quantity} un.
                      </Button>
                    ))}
                  </div>
                )}
                {draft && selected && (
                  <form
                    className="space-y-4"
                    onSubmit={save}
                    aria-label="Verificación del producto">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="text-xl font-semibold">{selected.product_name}</h3>
                        <p className="text-sm text-muted-foreground">
                          {selected.sku} · {selected.barcode}
                        </p>
                      </div>
                      <span className="rounded-full border px-3 py-1 text-xs">
                        {selected.already_counted ? 'Editando registro' : 'Pendiente de guardar'}
                      </span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <section className="space-y-1 rounded border p-3">
                        <label htmlFor="audit-qty" className="text-sm font-medium">
                          Cantidad física
                        </label>
                        <Input
                          id="audit-qty"
                          aria-label="Cantidad física"
                          className={
                            qtyDifferent
                              ? 'h-14 text-2xl font-semibold border-amber-500'
                              : 'h-14 text-2xl font-semibold'
                          }
                          type="number"
                          inputMode="numeric"
                          min="0"
                          max="2147483647"
                          step="1"
                          value={draft.qty}
                          disabled={busyWork || stale}
                          onChange={(e) => updateField('qty', e.target.value)}
                          required
                        />
                        <p className="text-xs text-muted-foreground">
                          Sistema: {selected.quantity} unidades {qtyDifferent ? '· Diferencia' : ''}
                        </p>
                      </section>
                      <section className="space-y-1 rounded border p-3">
                        <label htmlFor="audit-price" className="text-sm font-medium">
                          Precio verificado ({currency})
                        </label>
                        <Input
                          id="audit-price"
                          aria-label="Precio verificado"
                          className={
                            priceDifferent
                              ? 'h-14 text-2xl font-semibold border-amber-500'
                              : 'h-14 text-2xl font-semibold'
                          }
                          type="number"
                          inputMode="decimal"
                          min="0"
                          max="9999999999.99"
                          step="0.01"
                          value={draft.price}
                          disabled={busyWork || stale}
                          onChange={(e) => updateField('price', e.target.value)}
                          required
                        />
                        <p className="text-xs text-muted-foreground">
                          Sistema: {currency} {money(selected.price)}{' '}
                          {priceDifferent ? '· Diferencia' : ''}
                        </p>
                      </section>
                    </div>
                    {stale && (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        disabled={busyWork}
                        onClick={refreshDraft}>
                        Actualizar datos y volver a verificar
                      </Button>
                    )}
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" disabled={busyWork} onClick={discard}>
                        Descartar
                      </Button>
                      <Button
                        className="flex-1 h-12"
                        disabled={
                          busyWork ||
                          !online ||
                          pendingSales > 0 ||
                          stale ||
                          !auditDraftValid(draft)
                        }>
                        Guardar y seguir
                      </Button>
                    </div>
                  </form>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="space-y-3 p-4">
              <div className="flex justify-between gap-2">
                <h2 className="font-semibold">Productos registrados</h2>
                {!done && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!online || busyWork}
                    onClick={() => void load()}>
                    Actualizar
                  </Button>
                )}
              </div>
              {audit.records.data.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Todavía no hay productos verificados.
                </p>
              )}
              <div className="space-y-2">
                {audit.records.data.map((r) => (
                  <div key={r.id} className="rounded border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <b>{r.product_name}</b>
                      <div className="flex items-center gap-2">
                        <span
                          className={
                            r.expected_quantity === r.actual_quantity &&
                            Number(r.expected_price) === Number(r.actual_price)
                              ? 'text-green-600'
                              : 'text-amber-600'
                          }>
                          {r.expected_quantity === r.actual_quantity &&
                          Number(r.expected_price) === Number(r.actual_price)
                            ? 'Correcto'
                            : 'Diferencia'}
                        </span>
                        {!done && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyWork || !online}
                            onClick={() => editRow(r)}>
                            Editar
                          </Button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {r.sku} · {date(r.counted_at)}
                    </p>
                    <div className="grid gap-1 text-sm sm:grid-cols-2">
                      <span>
                        Unidades: {r.expected_quantity} → {r.actual_quantity}
                      </span>
                      <span>
                        Precio: {currency} {money(r.expected_price)} → {currency}{' '}
                        {money(r.actual_price)}
                      </span>
                      {!!r.movement_delta && (
                        <span>
                          Movimientos posteriores: {r.movement_delta}; propuesta actual:{' '}
                          {r.adjusted_quantity ?? 'pendiente de conciliar'}
                        </span>
                      )}
                      {r.quantity_conflict && (
                        <span className="text-destructive">Movimiento pendiente de conciliar</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {!done ? (
                <div className="flex items-center justify-between">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1 || busyWork}
                    onClick={() => setPage((p) => p - 1)}>
                    Anterior
                  </Button>
                  <span className="text-xs">
                    {page} / {audit.records.last_page}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= audit.records.last_page || busyWork}
                    onClick={() => setPage((p) => p + 1)}>
                    Siguiente
                  </Button>
                </div>
              ) : audit.records.total > audit.records.data.length ? (
                <p className="text-xs text-muted-foreground">
                  Se muestran los últimos 50 registros. El administrador tiene acceso al reporte
                  completo.
                </p>
              ) : null}
            </CardContent>
          </Card>
          {!done && (
            <Button
              className="h-12 w-full"
              disabled={
                !online ||
                busyWork ||
                pendingSales > 0 ||
                (!draft && audit.summary.counted === 0) ||
                (!!draft && (!auditDraftValid(draft) || stale))
              }
              onClick={() => setConfirmFinish(true)}>
              Finalizar inventario
            </Button>
          )}
        </>
      )}
      <AlertDialog open={confirmFinish} onOpenChange={setConfirmFinish}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Finalizar inventario</AlertDialogTitle>
            <AlertDialogDescription>
              {draft ? 'Se guardará primero el producto actual. ' : ''}Los productos no contados
              quedarán pendientes. Una vez enviado al administrador, no podrás editar el conteo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Seguir contando</AlertDialogCancel>
            <AlertDialogAction disabled={busyWork || !online} onClick={() => void finish()}>
              Enviar a revisión
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {done && <Button onClick={() => navigate('/venta')}>Regresar a ventas</Button>}
    </main>
  );
}
