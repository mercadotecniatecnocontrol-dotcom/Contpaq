import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  FolderKanban,
  List,
  CheckCircle2,
  Clock3,
  Download,
  FileText,
  History,
  Paperclip,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type { Cfdi, ControlPagoFactura, ParcialidadPlan } from '../types/fiscal';
import { useFiscal } from '../context/FiscalContext';
import { formatDateTime, formatMoney, formatShortDate } from '../utils/format';
import { StatusBadge } from '../components/shared/StatusBadge';
import { exportToExcel } from '../utils/exportExcel';

type Estatus = 'pagado' | 'parcial' | 'pendiente';
const TOLERANCIA = 1;
const MAX_ARCHIVOS_BYTES = 3 * 1024 * 1024;

const r2 = (n: number) => Math.round(n * 100) / 100;
const hoy = () => new Date().toISOString().slice(0, 10);

function estatusDe(total: number, pagado: number): Estatus {
  if (pagado <= 0) return 'pendiente';
  if (pagado >= total - TOLERANCIA) return 'pagado';
  return 'parcial';
}

const ESTATUS_UI: Record<Estatus, { label: string; variant: 'success' | 'warning' | 'danger' }> = {
  pagado: { label: 'Pagado', variant: 'success' },
  parcial: { label: 'Parcial', variant: 'warning' },
  pendiente: { label: 'Pendiente', variant: 'danger' },
};

interface Fila {
  cfdi: Cfdi;
  cp?: ControlPagoFactura;
  pagado: number;
  saldo: number;
  pct: number;
  estatus: Estatus;
  proxima?: ParcialidadPlan;
  atrasada: boolean;
}

function leerArchivos(files: File[]): Promise<Array<{ nombre: string; base64: string }>> {
  return Promise.all(
    files.map(
      (f) =>
        new Promise<{ nombre: string; base64: string }>((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve({ nombre: f.name, base64: String(fr.result).split(',')[1] || '' });
          fr.onerror = () => reject(new Error(`No se pudo leer ${f.name}`));
          fr.readAsDataURL(f);
        }),
    ),
  );
}

function calcularFila(cfdi: Cfdi, cp: ControlPagoFactura | undefined): Fila {
  const total = r2(cfdi.total);
  const pagado = r2((cp?.pagos || []).reduce((s, p) => s + p.monto, 0));
  const saldo = Math.max(r2(total - pagado), 0);
  // Próxima parcialidad: la primera que aún no queda cubierta por lo pagado
  let acumulado = 0;
  let proxima: ParcialidadPlan | undefined;
  for (const p of cp?.plan || []) {
    acumulado += p.monto;
    if (acumulado > pagado + TOLERANCIA) {
      proxima = p;
      break;
    }
  }
  return {
    cfdi,
    cp,
    pagado,
    saldo,
    pct: total > 0 ? Math.min(100, Math.round((pagado / total) * 100)) : 0,
    estatus: estatusDe(total, pagado),
    proxima,
    atrasada: Boolean(proxima?.fecha_programada && proxima.fecha_programada < hoy()),
  };
}

export const ControlPagosPage: React.FC = () => {
  const { db, activeEmpresa, currentUser, ocultarMontos, controlPago, showToast } = useFiscal();
  const puedeEditar = currentUser.rol === 'propietario' || currentUser.rol === 'pagos';

  const [direccion, setDireccion] = useState<'R' | 'E'>('R');
  const [filtro, setFiltro] = useState<'todos' | Estatus>('todos');
  const [busqueda, setBusqueda] = useState('');
  const [limite, setLimite] = useState(150);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [vista, setVista] = useState<'lista' | 'calendario'>('lista');
  const [filtroProyecto, setFiltroProyecto] = useState<string>('todos');
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [asignando, setAsignando] = useState(false);

  const controles = useMemo(() => {
    const m = new Map<string, ControlPagoFactura>();
    for (const cp of db.control_pagos || []) if (cp.empresa_id === activeEmpresa.id) m.set(cp.uuid, cp);
    return m;
  }, [db.control_pagos, activeEmpresa.id]);

  const filasBase = useMemo(
    () =>
      db.cfdis
        .filter(
          (c) =>
            c.empresa_id === activeEmpresa.id &&
            c.direccion === direccion &&
            c.tipo === 'I' &&
            c.estatus_sat !== 'cancelado' &&
            c.total > 0,
        )
        .map((c) => calcularFila(c, controles.get(c.uuid)))
        .sort((a, b) => b.cfdi.fecha_fiscal.localeCompare(a.cfdi.fecha_fiscal)),
    [db.cfdis, activeEmpresa.id, direccion, controles],
  );

  const proyectos = useMemo(
    () =>
      [...new Set((db.control_pagos || []).filter((c) => c.empresa_id === activeEmpresa.id && c.proyecto).map((c) => c.proyecto as string))].sort(),
    [db.control_pagos, activeEmpresa.id],
  );

  const filas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return filasBase.filter((f) => {
      if (filtro !== 'todos' && f.estatus !== filtro) return false;
      if (filtroProyecto === 'sin' && f.cp?.proyecto) return false;
      if (filtroProyecto !== 'todos' && filtroProyecto !== 'sin' && f.cp?.proyecto !== filtroProyecto) return false;
      if (!q) return true;
      const c = f.cfdi;
      return [c.uuid, c.serie + c.folio, c.folio, c.rfc_emisor, c.nombre_emisor, c.rfc_receptor, c.nombre_receptor]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [filasBase, filtro, busqueda, filtroProyecto]);

  // La selección se limpia al cambiar de pestaña
  useEffect(() => setSeleccion(new Set()), [direccion]);
  const visibles = filas.slice(0, limite);
  const todasMarcadas = visibles.length > 0 && visibles.every((f) => seleccion.has(f.cfdi.uuid));
  const alternar = (uuid: string) =>
    setSeleccion((prev) => {
      const n = new Set(prev);
      if (n.has(uuid)) n.delete(uuid);
      else n.add(uuid);
      return n;
    });

  const asignarProyecto = async (nombre: string) => {
    const r = await controlPago({ accion: 'proyecto', uuids: [...seleccion], proyecto: nombre });
    if (!r.ok) {
      showToast(r.error || 'No se pudo asignar el proyecto');
      return;
    }
    showToast(nombre ? `${seleccion.size} factura(s) asignadas a "${nombre}".` : `Se quitó el proyecto de ${seleccion.size} factura(s).`);
    setSeleccion(new Set());
    setAsignando(false);
  };

  const resumen = useMemo(() => {
    const r = { pendiente: 0, parcial: 0, pagado: 0, saldoMxn: 0, atrasadas: 0 };
    for (const f of filasBase) {
      r[f.estatus] += 1;
      r.saldoMxn += f.saldo * (f.cfdi.moneda === 'MXN' ? 1 : f.cfdi.tipo_cambio || 1);
      if (f.atrasada) r.atrasadas += 1;
    }
    return r;
  }, [filasBase]);

  const contraparte = (c: Cfdi) =>
    direccion === 'R' ? { rfc: c.rfc_emisor, nombre: c.nombre_emisor } : { rfc: c.rfc_receptor, nombre: c.nombre_receptor };

  const exportarPendientes = () => {
    const rows = filasBase
      .filter((f) => f.estatus !== 'pagado')
      .map((f) => ({
        Fecha: f.cfdi.fecha_fiscal,
        Folio: `${f.cfdi.serie}${f.cfdi.folio}`,
        RFC: contraparte(f.cfdi).rfc,
        Nombre: contraparte(f.cfdi).nombre,
        'Método': f.cfdi.metodo_pago,
        Moneda: f.cfdi.moneda,
        Total: f.cfdi.total,
        Pagado: f.pagado,
        Saldo: f.saldo,
        '% pagado': f.pct,
        Estatus: ESTATUS_UI[f.estatus].label,
        'Próxima parcialidad': f.proxima ? `${f.proxima.numero} · ${f.proxima.fecha_programada || 'sin fecha'}` : '',
        Atrasada: f.atrasada ? 'Sí' : '',
        'Último movimiento': f.cp?.historial[0] ? `${f.cp.historial[0].accion} (${f.cp.historial[0].usuario})` : '',
        UUID: f.cfdi.uuid,
      }));
    exportToExcel(
      rows,
      `${direccion === 'R' ? 'Pendientes_de_pago' : 'Pendientes_de_cobro'}_${activeEmpresa.rfc}_${hoy()}`,
      direccion === 'R' ? 'Por pagar' : 'Por cobrar',
    );
  };

  const filaAbierta = abierta ? filasBase.find((f) => f.cfdi.uuid === abierta) : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Control de pagos</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Parcialidades, pagos y comprobantes por factura de{' '}
            <strong className="text-slate-700">{activeEmpresa.razon_social}</strong>.
            {!puedeEditar && ' Solo lectura para tu rol.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs" role="tablist" aria-label="Vista">
            {(
              [
                ['lista', 'Lista', List],
                ['calendario', 'Calendario', CalendarDays],
              ] as const
            ).map(([k, label, Icono]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={vista === k}
                onClick={() => setVista(k)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold cursor-pointer ${
                  vista === k ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icono className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={exportarPendientes}
            className="btn btn-secondary inline-flex items-center gap-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar pendientes (Excel)
          </button>
        </div>
      </div>

      {/* Pestañas */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs">
        {(
          [
            ['R', 'Por pagar (proveedores)'],
            ['E', 'Por cobrar (clientes)'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setDireccion(k);
              setLimite(150);
            }}
            className={`rounded-lg px-3 py-1.5 font-semibold cursor-pointer ${
              direccion === k ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Resumen */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] text-slate-500">Saldo {direccion === 'R' ? 'por pagar' : 'por cobrar'} (MXN)</p>
          <p className="mt-1 text-lg font-bold text-slate-900">{formatMoney(resumen.saldoMxn, ocultarMontos)}</p>
        </div>
        {(['pendiente', 'parcial', 'pagado'] as const).map((e) => (
          <button
            key={e}
            type="button"
            onClick={() => setFiltro(filtro === e ? 'todos' : e)}
            className={`rounded-2xl border bg-white p-4 text-left cursor-pointer ${
              filtro === e ? 'border-blue-400 ring-2 ring-blue-100' : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            <p className="text-[11px] text-slate-500">{ESTATUS_UI[e].label}</p>
            <p className="mt-1 text-lg font-bold text-slate-900">{resumen[e]}</p>
          </button>
        ))}
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] text-slate-500">Parcialidades atrasadas</p>
          <p className={`mt-1 text-lg font-bold ${resumen.atrasadas ? 'text-rose-600' : 'text-slate-900'}`}>
            {resumen.atrasadas}
          </p>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por RFC, nombre, folio o UUID"
            aria-label="Buscar facturas"
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs outline-none focus:border-blue-400"
          />
        </div>
        <select
          value={filtro}
          onChange={(e) => setFiltro(e.target.value as typeof filtro)}
          aria-label="Filtrar por estatus"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
        >
          <option value="todos">Todos los estatus</option>
          <option value="pendiente">Pendiente</option>
          <option value="parcial">Parcial</option>
          <option value="pagado">Pagado</option>
        </select>
        <select
          value={filtroProyecto}
          onChange={(e) => setFiltroProyecto(e.target.value)}
          aria-label="Filtrar por proyecto"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
        >
          <option value="todos">Todos los proyectos</option>
          <option value="sin">Sin proyecto</option>
          {proyectos.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {/* Acciones sobre varias facturas */}
      {seleccion.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs">
          <span className="font-semibold text-blue-900">{seleccion.size} factura(s) seleccionada(s)</span>
          {puedeEditar && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setAsignando(true)}>
              <FolderKanban className="h-3.5 w-3.5" /> Asignar proyecto
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSeleccion(new Set())}>
            Limpiar selección
          </button>
        </div>
      )}

      {vista === 'calendario' && (
        <CalendarioParcialidades filas={filas} contraparte={contraparte} onAbrir={setAbierta} />
      )}

      {/* Tabla */}
      <div className={`overflow-hidden rounded-2xl border border-slate-200 bg-white ${vista === 'lista' ? '' : 'hidden'}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label="Seleccionar todas las facturas visibles"
                    checked={todasMarcadas}
                    onChange={() =>
                      setSeleccion((prev) => {
                        const n = new Set(prev);
                        visibles.forEach((f) => (todasMarcadas ? n.delete(f.cfdi.uuid) : n.add(f.cfdi.uuid)));
                        return n;
                      })
                    }
                    className="h-4 w-4 cursor-pointer accent-blue-600"
                  />
                </th>
                <th className="px-4 py-3 font-semibold">Fecha / Folio</th>
                <th className="px-4 py-3 font-semibold">{direccion === 'R' ? 'Proveedor' : 'Cliente'}</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 text-right font-semibold">Pagado</th>
                <th className="px-4 py-3 text-right font-semibold">Saldo</th>
                <th className="px-4 py-3 font-semibold">Avance</th>
                <th className="px-4 py-3 font-semibold">Próxima parcialidad</th>
                <th className="px-4 py-3 font-semibold">Estatus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibles.map((f) => {
                const cp = contraparte(f.cfdi);
                return (
                  <tr
                    key={f.cfdi.uuid}
                    onClick={() => setAbierta(f.cfdi.uuid)}
                    className={`cursor-pointer hover:bg-slate-50/70 ${seleccion.has(f.cfdi.uuid) ? 'bg-blue-50/40' : ''}`}
                  >
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Seleccionar factura ${f.cfdi.serie}${f.cfdi.folio}`}
                        checked={seleccion.has(f.cfdi.uuid)}
                        onChange={() => alternar(f.cfdi.uuid)}
                        className="h-4 w-4 cursor-pointer accent-blue-600"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{formatShortDate(f.cfdi.fecha_fiscal)}</p>
                      <p className="text-[11px] text-slate-500">
                        {f.cfdi.serie}
                        {f.cfdi.folio || '—'} · {f.cfdi.metodo_pago || '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="max-w-[260px] truncate font-medium text-slate-800">{cp.nombre}</p>
                      <p className="text-[11px] text-slate-500">{cp.rfc}</p>
                      {f.cp?.proyecto && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          <FolderKanban className="h-3 w-3" /> {f.cp.proyecto}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">{formatMoney(f.cfdi.total, ocultarMontos, f.cfdi.moneda)}</td>
                    <td className="px-4 py-3 text-right">{formatMoney(f.pagado, ocultarMontos, f.cfdi.moneda)}</td>
                    <td className="px-4 py-3 text-right font-semibold">
                      {formatMoney(f.saldo, ocultarMontos, f.cfdi.moneda)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full ${f.estatus === 'pagado' ? 'bg-emerald-500' : 'bg-amber-500'}`}
                            style={{ width: `${f.pct}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-slate-500">{f.pct}%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {f.proxima ? (
                        <span className={f.atrasada ? 'font-semibold text-rose-600' : 'text-slate-700'}>
                          {f.proxima.numero}/{f.cp?.plan.length} ·{' '}
                          {f.proxima.fecha_programada ? formatShortDate(f.proxima.fecha_programada) : 'sin fecha'}
                          {f.atrasada && ' (atrasada)'}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge variant={ESTATUS_UI[f.estatus].variant} dot>
                        {ESTATUS_UI[f.estatus].label}
                      </StatusBadge>
                    </td>
                  </tr>
                );
              })}
              {filas.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No hay facturas {direccion === 'R' ? 'recibidas' : 'emitidas'} con estos filtros. Las facturas
                    aparecen aquí al cargar los XML en Sincronización.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {filas.length > limite && (
          <div className="border-t border-slate-100 p-3 text-center">
            <button
              type="button"
              onClick={() => setLimite(limite + 150)}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
            >
              Mostrar más ({filas.length - limite} restantes)
            </button>
          </div>
        )}
      </div>

      {asignando && (
        <AsignarProyecto
          cantidad={seleccion.size}
          proyectos={proyectos}
          onCancelar={() => setAsignando(false)}
          onGuardar={asignarProyecto}
        />
      )}

      {filaAbierta && (
        <DetallePagos
          proyectos={proyectos}
          fila={filaAbierta}
          contraparteNombre={contraparte(filaAbierta.cfdi).nombre}
          puedeEditar={puedeEditar}
          onClose={() => setAbierta(null)}
          enviar={async (payload) => {
            const r = await controlPago({ uuid: filaAbierta.cfdi.uuid, ...payload });
            if (!r.ok) showToast(r.error || 'No se pudo guardar');
            return r.ok;
          }}
        />
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Detalle de una factura: plan de parcialidades, pagos, comprobantes e historial
// ---------------------------------------------------------------------------
interface DetalleProps {
  proyectos: string[];
  fila: Fila;
  contraparteNombre: string;
  puedeEditar: boolean;
  onClose: () => void;
  enviar: (payload: Record<string, unknown>) => Promise<boolean>;
}

const DetallePagos: React.FC<DetalleProps> = ({ proyectos, fila, contraparteNombre, puedeEditar, onClose, enviar }) => {
  const [proyectoEdit, setProyectoEdit] = useState(fila.cp?.proyecto || '');
  const [viendo, setViendo] = useState<{ id: string; nombre: string; tipo: string } | null>(null);
  const { db, activeEmpresa, ocultarMontos } = useFiscal();
  const { cfdi, cp } = fila;
  const moneda = cfdi.moneda;
  const total = r2(cfdi.total);
  const m = (n: number) => formatMoney(n, ocultarMontos, moneda);

  const [guardando, setGuardando] = useState(false);
  const [editandoPlan, setEditandoPlan] = useState(false);
  const [planEdit, setPlanEdit] = useState<Array<{ porcentaje: string; monto: string; fecha: string }>>([]);
  const [nPartes, setNPartes] = useState('3');

  const [pago, setPago] = useState({
    fecha: hoy(),
    monto: String(fila.proxima ? Math.min(fila.proxima.monto, fila.saldo) : fila.saldo || ''),
    referencia: '',
    cuenta: '',
    comentario: '',
  });
  const [archivos, setArchivos] = useState<File[]>([]);

  const reps = db.pagos.filter((p) => p.empresa_id === cfdi.empresa_id && p.uuid_documento === cfdi.uuid);
  const repTotal = r2(reps.reduce((s, p) => s + p.importe_pagado, 0));

  const urlComprobante = (id: string) =>
    `/api/control-pagos/comprobante?empresaId=${encodeURIComponent(activeEmpresa.id)}&id=${encodeURIComponent(id)}`;

  const iniciarPlan = () => {
    const actual = cp?.plan || [];
    setPlanEdit(
      actual.length
        ? actual.map((p) => ({ porcentaje: String(p.porcentaje), monto: String(p.monto), fecha: p.fecha_programada }))
        : [],
    );
    setEditandoPlan(true);
  };

  const generarIguales = () => {
    const n = Math.max(1, Math.min(60, Math.floor(Number(nPartes) || 1)));
    const base = r2(total / n);
    const filas = Array.from({ length: n }, (_, i) => {
      const monto = i === n - 1 ? r2(total - base * (n - 1)) : base;
      return { porcentaje: String(r2((monto / total) * 100)), monto: String(monto), fecha: '' };
    });
    setPlanEdit(filas);
  };

  const sumaPlan = r2(planEdit.reduce((s, p) => s + (Number(p.monto) || 0), 0));

  const setFilaPlan = (i: number, campo: 'porcentaje' | 'monto' | 'fecha', valor: string) => {
    setPlanEdit((prev) =>
      prev.map((p, j) => {
        if (j !== i) return p;
        if (campo === 'porcentaje') {
          const pct = Number(valor) || 0;
          return { ...p, porcentaje: valor, monto: String(r2((total * pct) / 100)) };
        }
        if (campo === 'monto') {
          const mm = Number(valor) || 0;
          return { ...p, monto: valor, porcentaje: String(total > 0 ? r2((mm / total) * 100) : 0) };
        }
        return { ...p, fecha: valor };
      }),
    );
  };

  const guardarPlan = async () => {
    setGuardando(true);
    const ok = await enviar({
      accion: 'plan',
      plan: planEdit.map((p) => ({ monto: Number(p.monto) || 0, fecha_programada: p.fecha })),
    });
    setGuardando(false);
    if (ok) setEditandoPlan(false);
  };

  const pesoArchivos = archivos.reduce((s, f) => s + f.size, 0);

  const registrarPago = async () => {
    if (pesoArchivos > MAX_ARCHIVOS_BYTES) return;
    setGuardando(true);
    try {
      const archivosB64 = await leerArchivos(archivos);
      const ok = await enviar({
        accion: 'pago',
        pago: { ...pago, monto: Number(pago.monto) || 0 },
        archivos: archivosB64,
      });
      if (ok) {
        setArchivos([]);
        setPago({ fecha: hoy(), monto: '', referencia: '', cuenta: '', comentario: '' });
      }
    } finally {
      setGuardando(false);
    }
  };

  const agregarComprobantes = async (pagoId: string, files: File[]) => {
    if (files.length === 0) return;
    if (files.reduce((s, f) => s + f.size, 0) > MAX_ARCHIVOS_BYTES) {
      window.alert('Los archivos pesan más de 3 MB en total. Súbelos en varios envíos.');
      return;
    }
    setGuardando(true);
    try {
      await enviar({ accion: 'comprobantes', pagoId, archivos: await leerArchivos(files) });
    } finally {
      setGuardando(false);
    }
  };

  const eliminarPago = async (pagoId: string) => {
    const motivo = window.prompt('Motivo para eliminar este pago (queda en el historial):', '');
    if (!motivo) return;
    setGuardando(true);
    await enviar({ accion: 'eliminar_pago', pagoId, motivo });
    setGuardando(false);
  };

  const input =
    'w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-blue-400 disabled:bg-slate-50';

  return (
    <div className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
      <div className="animate-modal-pop flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl">
        {/* Encabezado */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              {cfdi.direccion === 'R' ? 'Factura de proveedor' : 'Factura a cliente'} · {cfdi.metodo_pago || '—'}
            </p>
            <h2 className="truncate text-base font-bold text-slate-900">{contraparteNombre}</h2>
            <p className="text-[11px] text-slate-500">
              {cfdi.serie}
              {cfdi.folio || 's/folio'} · {formatShortDate(cfdi.fecha_fiscal)} · {cfdi.uuid}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-5 text-xs">
          {/* Totales */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Total factura', m(total)],
              ['Pagado', m(fila.pagado)],
              ['Saldo', m(fila.saldo)],
              ['Avance', `${fila.pct}% · ${ESTATUS_UI[fila.estatus].label}`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">{k}</p>
                <p className="mt-0.5 text-sm font-bold text-slate-900">{v}</p>
              </div>
            ))}
          </div>

          {/* Proyecto */}
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center">
            <p className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <FolderKanban className="h-4 w-4 text-slate-400" /> Proyecto
            </p>
            {puedeEditar ? (
              <>
                <input
                  list="tc-proyectos"
                  value={proyectoEdit}
                  onChange={(e) => setProyectoEdit(e.target.value)}
                  placeholder="Ej. Remodelación EDS Palma Gorda"
                  maxLength={80}
                  aria-label="Proyecto de la factura"
                  className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5"
                />
                <datalist id="tc-proyectos">
                  {proyectos.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={guardando || proyectoEdit.trim() === (fila.cp?.proyecto || '')}
                  onClick={async () => {
                    setGuardando(true);
                    await enviar({ accion: 'proyecto', uuids: [cfdi.uuid], proyecto: proyectoEdit.trim() });
                    setGuardando(false);
                  }}
                >
                  Guardar
                </button>
              </>
            ) : (
              <span className="text-slate-600">{fila.cp?.proyecto || 'Sin proyecto asignado'}</span>
            )}
          </div>

          {/* Plan de parcialidades */}
          <section className="rounded-xl border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
              <h3 className="flex items-center gap-1.5 font-bold text-slate-800">
                <Clock3 className="h-4 w-4 text-blue-600" /> Plan de parcialidades
              </h3>
              {puedeEditar && !editandoPlan && (
                <button
                  type="button"
                  onClick={iniciarPlan}
                  className="rounded-lg px-2.5 py-1 font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
                >
                  {cp?.plan.length ? 'Modificar plan' : 'Dividir en parcialidades'}
                </button>
              )}
            </div>
            {!editandoPlan ? (
              cp?.plan.length ? (
                <table className="w-full text-left">
                  <thead className="text-slate-500">
                    <tr>
                      <th className="px-4 py-2 font-semibold">#</th>
                      <th className="px-4 py-2 font-semibold">Porcentaje</th>
                      <th className="px-4 py-2 text-right font-semibold">Monto</th>
                      <th className="px-4 py-2 font-semibold">Fecha programada</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cp.plan.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-2">{p.numero}</td>
                        <td className="px-4 py-2">{p.porcentaje}%</td>
                        <td className="px-4 py-2 text-right">{m(p.monto)}</td>
                        <td className="px-4 py-2">{p.fecha_programada || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="px-4 py-3 text-slate-500">Sin plan: la factura se paga en una sola exhibición.</p>
              )
            ) : (
              <div className="space-y-3 p-4">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-[11px] text-slate-600">
                    Número de pagos iguales
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={nPartes}
                      onChange={(e) => setNPartes(e.target.value)}
                      className={`${input} mt-1 w-24`}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={generarIguales}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Generar
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlanEdit([...planEdit, { porcentaje: '', monto: '', fecha: '' }])}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Agregar parcialidad
                  </button>
                </div>
                {planEdit.map((p, i) => (
                  <div key={i} className="grid grid-cols-[2rem_1fr_1fr_1fr_2rem] items-center gap-2">
                    <span className="text-slate-500">{i + 1}</span>
                    <input
                      aria-label={`Porcentaje ${i + 1}`}
                      placeholder="%"
                      value={p.porcentaje}
                      onChange={(e) => setFilaPlan(i, 'porcentaje', e.target.value)}
                      className={input}
                    />
                    <input
                      aria-label={`Monto ${i + 1}`}
                      placeholder="Monto"
                      value={p.monto}
                      onChange={(e) => setFilaPlan(i, 'monto', e.target.value)}
                      className={input}
                    />
                    <input
                      aria-label={`Fecha ${i + 1}`}
                      type="date"
                      value={p.fecha}
                      onChange={(e) => setFilaPlan(i, 'fecha', e.target.value)}
                      className={input}
                    />
                    <button
                      type="button"
                      aria-label={`Quitar parcialidad ${i + 1}`}
                      onClick={() => setPlanEdit(planEdit.filter((_, j) => j !== i))}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
                <p className={Math.abs(sumaPlan - total) > TOLERANCIA ? 'font-semibold text-rose-600' : 'text-emerald-700'}>
                  Suma del plan: {m(sumaPlan)} de {m(total)}
                  {Math.abs(sumaPlan - total) > TOLERANCIA && planEdit.length > 0 && ' — debe ser igual al total'}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditandoPlan(false)}
                    className="rounded-lg px-3 py-1.5 font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={guardando || (planEdit.length > 0 && Math.abs(sumaPlan - total) > TOLERANCIA)}
                    onClick={guardarPlan}
                    className="btn btn-primary btn-sm"
                  >
                    {planEdit.length === 0 ? 'Quitar plan' : 'Guardar plan'}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Pagos registrados */}
          <section className="rounded-xl border border-slate-200">
            <div className="border-b border-slate-100 px-4 py-2.5">
              <h3 className="flex items-center gap-1.5 font-bold text-slate-800">
                <Wallet className="h-4 w-4 text-blue-600" /> Pagos registrados
              </h3>
            </div>
            {cp?.pagos.length ? (
              <ul className="divide-y divide-slate-100">
                {cp.pagos.map((p) => (
                  <li key={p.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {m(p.monto)} · {formatShortDate(p.fecha)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {[p.referencia && `Ref. ${p.referencia}`, p.cuenta, `Registró ${p.registrado_por}`]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {p.comentario && <p className="mt-1 text-slate-600">{p.comentario}</p>}
                      </div>
                      {puedeEditar && (
                        <div className="flex items-center gap-1">
                          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 font-semibold text-blue-700 hover:bg-blue-50">
                            <Paperclip className="h-3.5 w-3.5" /> Agregar comprobante
                            <input
                              type="file"
                              multiple
                              accept="application/pdf,image/jpeg,image/png"
                              className="hidden"
                              onChange={(e) => {
                                void agregarComprobantes(p.id, Array.from(e.target.files || []));
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => eliminarPago(p.id)}
                            aria-label="Eliminar pago"
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>
                    {p.comprobantes.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {p.comprobantes.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setViendo(c)}
                            title="Ver comprobante"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5 text-slate-400" />
                            {c.nombre}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-slate-500">Aún no hay pagos registrados.</p>
            )}

            {puedeEditar && fila.saldo > 0 && (
              <div className="space-y-2 border-t border-slate-100 bg-slate-50/60 p-4">
                <p className="font-semibold text-slate-800">Registrar pago</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <label className="text-[11px] text-slate-600">
                    Fecha
                    <input
                      type="date"
                      value={pago.fecha}
                      onChange={(e) => setPago({ ...pago, fecha: e.target.value })}
                      className={`${input} mt-1`}
                    />
                  </label>
                  <label className="text-[11px] text-slate-600">
                    Monto ({moneda})
                    <input
                      value={pago.monto}
                      onChange={(e) => setPago({ ...pago, monto: e.target.value })}
                      className={`${input} mt-1`}
                    />
                  </label>
                  <label className="text-[11px] text-slate-600">
                    Referencia / movimiento
                    <input
                      value={pago.referencia}
                      onChange={(e) => setPago({ ...pago, referencia: e.target.value })}
                      className={`${input} mt-1`}
                    />
                  </label>
                  <label className="text-[11px] text-slate-600">
                    Banco / cuenta
                    <input
                      value={pago.cuenta}
                      onChange={(e) => setPago({ ...pago, cuenta: e.target.value })}
                      className={`${input} mt-1`}
                    />
                  </label>
                </div>
                <label className="block text-[11px] text-slate-600">
                  Comentario
                  <input
                    value={pago.comentario}
                    onChange={(e) => setPago({ ...pago, comentario: e.target.value })}
                    className={`${input} mt-1`}
                  />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50">
                    <Paperclip className="h-3.5 w-3.5" />
                    {archivos.length ? `${archivos.length} comprobante(s)` : 'Adjuntar comprobantes (PDF, JPG, PNG)'}
                    <input
                      type="file"
                      multiple
                      accept="application/pdf,image/jpeg,image/png"
                      className="hidden"
                      onChange={(e) => setArchivos(Array.from(e.target.files || []))}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={guardando || !(Number(pago.monto) > 0) || pesoArchivos > MAX_ARCHIVOS_BYTES}
                    onClick={registrarPago}
                    className="btn btn-primary btn-sm inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {guardando ? 'Guardando…' : 'Registrar pago'}
                  </button>
                </div>
                {pesoArchivos > MAX_ARCHIVOS_BYTES && (
                  <p className="font-semibold text-rose-600">
                    Los comprobantes pesan más de 3 MB en total. Adjunta menos y agrega el resto después.
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Complementos de pago del SAT (referencia) */}
          {reps.length > 0 && (
            <section className="rounded-xl border border-slate-200 p-4">
              <p className="font-bold text-slate-800">Complementos de pago (REP) en el SAT</p>
              <p className="mt-1 text-slate-600">
                {reps.length} complemento(s) por {m(repTotal)}.{' '}
                {Math.abs(repTotal - fila.pagado) > TOLERANCIA &&
                  'No coincide con los pagos registrados aquí: revisa si falta registrar algún pago o algún REP.'}
              </p>
            </section>
          )}

          {/* Historial */}
          <section className="rounded-xl border border-slate-200">
            <div className="border-b border-slate-100 px-4 py-2.5">
              <h3 className="flex items-center gap-1.5 font-bold text-slate-800">
                <History className="h-4 w-4 text-blue-600" /> Historial
              </h3>
            </div>
            {cp?.historial.length ? (
              <ul className="divide-y divide-slate-100">
                {cp.historial.map((h, i) => (
                  <li key={i} className="px-4 py-2">
                    <p>
                      <strong className="text-slate-800">{h.accion}</strong>{' '}
                      <span className="text-slate-500">
                        · {h.usuario} · {formatDateTime(h.fecha)}
                      </span>
                    </p>
                    <p className="text-slate-600">{h.detalle}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-slate-500">Sin movimientos.</p>
            )}
          </section>
        </div>
      </div>
      {viendo && <VistaComprobante archivo={viendo} url={urlComprobante(viendo.id)} onClose={() => setViendo(null)} />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Ver un comprobante sin descargarlo (imagen directa; PDF dibujado página por página)
// ---------------------------------------------------------------------------
const VistaComprobante: React.FC<{
  archivo: { nombre: string; tipo: string };
  url: string;
  onClose: () => void;
}> = ({ archivo, url, onClose }) => {
  const [estado, setEstado] = useState<'cargando' | 'listo' | 'error'>('cargando');
  const [imagenes, setImagenes] = useState<string[]>([]);
  const [totalPaginas, setTotalPaginas] = useState(0);
  const [descarga, setDescarga] = useState('');

  useEffect(() => {
    let vivo = true;
    let objeto = '';
    (async () => {
      try {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        objeto = URL.createObjectURL(blob);
        if (!vivo) return;
        setDescarga(objeto);
        if (archivo.tipo === 'application/pdf') {
          const { renderPdfPaginas } = await import('../services/pdfExtractor');
          const r = await renderPdfPaginas(await blob.arrayBuffer(), 5);
          if (!vivo) return;
          setImagenes(r.imagenes);
          setTotalPaginas(r.total);
        } else {
          setImagenes([objeto]);
          setTotalPaginas(1);
        }
        setEstado('listo');
      } catch {
        if (vivo) setEstado('error');
      }
    })();
    return () => {
      vivo = false;
      if (objeto) URL.revokeObjectURL(objeto);
    };
  }, [url, archivo.tipo]);

  return (
    <div className="animate-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[2px]">
      <div className="animate-modal-pop flex max-h-[94vh] w-full max-w-3xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <h3 className="truncate text-sm font-bold text-slate-900">{archivo.nombre}</h3>
          <div className="flex items-center gap-2">
            {descarga && (
              <a href={descarga} download={archivo.nombre} className="btn btn-secondary btn-sm">
                <Download className="h-3.5 w-3.5" /> Descargar
              </a>
            )}
            <button type="button" onClick={onClose} aria-label="Cerrar" className="btn btn-secondary btn-icon">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto bg-slate-100 p-4">
          {estado === 'cargando' && <p className="py-16 text-center text-xs text-slate-500">Cargando comprobante…</p>}
          {estado === 'error' && (
            <p className="py-16 text-center text-xs text-rose-600">
              No se pudo mostrar el comprobante. Intenta descargarlo o vuelve a abrirlo.
            </p>
          )}
          {estado === 'listo' && (
            <div className="space-y-3">
              {imagenes.map((src, i) => (
                <img key={i} src={src} alt={`${archivo.nombre} · página ${i + 1}`} className="mx-auto w-full max-w-2xl rounded-lg bg-white shadow" />
              ))}
              {totalPaginas > imagenes.length && (
                <p className="text-center text-[11px] text-slate-500">
                  Se muestran {imagenes.length} de {totalPaginas} páginas. Descarga el archivo para verlo completo.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Asignar un proyecto a varias facturas
// ---------------------------------------------------------------------------
const AsignarProyecto: React.FC<{
  cantidad: number;
  proyectos: string[];
  onCancelar: () => void;
  onGuardar: (nombre: string) => Promise<void>;
}> = ({ cantidad, proyectos, onCancelar, onGuardar }) => {
  const [nombre, setNombre] = useState('');
  const [guardando, setGuardando] = useState(false);
  const guardar = async (valor: string) => {
    setGuardando(true);
    await onGuardar(valor);
    setGuardando(false);
  };
  return (
    <div className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
      <div className="animate-modal-pop w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-bold text-slate-900">Asignar proyecto</h3>
          <button type="button" onClick={onCancelar} aria-label="Cerrar" className="btn btn-secondary btn-icon">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Se asignará a {cantidad} factura(s). Escribe un proyecto nuevo o elige uno existente.
        </p>
        <input
          autoFocus
          list="tc-proyectos-asignar"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          maxLength={80}
          placeholder="Nombre del proyecto"
          aria-label="Nombre del proyecto"
          className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && nombre.trim()) void guardar(nombre.trim());
          }}
        />
        <datalist id="tc-proyectos-asignar">
          {proyectos.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        {proyectos.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {proyectos.slice(0, 8).map((p) => (
              <button key={p} type="button" onClick={() => setNombre(p)} className="btn btn-secondary btn-sm">
                {p}
              </button>
            ))}
          </div>
        )}
        <div className="mt-5 flex flex-wrap justify-between gap-2">
          <button type="button" className="btn btn-secondary" disabled={guardando} onClick={() => void guardar('')}>
            Quitar proyecto
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary" onClick={onCancelar}>
              Cancelar
            </button>
            <button type="button" className="btn btn-primary" disabled={guardando || !nombre.trim()} onClick={() => void guardar(nombre.trim())}>
              Asignar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Calendario mensual de parcialidades pendientes
// ---------------------------------------------------------------------------
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MESES_CAL = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

const CalendarioParcialidades: React.FC<{
  filas: Fila[];
  contraparte: (c: Cfdi) => { rfc: string; nombre: string };
  onAbrir: (uuid: string) => void;
}> = ({ filas, contraparte, onAbrir }) => {
  const { ocultarMontos } = useFiscal();
  const [mes, setMes] = useState(() => hoy().slice(0, 7));
  const [y, m] = mes.split('-').map(Number);
  const mover = (d: number) => {
    const f = new Date(Date.UTC(y, m - 1 + d, 1));
    setMes(f.toISOString().slice(0, 7));
  };

  // Parcialidades aún no cubiertas por lo pagado, agrupadas por día
  const porDia = useMemo(() => {
    const mapa = new Map<string, Array<{ fila: Fila; p: ParcialidadPlan }>>();
    for (const f of filas) {
      let acumulado = 0;
      for (const p of f.cp?.plan || []) {
        acumulado += p.monto;
        if (acumulado <= f.pagado + TOLERANCIA || !p.fecha_programada) continue;
        const lista = mapa.get(p.fecha_programada) || [];
        lista.push({ fila: f, p });
        mapa.set(p.fecha_programada, lista);
      }
    }
    return mapa;
  }, [filas]);

  const primerDia = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const diasMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const celdas: Array<string | null> = [
    ...Array.from({ length: primerDia }, () => null),
    ...Array.from({ length: diasMes }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`),
  ];
  while (celdas.length % 7) celdas.push(null);
  const hoyIso = hoy();
  const totalMes = [...porDia.entries()]
    .filter(([d]) => d.startsWith(mes))
    .reduce((t, [, l]) => t + l.reduce((s, x) => s + x.p.monto * (x.fila.cfdi.moneda === 'MXN' ? 1 : x.fila.cfdi.tipo_cambio || 1), 0), 0);
  const atrasadasAntes = [...porDia.keys()].filter((d) => d < `${mes}-01` && d < hoyIso).length;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => mover(-1)} aria-label="Mes anterior" className="btn btn-secondary btn-icon">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <p className="min-w-[150px] text-center text-sm font-bold text-slate-900">
            {MESES_CAL[m - 1]} {y}
          </p>
          <button type="button" onClick={() => mover(1)} aria-label="Mes siguiente" className="btn btn-secondary btn-icon">
            <ChevronRight className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setMes(hoyIso.slice(0, 7))} className="btn btn-secondary btn-sm">
            Hoy
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Por vencer este mes: <strong className="text-slate-800">{formatMoney(totalMes, ocultarMontos)}</strong> (MXN)
          {atrasadasAntes > 0 && <span className="ml-2 font-semibold text-rose-600">· {atrasadasAntes} día(s) con atrasos en meses anteriores</span>}
        </p>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[720px] grid-cols-7 text-[11px]">
          {DIAS.map((d) => (
            <div key={d} className="border-b border-slate-100 bg-slate-50 px-2 py-1.5 font-semibold text-slate-500">
              {d}
            </div>
          ))}
          {celdas.map((dia, i) => {
            const items = dia ? porDia.get(dia) || [] : [];
            const atrasado = dia !== null && dia < hoyIso;
            return (
              <div
                key={i}
                className={`min-h-[92px] border-b border-r border-slate-100 p-1.5 ${dia ? '' : 'bg-slate-50/50'} ${
                  dia === hoyIso ? 'bg-blue-50/60' : ''
                }`}
              >
                {dia && <p className={`mb-1 font-semibold ${dia === hoyIso ? 'text-blue-700' : 'text-slate-400'}`}>{Number(dia.slice(8))}</p>}
                <div className="space-y-1">
                  {items.slice(0, 3).map(({ fila, p }) => (
                    <button
                      key={`${fila.cfdi.uuid}-${p.id}`}
                      type="button"
                      onClick={() => onAbrir(fila.cfdi.uuid)}
                      title={`${contraparte(fila.cfdi).nombre} · parcialidad ${p.numero} de ${fila.cp?.plan.length}`}
                      className={`block w-full truncate rounded-md px-1.5 py-1 text-left cursor-pointer ${
                        atrasado ? 'bg-rose-50 text-rose-700 hover:bg-rose-100' : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      <span className="font-semibold">{formatMoney(p.monto, ocultarMontos, fila.cfdi.moneda)}</span>{' '}
                      {contraparte(fila.cfdi).nombre}
                    </button>
                  ))}
                  {items.length > 3 && <p className="px-1 text-slate-400">+{items.length - 3} más</p>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {porDia.size === 0 && (
        <p className="px-4 py-6 text-center text-xs text-slate-500">
          No hay parcialidades programadas. Abre una factura y usa "Dividir en parcialidades" con fechas.
        </p>
      )}
    </div>
  );
};
