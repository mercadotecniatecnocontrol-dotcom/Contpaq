import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FolderKanban, Wallet } from 'lucide-react';
import type { Cfdi, ControlPagoFactura } from '../types/fiscal';
import { useFiscal } from '../context/FiscalContext';
import { Money } from '../components/shared/Money';
import { formatShortDate } from '../utils/format';
import { exportToExcel } from '../utils/exportExcel';

const SIN_PROYECTO = 'Sin proyecto asignado';

interface FacturaProyecto {
  cfdi: Cfdi;
  baseMxn: number; // subtotal - descuento en MXN
  totalMxn: number;
  saldoMxn: number;
}

interface FilaProyecto {
  nombre: string;
  ingresos: number;
  gastos: number;
  porCobrar: number;
  porPagar: number;
  emitidas: FacturaProyecto[];
  recibidas: FacturaProyecto[];
}

const factor = (c: Cfdi) => (c.moneda === 'MXN' ? 1 : c.tipo_cambio || 1);

/** Saldo pendiente: PUE se considera pagada salvo que tenga plan o pagos en Control de pagos. */
function saldoDe(c: Cfdi, cp: ControlPagoFactura | undefined, pagadoRep: number): number {
  if (c.metodo_pago !== 'PPD' && !(cp && (cp.plan.length > 0 || cp.pagos.length > 0))) return 0;
  const pagadoCp = (cp?.pagos || []).reduce((s, p) => s + p.monto, 0);
  return Math.max(0, c.total - Math.max(pagadoCp, pagadoRep));
}

export const ResumenProyectosPage: React.FC = () => {
  const { db, activeEmpresa, navigate } = useFiscal();

  const cfdisEmpresa = useMemo(
    () =>
      db.cfdis.filter(
        (c) => c.empresa_id === activeEmpresa.id && !c.solo_en_sat && c.tipo === 'I' && c.estatus_sat !== 'cancelado',
      ),
    [db.cfdis, activeEmpresa.id],
  );
  const anios = useMemo(
    () => [...new Set(cfdisEmpresa.map((c) => c.fecha_fiscal.slice(0, 4)))].sort().reverse(),
    [cfdisEmpresa],
  );
  const [anio, setAnio] = useState<string>(() => anios[0] || String(new Date().getFullYear()));
  const [abierto, setAbierto] = useState<string | null>(null);

  const filas = useMemo(() => {
    const cps = new Map(
      (db.control_pagos || []).filter((c) => c.empresa_id === activeEmpresa.id).map((c) => [c.uuid, c]),
    );
    const rep = new Map<string, number>();
    for (const p of db.pagos) rep.set(p.uuid_documento, (rep.get(p.uuid_documento) || 0) + p.importe_pagado);

    const m = new Map<string, FilaProyecto>();
    for (const c of cfdisEmpresa) {
      if (anio !== 'todos' && !c.fecha_fiscal.startsWith(anio)) continue;
      const cp = cps.get(c.uuid);
      const nombre = cp?.proyecto || SIN_PROYECTO;
      const f = m.get(nombre) || { nombre, ingresos: 0, gastos: 0, porCobrar: 0, porPagar: 0, emitidas: [], recibidas: [] };
      const fx = factor(c);
      const item: FacturaProyecto = {
        cfdi: c,
        baseMxn: (c.subtotal - (c.descuento || 0)) * fx,
        totalMxn: c.total * fx,
        saldoMxn: saldoDe(c, cp, rep.get(c.uuid) || 0) * fx,
      };
      if (c.direccion === 'E') {
        f.ingresos += item.baseMxn;
        f.porCobrar += item.saldoMxn;
        f.emitidas.push(item);
      } else {
        f.gastos += item.baseMxn;
        f.porPagar += item.saldoMxn;
        f.recibidas.push(item);
      }
      m.set(nombre, f);
    }
    return [...m.values()].sort((a, b) =>
      a.nombre === SIN_PROYECTO ? 1 : b.nombre === SIN_PROYECTO ? -1 : b.ingresos - a.ingresos,
    );
  }, [cfdisEmpresa, db.control_pagos, db.pagos, activeEmpresa.id, anio]);

  const conProyecto = filas.filter((f) => f.nombre !== SIN_PROYECTO);
  const tot = conProyecto.reduce(
    (t, f) => ({
      ingresos: t.ingresos + f.ingresos,
      gastos: t.gastos + f.gastos,
      porCobrar: t.porCobrar + f.porCobrar,
      porPagar: t.porPagar + f.porPagar,
    }),
    { ingresos: 0, gastos: 0, porCobrar: 0, porPagar: 0 },
  );
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

  const exportar = () => {
    exportToExcel(
      filas.map((f) => ({
        Proyecto: f.nombre,
        'Facturas a clientes': f.emitidas.length,
        'Ingresos (MXN sin IVA)': Number(f.ingresos.toFixed(2)),
        'Facturas de proveedores': f.recibidas.length,
        'Gastos (MXN sin IVA)': Number(f.gastos.toFixed(2)),
        'Margen (MXN)': Number((f.ingresos - f.gastos).toFixed(2)),
        'Margen %': pct(f.ingresos - f.gastos, f.ingresos),
        'Por cobrar (MXN)': Number(f.porCobrar.toFixed(2)),
        'Por pagar (MXN)': Number(f.porPagar.toFixed(2)),
      })),
      `Resumen_por_proyecto_${activeEmpresa.rfc}_${anio}`,
      'Proyectos',
    );
  };

  const tarjeta = (titulo: string, valor: number, tono = 'text-slate-900', nota?: string) => (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{titulo}</p>
      <p className={`mt-1 text-xl font-bold ${tono}`}>
        <Money value={valor} />
      </p>
      {nota && <p className="mt-0.5 text-[11px] text-slate-400">{nota}</p>}
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Resumen por proyecto</h1>
          <p className="mt-1 text-sm text-slate-500">
            Ingresos, gastos, margen y saldos de cada proyecto de <strong>{activeEmpresa.razon_social}</strong>. Montos en
            MXN sin IVA; saldos con IVA.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={anio}
            onChange={(e) => setAnio(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
            aria-label="Año"
          >
            {anios.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
            <option value="todos">Todos los años</option>
          </select>
          <button type="button" onClick={exportar} className="btn btn-secondary" disabled={filas.length === 0}>
            <Download className="h-4 w-4" /> Exportar Excel
          </button>
        </div>
      </div>

      {conProyecto.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <FolderKanban className="mx-auto h-10 w-10 text-blue-500" />
          <p className="mt-3 text-base font-semibold text-slate-900">Todavía no hay facturas asignadas a proyectos</p>
          <p className="mx-auto mt-1 max-w-lg text-sm text-slate-500">
            En Control de pagos selecciona las facturas de un proyecto (clientes y proveedores) y usa{' '}
            <strong>Asignar proyecto</strong>. Aquí verás su margen y lo que falta por cobrar y pagar.
          </p>
          <button type="button" onClick={() => navigate('control_pagos')} className="btn btn-primary mt-4">
            <Wallet className="h-4 w-4" /> Ir a Control de pagos
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {tarjeta('Ingresos', tot.ingresos, 'text-slate-900', `${conProyecto.length} proyecto(s)`)}
          {tarjeta('Gastos', tot.gastos)}
          {tarjeta(
            'Margen',
            tot.ingresos - tot.gastos,
            tot.ingresos - tot.gastos >= 0 ? 'text-emerald-700' : 'text-rose-700',
            `${pct(tot.ingresos - tot.gastos, tot.ingresos)} % de los ingresos`,
          )}
          {tarjeta('Por cobrar', tot.porCobrar, 'text-amber-700')}
          {tarjeta('Por pagar', tot.porPagar, 'text-rose-700')}
        </div>
      )}

      {filas.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Proyecto</th>
                  <th className="px-4 py-3 text-right">Ingresos</th>
                  <th className="px-4 py-3 text-right">Gastos</th>
                  <th className="px-4 py-3 text-right">Margen</th>
                  <th className="px-4 py-3 text-right">Margen %</th>
                  <th className="px-4 py-3 text-right">Por cobrar</th>
                  <th className="px-4 py-3 text-right">Por pagar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filas.map((f) => {
                  const margen = f.ingresos - f.gastos;
                  const open = abierto === f.nombre;
                  return (
                    <React.Fragment key={f.nombre}>
                      <tr
                        className={`cursor-pointer hover:bg-slate-50 ${f.nombre === SIN_PROYECTO ? 'text-slate-500' : ''}`}
                        onClick={() => setAbierto(open ? null : f.nombre)}
                      >
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          <span className="inline-flex items-center gap-1.5">
                            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            {f.nombre}
                          </span>
                          <span className="block pl-6 text-[11px] font-normal text-slate-400">
                            {f.emitidas.length} a clientes · {f.recibidas.length} de proveedores
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Money value={f.ingresos} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Money value={f.gastos} />
                        </td>
                        <td className={`px-4 py-3 text-right font-semibold ${margen >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          <Money value={margen} />
                        </td>
                        <td className="px-4 py-3 text-right">{f.ingresos > 0 ? `${pct(margen, f.ingresos)} %` : '—'}</td>
                        <td className="px-4 py-3 text-right">
                          <Money value={f.porCobrar} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Money value={f.porPagar} />
                        </td>
                      </tr>
                      {open && (
                        <tr className="bg-slate-50/60">
                          <td colSpan={7} className="px-4 py-3">
                            <DetalleFacturas filas={[...f.emitidas, ...f.recibidas]} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

const DetalleFacturas: React.FC<{ filas: FacturaProyecto[] }> = ({ filas }) => {
  const { openCfdiDetail } = useFiscal();
  const orden = [...filas].sort((a, b) => b.cfdi.fecha_fiscal.localeCompare(a.cfdi.fecha_fiscal)).slice(0, 100);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs" data-no-cards>
        <thead className="text-left text-slate-500">
          <tr>
            <th className="py-1.5 pr-3">Fecha</th>
            <th className="py-1.5 pr-3">Tipo</th>
            <th className="py-1.5 pr-3">Folio</th>
            <th className="py-1.5 pr-3">Contraparte</th>
            <th className="py-1.5 pr-3 text-right">Sin IVA</th>
            <th className="py-1.5 text-right">Saldo</th>
          </tr>
        </thead>
        <tbody>
          {orden.map(({ cfdi, baseMxn, saldoMxn }) => (
            <tr
              key={cfdi.uuid}
              className="cursor-pointer border-t border-slate-200/70 hover:bg-white"
              onClick={(e) => {
                e.stopPropagation();
                openCfdiDetail(cfdi.uuid);
              }}
            >
              <td className="py-1.5 pr-3">{formatShortDate(cfdi.fecha_fiscal)}</td>
              <td className="py-1.5 pr-3">{cfdi.direccion === 'E' ? 'Cliente' : 'Proveedor'}</td>
              <td className="py-1.5 pr-3">{[cfdi.serie, cfdi.folio].filter(Boolean).join('-') || '—'}</td>
              <td className="py-1.5 pr-3">{cfdi.direccion === 'E' ? cfdi.nombre_receptor : cfdi.nombre_emisor}</td>
              <td className="py-1.5 pr-3 text-right">
                <Money value={baseMxn} />
              </td>
              <td className="py-1.5 text-right">
                <Money value={saldoMxn} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {filas.length > 100 && <p className="mt-2 text-[11px] text-slate-400">Se muestran las 100 más recientes.</p>}
    </div>
  );
};
