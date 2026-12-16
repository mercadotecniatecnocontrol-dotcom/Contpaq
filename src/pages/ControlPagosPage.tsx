import React, { useMemo, useState } from 'react';
import {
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
import { formatDateTime, formatMoney } from '../utils/format';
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

const ESTATUS_UI: Record<Estatus, { label: string; cls: string }> = {
  pagado: { label: 'Pagado', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  parcial: { label: 'Parcial', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  pendiente: { label: 'Pendiente', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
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

  const filas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return filasBase.filter((f) => {
      if (filtro !== 'todos' && f.estatus !== filtro) return false;
      if (!q) return true;
      const c = f.cfdi;
      return [c.uuid, c.serie + c.folio, c.folio, c.rfc_emisor, c.nombre_emisor, c.rfc_receptor, c.nombre_receptor]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [filasBase, filtro, busqueda]);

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
        <button
          type="button"
          onClick={exportarPendientes}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Exportar pendientes (Excel)
        </button>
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
      </div>

      {/* Tabla */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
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
              {filas.slice(0, limite).map((f) => {
                const cp = contraparte(f.cfdi);
                return (
                  <tr
                    key={f.cfdi.uuid}
                    onClick={() => setAbierta(f.cfdi.uuid)}
                    className="cursor-pointer hover:bg-slate-50/70"
                  >
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{f.cfdi.fecha_fiscal}</p>
                      <p className="text-[11px] text-slate-500">
                        {f.cfdi.serie}
                        {f.cfdi.folio || '—'} · {f.cfdi.metodo_pago || '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="max-w-[260px] truncate font-medium text-slate-800">{cp.nombre}</p>
                      <p className="text-[11px] text-slate-500">{cp.rfc}</p>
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
                          {f.proxima.numero}/{f.cp?.plan.length} · {f.proxima.fecha_programada || 'sin fecha'}
                          {f.atrasada && ' (atrasada)'}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ESTATUS_UI[f.estatus].cls}`}
                      >
                        {ESTATUS_UI[f.estatus].label}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {filas.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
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

      {filaAbierta && (
        <DetallePagos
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
  fila: Fila;
  contraparteNombre: string;
  puedeEditar: boolean;
  onClose: () => void;
  enviar: (payload: Record<string, unknown>) => Promise<boolean>;
}

const DetallePagos: React.FC<DetalleProps> = ({ fila, contraparteNombre, puedeEditar, onClose, enviar }) => {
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
              {cfdi.folio || 's/folio'} · {cfdi.fecha_fiscal} · {cfdi.uuid}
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
                    className="rounded-lg bg-blue-600 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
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
                          {m(p.monto)} · {p.fecha}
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
                          <a
                            key={c.id}
                            href={urlComprobante(c.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                          >
                            <FileText className="h-3.5 w-3.5 text-slate-400" />
                            {c.nombre}
                          </a>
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
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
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
    </div>
  );
};
