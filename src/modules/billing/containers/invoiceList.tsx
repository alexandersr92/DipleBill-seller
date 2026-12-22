import { DataTable } from '@/components/ui/data-table';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { columns, methods, INVOICE_STATUS } from '../components/Columns';
import InvoiceListActions from '../components/InvoiceListActions';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { getAllInvoices } from '../services/billingThunks';
import { defaults, invoiceParams, type InvoiceFilters } from '../services/invoiceFilters';
import { rememberInvoiceList } from '../slices/billingSlice';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { format, startOfMonth, subDays } from 'date-fns';
import InvoicesExport from '../components/InvoicesExport';
import { useDrafts } from '../hooks/useDrafts';
import { DraftsTable } from '../components/DraftsTable';
import { getDraftErrorMessage } from '../services/draftService';
import { toast } from '@/components/hooks/use-toast';
import axiosInstance from '@/helpers/axiosInstance';
import { getMetadata, setMetadata, metadataKeys } from '@/modules/offline/db';

type ViewType = 'invoices' | 'proformas' | 'drafts';
const day = (date = new Date()) => format(date, 'yyyy-MM-dd');
const money = (value: number | string) => 'C$ ' + Number(value).toFixed(2);
const field = 'min-h-11 min-w-0 w-full rounded-md border bg-background px-2 text-base';

const InvoiceList = () => {
  const store = useAppSelector((state) => state.storeSlice.store);
  const seller = useAppSelector((state) => state.userSlice.sellerId);
  const org = useAppSelector((state) => state.userSlice.orgId);
  const session = useAppSelector((state) => state.cashSlice.activeSession);
  const shift =
    session?.status === 'open' && session.store_id === store?.id ? session.id : undefined;
  const context = [org, store?.id, seller, shift].join('/');
  return store ? <Results key={context} context={context} store={store} shift={shift} /> : null;
};

function Results({
  context,
  store,
  shift
}: {
  context: string;
  store: { id: string; name: string };
  shift?: string;
}) {
  const dispatch = useAppDispatch();
  const {
    invoices,
    pagination,
    invoiceListSummary: summary,
    listContext,
    listResult,
    listFailed,
    listRevision
  } = useAppSelector((state) => state.billingSlice);
  const isOnline = useAppSelector((state) => state.offlineSlice.isOnline);
  const orgId = useAppSelector((state) => state.userSlice.orgId);
  const [state, setState] = useState(() =>
    listContext?.key === context
      ? listContext
      : {
          key: context,
          view: 'invoices' as ViewType,
          invoices: defaults(shift),
          proformas: defaults()
        }
  );
  const [ready, setReady] = useState(false);
  const [today, setToday] = useState(() => day());
  const [retry, setRetry] = useState(0);
  const [request, setRequest] = useState<{ id: string; params: object }>();
  const [panel, setPanel] = useState<InvoiceFilters>();
  const [compact, setCompact] = useState(() => window.innerWidth < 900);
  const viewType = state.view;
  const proformas = viewType === 'proformas';
  const tab = proformas ? 'proformas' : 'invoices';
  const f = state[tab];
  const update = (patch: Partial<InvoiceFilters>) =>
    setState((prev) => ({ ...prev, [tab]: { ...prev[tab], page: 1, ...patch } }));
  const params = useMemo(
    () => invoiceParams(f, store.id, today, proformas, shift),
    [f, store.id, today, proformas, shift]
  );
  const loading = request?.params !== params || request?.id !== listResult;
  const count = [f.method, f.status, f.from || f.to].filter(Boolean).length;
  const [allowProformas, setAllowProformas] = useState<boolean>(false);
  const [allowInvoiceDrafts, setAllowInvoiceDrafts] = useState<boolean>(false);
  const { drafts, draftsCount, draftsError, deleteDraft, refreshDrafts } = useDrafts(
    store?.id,
    allowInvoiceDrafts,
    viewType === 'drafts'
  );

  useEffect(() => {
    if (!orgId) return;

    const loadSettings = async () => {
      try {
        const [proformasRes, draftsRes] = await Promise.allSettled([
          axiosInstance.get('/v1/settings?key=allow_proformas'),
          axiosInstance.get('/v1/settings?key=allow_invoice_drafts')
        ]);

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
        const [cachedProformas, cachedDrafts] = await Promise.all([
          getMetadata<boolean>(metadataKeys.allowProformas(orgId)),
          getMetadata<boolean>(metadataKeys.allowInvoiceDrafts(orgId))
        ]);
        setAllowProformas(cachedProformas === true);
        setAllowInvoiceDrafts(cachedDrafts === true);
      }
    };

    void loadSettings().finally(() => setReady(true));
  }, [orgId, isOnline]);

  useEffect(() => {
    const resize = () => setCompact(window.innerWidth < 900);
    window.addEventListener('resize', resize);
    const interval = window.setInterval(() => setToday(day()), 30000);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('resize', resize);
    };
  }, []);
  useEffect(() => {
    dispatch(rememberInvoiceList(state));
  }, [state, dispatch]);
  useEffect(() => {
    if (
      ready &&
      ((proformas && !allowProformas) || (viewType === 'drafts' && !allowInvoiceDrafts))
    ) {
      setState((prev) => ({ ...prev, view: 'invoices' }));
    }
  }, [ready, proformas, viewType, allowProformas, allowInvoiceDrafts]);
  useEffect(() => {
    if (!isOnline || viewType === 'drafts' || (proformas && !allowProformas)) return;
    const timer = setTimeout(
      () => {
        const job = dispatch(getAllInvoices(params));
        setRequest({ id: job.requestId, params });
      },
      params.search ? 400 : 0
    );
    return () => clearTimeout(timer);
  }, [dispatch, params, isOnline, viewType, proformas, allowProformas, retry, listRevision]);
  useEffect(() => {
    if (!loading && !listFailed && f.page > pagination.totalPages && viewType !== 'drafts') {
      update({ page: Math.max(1, pagination.totalPages) });
    }
  }, [loading, listFailed, f.page, pagination.totalPages, viewType]);

  return (
    <section className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{store.name}</h1>
        <div className="flex flex-wrap gap-1">
          {(['invoices', 'proformas', 'drafts'] as const).map((view) =>
            (view === 'proformas' && !allowProformas) ||
            (view === 'drafts' && !allowInvoiceDrafts) ? null : (
              <Button
                key={view}
                variant={viewType === view ? 'default' : 'outline'}
                className="min-h-11 px-3"
                aria-pressed={viewType === view}
                onClick={() => {
                  setState({ ...state, view });
                  if (view === 'drafts') void refreshDrafts();
                }}>
                {view === 'invoices'
                  ? 'Facturas'
                  : view === 'proformas'
                    ? 'Proformas'
                    : 'Borradores (' + draftsCount + ')'}
              </Button>
            )
          )}
        </div>
      </header>
      {viewType === 'drafts' ? (
        <div className="py-2">
          {draftsError && (
            <p role="status" className="mb-2 text-sm text-muted-foreground">
              No se pudieron cargar los borradores compartidos.
            </p>
          )}
          <DraftsTable
            drafts={drafts}
            onDeleteDraft={async (id) => {
              try {
                await deleteDraft(id);
                toast({ title: 'Borrador eliminado', variant: 'default' });
              } catch (error) {
                toast({
                  title: getDraftErrorMessage(error, 'No se pudo eliminar el borrador.'),
                  variant: 'error'
                });
              }
            }}
          />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {(['current_shift', 'today', 'all'] as const).map((scope) =>
              scope === 'current_shift' && (!shift || proformas) ? null : (
                <Button
                  key={scope}
                  className="min-h-11 px-3"
                  aria-pressed={scope === f.scope}
                  variant={scope === f.scope ? 'secondary' : 'outline'}
                  onClick={() => update({ scope, from: '', to: '' })}>
                  {scope === 'today'
                    ? 'Hoy · ' + format(new Date(), 'dd/MM')
                    : scope === 'all'
                      ? 'Historial'
                      : 'Caja actual'}
                </Button>
              )
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              className="h-11 min-w-0 flex-auto basis-60 text-base"
              type="search"
              aria-label="Buscar por número o cliente"
              placeholder="Buscar por número o cliente"
              value={f.search}
              onChange={(e) => update({ search: e.target.value })}
            />
            <Button className="min-h-11" variant="outline" onClick={() => setPanel(f)}>
              Filtros {count > 0 && '(' + count + ')'}
            </Button>
            <Button
              className="min-h-11"
              variant="ghost"
              onClick={() => update(defaults(proformas ? undefined : shift))}>
              Limpiar
            </Button>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            {f.method && (
              <button onClick={() => update({ method: '' })}>{methods[f.method]} ×</button>
            )}
            {f.status && (
              <button onClick={() => update({ status: '' })}>
                {INVOICE_STATUS[f.status.toUpperCase()]?.label} ×
              </button>
            )}
            {(f.from || f.to) && (
              <button onClick={() => update({ from: '', to: '' })}>
                {f.from || 'Inicio'} — {f.to || 'Hoy'} ×
              </button>
            )}
          </div>
          <Dialog
            open={!!panel}
            onOpenChange={(open) => {
              if (!open) setPanel(undefined);
            }}>
            {panel && (
              <DialogContent aria-describedby={undefined}>
                <DialogTitle>Filtrar {proformas ? 'proformas' : 'facturas'}</DialogTitle>
                <form
                  className="grid min-w-0 gap-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    update({ ...panel, page: 1 });
                    setPanel(undefined);
                  }}>
                  <div className="flex flex-wrap gap-2">
                    {['Ayer', 'Últimos 7 días', 'Este mes'].map((label, i) => (
                      <Button
                        type="button"
                        key={label}
                        variant="outline"
                        onClick={() =>
                          setPanel({
                            ...panel,
                            scope: 'all',
                            from: day(
                              i === 2
                                ? startOfMonth(new Date())
                                : subDays(new Date(), i === 0 ? 1 : 6)
                            ),
                            to: i === 0 ? day(subDays(new Date(), 1)) : today
                          })
                        }>
                        {label}
                      </Button>
                    ))}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label>
                      Desde
                      <input
                        className={field}
                        type="date"
                        value={panel.from}
                        max={panel.to || undefined}
                        onChange={(e) => setPanel({ ...panel, scope: 'all', from: e.target.value })}
                      />
                    </label>
                    <label>
                      Hasta
                      <input
                        className={field}
                        type="date"
                        value={panel.to}
                        min={panel.from || undefined}
                        onChange={(e) => setPanel({ ...panel, scope: 'all', to: e.target.value })}
                      />
                    </label>
                  </div>
                  {!proformas && (
                    <>
                      <label>
                        Método
                        <select
                          className={field}
                          value={panel.method}
                          onChange={(e) => setPanel({ ...panel, method: e.target.value })}>
                          <option value="">Todos los métodos</option>
                          {['CASH', 'TRANSFER', 'CARD', 'MULTIPLE', 'CREDIT'].map((m) => (
                            <option key={m} value={m}>
                              {methods[m]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Estado
                        <select
                          className={field}
                          value={panel.status}
                          onChange={(e) => setPanel({ ...panel, status: e.target.value })}>
                          <option value="">Todos los estados</option>
                          {['COMPLETED', 'CREDIT', 'CANCELED'].map((k) => (
                            <option key={k} value={INVOICE_STATUS[k].value}>
                              {INVOICE_STATUS[k].label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  <label>
                    Ordenar por
                    <select
                      className={field}
                      value={panel.sort}
                      onChange={(e) => setPanel({ ...panel, sort: e.target.value })}>
                      <option value="created_at">Fecha</option>
                      <option value="invoice_number">Número</option>
                      <option value="grand_total">Importe</option>
                      <option value="client_name">Cliente</option>
                    </select>
                  </label>
                  <label className="flex gap-2">
                    <input
                      type="checkbox"
                      checked={panel.desc}
                      onChange={(e) => setPanel({ ...panel, desc: e.target.checked })}
                    />
                    Descendente
                  </label>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => setPanel(undefined)}>
                      Cancelar
                    </Button>
                    <Button type="submit">Aplicar</Button>
                  </div>
                </form>
              </DialogContent>
            )}
          </Dialog>
          {!isOnline ? (
            <p role="status">Sin conexión. El listado se actualizará al reconectar.</p>
          ) : loading ? (
            <p role="status">Consultando…</p>
          ) : listFailed ? (
            <p role="alert">
              No se pudo cargar la lista.{' '}
              <Button onClick={() => setRetry(retry + 1)}>Reintentar</Button>
            </p>
          ) : (
            <>
              {!proformas &&
                (summary ? (
                  <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">
                    <div className="rounded-lg border bg-card p-4">
                      <p className="text-sm text-muted-foreground">
                        Importe registrado · {summary.valid_count} vigentes
                      </p>
                      <strong className="text-2xl tabular-nums">
                        {money(summary.valid_amount)}
                      </strong>
                    </div>
                    <div className="rounded-lg border bg-muted p-4">
                      <p className="text-sm text-muted-foreground">
                        Anuladas · {summary.canceled_count}
                      </p>
                      <strong className="text-2xl tabular-nums">
                        {money(summary.canceled_amount)}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <p>Total no disponible</p>
                ))}
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{pagination.totalItems} resultados</span>
                {!!invoices.length && <InvoicesExport data={invoices} />}
              </div>
              {!invoices.length ? (
                <p>
                  {count || f.search ? 'Sin coincidencias.' : 'No hay documentos en este período.'}
                </p>
              ) : compact ? (
                <>
                  <ul className="divide-y rounded-lg border">
                    {invoices.map((invoice) => (
                      <li key={invoice.id} className="grid gap-1 p-3">
                        <div className="flex flex-wrap justify-between gap-2">
                          <Link
                            className="font-bold text-primary underline"
                            to={'/invoices/' + invoice.id}>
                            {invoice.invoice_number}
                          </Link>
                          <strong>{money(invoice.grand_total)}</strong>
                        </div>
                        <div className="flex justify-between gap-2 text-sm">
                          <span className="break-words min-w-0">{invoice.client_name}</span>
                          <span>
                            {INVOICE_STATUS[invoice.invoice_status?.toUpperCase()]?.label ??
                              invoice.invoice_status}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                          {'created_at' in invoice && typeof invoice.created_at === 'string'
                            ? format(invoice.created_at, 'dd/MM/yyyy HH:mm')
                            : invoice.invoice_date}{' '}
                          · {methods[invoice.method ?? ''] || invoice.method || 'Sin método'}
                          {invoice.id && (
                            <InvoiceListActions
                              id={invoice.id}
                              invoiceStatus={invoice.invoice_status}
                            />
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <Button
                      variant="outline"
                      disabled={f.page <= 1}
                      onClick={() => update({ page: f.page - 1 })}>
                      Anterior
                    </Button>
                    {f.page} / {pagination.totalPages}
                    <Button
                      variant="outline"
                      disabled={f.page >= pagination.totalPages}
                      onClick={() => update({ page: f.page + 1 })}>
                      Siguiente
                    </Button>
                  </div>
                </>
              ) : (
                <DataTable
                  columns={columns}
                  data={invoices}
                  pagination={pagination}
                  onPaginationChange={(page, size) => update({ page, size })}
                  sorting={[{ id: f.sort, desc: f.desc }]}
                  onSortingChange={(updater) => {
                    const next =
                      typeof updater === 'function'
                        ? updater([{ id: f.sort, desc: f.desc }])
                        : updater;
                    update({ sort: next[0]?.id ?? 'created_at', desc: next[0]?.desc ?? true });
                  }}
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
export default InvoiceList;
