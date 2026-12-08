import React, { useMemo, useState } from 'react';
import {
  X,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Receipt,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Building2,
  CreditCard,
  Briefcase,
  LayoutGrid,
  List,
  Maximize2,
  Minimize2,
  Truck,
} from 'lucide-react';
import { useFiscal } from '../../context/FiscalContext';
import { getCfdiPaidAndBalanceMxn } from '../../services/fiscalCalculations';
import {
  CATALOGO_FORMA_PAGO,
  CATALOGO_REGIMEN,
  CATALOGO_TIPO_CFDI,
  CATALOGO_TIPO_RELACION,
  CATALOGO_USO_CFDI,
  formatDateTime,
  formatShortDate,
} from '../../utils/format';
import { downloadSingleCfdiXml, exportToExcel } from '../../utils/exportExcel';
import { Money } from './Money';
import { estatusSatBadge, StatusBadge } from './StatusBadge';

export const CfdiDetailModal: React.FC = () => {
  const { db, activeEmpresa, selectedCfdiUuid, closeCfdiDetail, openCfdiPdf, openCfdiDetail } =
    useFiscal();
  const [expanded, setExpanded] = useState(false);
  const [copiedUuid, setCopiedUuid] = useState(false);
  const [conceptosView, setConceptosView] = useState<'tabla' | 'tarjetas'>('tabla');

  const cfdiByUuid = useMemo(
    () => new Map(db.cfdis.map((c) => [c.uuid, c])),
    [db.cfdis],
  );

  if (!selectedCfdiUuid) return null;

  const cfdi = cfdiByUuid.get(selectedCfdiUuid);
  if (!cfdi) return null;

  const conceptos = db.conceptos.filter((c) => c.uuid === cfdi.uuid);
  const relaciones = db.relaciones.filter(
    (r) => r.uuid === cfdi.uuid || r.uuid_relacionado === cfdi.uuid,
  );
  const pagosAplicados = db.pagos.filter(
    (p) => p.uuid_documento === cfdi.uuid || p.uuid_pago === cfdi.uuid,
  );

  const balanceInfo = getCfdiPaidAndBalanceMxn(
    cfdi,
    db.pagos.filter((p) => p.empresa_id === cfdi.empresa_id),
    cfdiByUuid,
  );

  const effectiveConceptos =
    conceptos.length > 0
      ? conceptos
      : [
          {
            id: 'con-fallback',
            uuid: cfdi.uuid,
            clave_prod_serv: '84111506',
            descripcion:
              cfdi.tipo === 'P'
                ? 'Pago (Complemento para recepción de pagos 2.0)'
                : cfdi.tipo === 'N'
                  ? 'Pago de nómina'
                  : 'Concepto general del comprobante fiscal',
            cantidad: 1,
            unidad: 'ACT',
            valor_unitario: cfdi.subtotal,
            importe: cfdi.subtotal,
            objeto_imp: '02' as const,
          },
        ];

  const handleCopyUuid = () => {
    void navigator.clipboard?.writeText(cfdi.uuid);
    setCopiedUuid(true);
    setTimeout(() => setCopiedUuid(false), 1800);
  };

  const handleExportConceptosXls = () => {
    exportToExcel(
      effectiveConceptos.map((con, idx) => ({
        '#': idx + 1,
        UUID: cfdi.uuid,
        'Serie-Folio': `${cfdi.serie}-${cfdi.folio}`,
        'Clave SAT': con.clave_prod_serv,
        Descripción: con.descripcion,
        Cantidad: con.cantidad,
        Unidad: con.unidad,
        'Valor unitario': con.valor_unitario,
        Importe: con.importe,
        Moneda: cfdi.moneda,
        'Objeto impuesto': con.objeto_imp,
      })),
      `Conceptos_${cfdi.serie}_${cfdi.folio}_${cfdi.uuid.slice(0, 8)}`,
      'Conceptos',
    );
  };

  return (
    <div className="no-print animate-modal-backdrop fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]">
      <div
        className={`animate-drawer-right flex h-full w-full flex-col bg-white shadow-2xl transition-[max-width] duration-200 ${
          expanded ? 'max-w-5xl' : 'max-w-2xl'
        }`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">
                {cfdi.direccion === 'E' ? 'Emitido' : 'Recibido'} ·{' '}
                {CATALOGO_TIPO_CFDI[cfdi.tipo] || cfdi.tipo}
              </span>
              {estatusSatBadge(cfdi.estatus_sat)}
              <StatusBadge variant="info">CFDI {cfdi.version}</StatusBadge>
              {balanceInfo.estadoPago === 'pendiente' && (
                <StatusBadge variant="warning" dot>
                  Pendiente de pago
                </StatusBadge>
              )}
              {balanceInfo.estadoPago === 'parcial' && (
                <StatusBadge variant="info" dot>
                  Pago parcial
                </StatusBadge>
              )}
              {balanceInfo.estadoPago === 'pagado' && (
                <StatusBadge variant="success" dot>
                  Pagado
                </StatusBadge>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">
                {cfdi.serie}-{cfdi.folio}{' '}
                <span className="font-mono-code text-xs font-normal text-slate-500 break-all">
                  {cfdi.uuid}
                </span>
              </h3>
              <button
                type="button"
                onClick={handleCopyUuid}
                title="Copiar UUID al portapapeles"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                {copiedUuid ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    <span className="text-emerald-700">Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copiar UUID</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Contraer panel' : 'Expandir panel'}
              className="hidden rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:inline-flex sm:items-center sm:gap-1 cursor-pointer"
            >
              {expanded ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>Contraer</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span>Expandir</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={closeCfdiDetail}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Acciones rápidas */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openCfdiPdf(cfdi.uuid)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" />
              Descargar / Imprimir PDF
            </button>
            <button
              type="button"
              onClick={() => downloadSingleCfdiXml(cfdi, conceptos)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Descargar XML
            </button>
          </div>

          {/* Alerta de trámite de cancelación cuando aplica */}
          {cfdi.estatus_sat === 'en_cancelacion' && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 text-xs text-amber-950">
              <p className="font-bold">Comprobante en proceso de cancelación ante el SAT</p>
              <p className="mt-1 text-amber-900">
                {cfdi.estatus_proceso_cancelacion ||
                  'Solicitud enviada; sujeta a plazo de aceptación o rechazo de 72 horas hábiles en Buzón Tributario.'}
                {cfdi.motivo_cancelacion ? ` · Motivo SAT: ${cfdi.motivo_cancelacion}` : ''}
                {cfdi.folio_sustitucion ? ` · Sustitución: ${cfdi.folio_sustitucion}` : ''}
              </p>
            </div>
          )}

          {/* Emisor & Receptor */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <Building2 className="h-3.5 w-3.5" /> Emisor
              </div>
              <p className="mt-1.5 text-sm font-semibold text-slate-900">{cfdi.nombre_emisor}</p>
              <p className="font-mono-code text-xs text-slate-600">{cfdi.rfc_emisor}</p>
              <p className="mt-1 text-xs text-slate-500">
                Régimen: {cfdi.regimen_emisor} ·{' '}
                {CATALOGO_REGIMEN[cfdi.regimen_emisor] || cfdi.regimen_emisor}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Lugar de expedición: C.P.{' '}
                {cfdi.lugar_expedicion ||
                  (cfdi.direccion === 'E' ? activeEmpresa.codigo_postal : '—')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <Building2 className="h-3.5 w-3.5" /> Receptor
              </div>
              <p className="mt-1.5 text-sm font-semibold text-slate-900">{cfdi.nombre_receptor}</p>
              <p className="font-mono-code text-xs text-slate-600">{cfdi.rfc_receptor}</p>
              <p className="mt-1 text-xs text-slate-500">
                Régimen: {cfdi.regimen_receptor} ·{' '}
                {CATALOGO_REGIMEN[cfdi.regimen_receptor] || cfdi.regimen_receptor}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Uso CFDI: {CATALOGO_USO_CFDI[cfdi.uso_cfdi] || cfdi.uso_cfdi}
                {cfdi.domicilio_fiscal_receptor
                  ? ` · Domicilio C.P. ${cfdi.domicilio_fiscal_receptor}`
                  : ''}
              </p>
            </div>
          </div>

          {/* Datos fiscales y pago */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-3">
            <div>
              <span className="text-[11px] text-slate-500">Fecha de emisión</span>
              <p className="text-xs font-medium text-slate-900">{formatDateTime(cfdi.fecha_emision)}</p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Fecha timbrado</span>
              <p className="text-xs font-medium text-slate-900">{formatDateTime(cfdi.fecha_timbrado)}</p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Certificado / Exportación</span>
              <p className="font-mono-code text-xs font-medium text-slate-900">
                {cfdi.no_certificado || '000010000005'} · Exp. {cfdi.exportacion || '01'}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Método de pago</span>
              <p className="text-xs font-medium text-slate-900">
                {cfdi.metodo_pago === 'PUE'
                  ? 'PUE - Pago en una sola exhibición'
                  : cfdi.metodo_pago === 'PPD'
                    ? 'PPD - Pago en parcialidades o diferido'
                    : '—'}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Forma de pago</span>
              <p className="text-xs font-medium text-slate-900">
                {CATALOGO_FORMA_PAGO[cfdi.forma_pago] || cfdi.forma_pago || '—'}
              </p>
            </div>
            <div>
              <span className="text-[11px] text-slate-500">Moneda / T.C.</span>
              <p className="text-xs font-medium text-slate-900">
                {cfdi.moneda} {cfdi.moneda !== 'MXN' ? `(T.C. ${cfdi.tipo_cambio})` : ''}
                {cfdi.fecha_cancelacion ? ` · Canc. ${formatShortDate(cfdi.fecha_cancelacion)}` : ''}
              </p>
            </div>
          </div>

          {/* Desglose financiero + Importe pagado y Pendiente de pago */}
          <div className="rounded-xl border border-slate-200 p-4">
            <h4 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Desglose de importes, impuestos y saldo
            </h4>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <span className="text-xs text-slate-500">Subtotal</span>
                <p className="text-sm font-semibold text-slate-900">
                  <Money value={cfdi.subtotal} moneda={cfdi.moneda} />
                </p>
              </div>
              <div>
                <span className="text-xs text-slate-500">Descuento</span>
                <p className="text-sm font-semibold text-slate-900">
                  <Money value={cfdi.descuento} moneda={cfdi.moneda} />
                </p>
              </div>
              <div>
                <span className="text-xs text-slate-500">IVA Trasladado (MXN)</span>
                <p className="text-sm font-semibold text-slate-900">
                  <Money value={cfdi.iva_trasladado} />
                </p>
              </div>
              <div>
                <span className="text-xs text-slate-500">IVA Retenido (MXN)</span>
                <p className="text-sm font-semibold text-slate-900">
                  <Money value={cfdi.iva_retenido} />
                </p>
              </div>
              <div>
                <span className="text-xs text-slate-500">ISR Retenido (MXN)</span>
                <p className="text-sm font-semibold text-slate-900">
                  <Money value={cfdi.isr_retenido} />
                </p>
              </div>
              <div className="rounded-lg bg-blue-50/70 px-3 py-1.5">
                <span className="text-xs font-medium text-blue-700">Total MXN</span>
                <p className="text-base font-bold text-blue-900">
                  <Money value={cfdi.total_mxn} />
                </p>
              </div>
            </div>

            {balanceInfo.estadoPago !== 'na' && (
              <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
                <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3 py-2">
                  <span className="text-[11px] font-medium text-emerald-800">Importe pagado</span>
                  <p className="text-sm font-bold text-emerald-700">
                    <Money value={balanceInfo.pagadoMxn} />
                  </p>
                </div>
                <div
                  className={`rounded-xl border px-3 py-2 ${
                    balanceInfo.saldoMxn > 0.5
                      ? 'border-amber-200 bg-amber-50/50'
                      : 'border-slate-200 bg-slate-50'
                  }`}
                >
                  <span className="text-[11px] font-medium text-slate-600">Pendiente de pago</span>
                  <p
                    className={`text-sm font-bold ${
                      balanceInfo.saldoMxn > 0.5 ? 'text-amber-800' : 'text-slate-800'
                    }`}
                  >
                    <Money value={balanceInfo.saldoMxn} />
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Conceptos (con alternador Tarjetas | Tabla + botón Descargar XLS) */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Receipt className="h-3.5 w-3.5" /> Conceptos ({effectiveConceptos.length})
              </h4>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setConceptosView('tarjetas')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 cursor-pointer ${
                      conceptosView === 'tarjetas'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    <LayoutGrid className="h-3 w-3" />
                    Tarjetas
                  </button>
                  <button
                    type="button"
                    onClick={() => setConceptosView('tabla')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 cursor-pointer ${
                      conceptosView === 'tabla'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    <List className="h-3 w-3" />
                    Tabla
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleExportConceptosXls}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Descargar XLS
                </button>
              </div>
            </div>

            {conceptosView === 'tarjetas' ? (
              <div className="space-y-2">
                {effectiveConceptos.map((con) => (
                  <div
                    key={con.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {con.cantidad}x · {con.descripcion}
                        </p>
                        <p className="mt-0.5 font-mono-code text-[11px] text-slate-500">
                          Clave SAT: {con.clave_prod_serv} · Unidad: {con.unidad} · Objeto imp:{' '}
                          {con.objeto_imp}
                        </p>
                      </div>
                      <div className="text-right whitespace-nowrap">
                        <p className="font-bold text-slate-900">
                          <Money value={con.importe} moneda={cfdi.moneda} />
                        </p>
                        <p className="text-[11px] text-slate-500">
                          P.U. <Money value={con.valor_unitario} moneda={cfdi.moneda} />
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-medium">Clave SAT</th>
                      <th className="px-3 py-2 font-medium">Descripción</th>
                      <th className="px-3 py-2 text-right font-medium">Cant.</th>
                      <th className="px-3 py-2 text-right font-medium">P. Unitario</th>
                      <th className="px-3 py-2 text-right font-medium">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {effectiveConceptos.map((con) => (
                      <tr key={con.id}>
                        <td className="px-3 py-2 font-mono-code text-slate-600">
                          {con.clave_prod_serv}
                        </td>
                        <td className="px-3 py-2 text-slate-800">{con.descripcion}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                          {con.cantidad}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">
                          <Money value={con.valor_unitario} moneda={cfdi.moneda} />
                        </td>
                        <td className="px-3 py-2 text-right font-medium text-slate-900">
                          <Money value={con.importe} moneda={cfdi.moneda} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* CFDI Relacionados */}
          <div>
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Link2 className="h-3.5 w-3.5" /> UUID relacionados ({relaciones.length})
            </h4>
            {relaciones.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-500">
                Sin comprobantes relacionados registrados.
              </p>
            ) : (
              <div className="space-y-2">
                {relaciones.map((r) => {
                  const otherUuid = r.uuid === cfdi.uuid ? r.uuid_relacionado : r.uuid;
                  const exists = cfdiByUuid.has(otherUuid);
                  return (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-medium text-slate-800">
                          {CATALOGO_TIPO_RELACION[r.tipo_relacion] || `Tipo ${r.tipo_relacion}`}
                        </span>
                        <p className="font-mono-code text-[11px] text-slate-500">{otherUuid}</p>
                      </div>
                      {exists && (
                        <button
                          type="button"
                          onClick={() => openCfdiDetail(otherUuid)}
                          className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
                        >
                          Abrir relacionado
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Pagos aplicados (REP) */}
          <div>
            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <CreditCard className="h-3.5 w-3.5" /> Complementos de pago aplicados (
              {pagosAplicados.length})
            </h4>
            {pagosAplicados.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-500">
                Sin pagos (REP) ligados a este comprobante.
              </p>
            ) : (
              <div className="space-y-2">
                {pagosAplicados.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        Parcialidad #{p.num_parcialidad} · Fecha pago: {formatShortDate(p.fecha_pago)}
                      </span>
                      <span className="font-semibold text-emerald-700">
                        Pagado: <Money value={p.importe_pagado} />
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
                      <span>
                        REP: <span className="font-mono-code">{p.uuid_pago}</span>
                      </span>
                      <span>
                        Saldo insoluto: <Money value={p.saldo_insoluto} />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Complemento Nómina 1.2 (si existe) */}
          {cfdi.nomina_info && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4">
              <h4 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-800">
                <Briefcase className="h-3.5 w-3.5" /> Complemento Nómina 1.2 ({cfdi.nomina_info.tipo_nomina})
              </h4>
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-[11px] text-slate-500">Periodo pagado</span>
                  <p className="font-medium text-slate-900">
                    {formatShortDate(cfdi.nomina_info.fecha_inicial)} —{' '}
                    {formatShortDate(cfdi.nomina_info.fecha_final)}
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Fecha de pago / Días</span>
                  <p className="font-medium text-slate-900">
                    {formatShortDate(cfdi.nomina_info.fecha_pago)} ({cfdi.nomina_info.num_dias_pagados} d)
                  </p>
                </div>
                {cfdi.nomina_info.curp && (
                  <div>
                    <span className="text-[11px] text-slate-500">CURP / Emp.</span>
                    <p className="font-mono-code font-medium text-slate-900">
                      {cfdi.nomina_info.curp}
                      {cfdi.nomina_info.num_empleado ? ` · #${cfdi.nomina_info.num_empleado}` : ''}
                    </p>
                  </div>
                )}
                <div>
                  <span className="text-[11px] text-slate-500">Total Percepciones</span>
                  <p className="font-semibold text-emerald-700">
                    <Money value={cfdi.nomina_info.total_percepciones} />
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Total Deducciones</span>
                  <p className="font-semibold text-rose-700">
                    <Money value={cfdi.nomina_info.total_deducciones} />
                  </p>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500">Otros Pagos</span>
                  <p className="font-semibold text-slate-800">
                    <Money value={cfdi.nomina_info.total_otros_pagos} />
                  </p>
                </div>
              </div>
              {(cfdi.nomina_info.puesto || cfdi.nomina_info.departamento) && (
                <p className="mt-2 text-[11px] text-slate-600">
                  {cfdi.nomina_info.puesto ? `Puesto: ${cfdi.nomina_info.puesto}` : ''}
                  {cfdi.nomina_info.departamento ? ` · Depto: ${cfdi.nomina_info.departamento}` : ''}
                </p>
              )}
            </div>
          )}

          {/* Complemento Carta Porte (si existe) */}
          {cfdi.carta_porte_info && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4">
              <h4 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-blue-800">
                <Truck className="h-3.5 w-3.5" /> Complemento Carta Porte {cfdi.carta_porte_info.version}
              </h4>
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-[11px] text-slate-500">Transporte internacional</span>
                  <p className="font-medium text-slate-900">{cfdi.carta_porte_info.transp_internac}</p>
                </div>
                {cfdi.carta_porte_info.total_dist_rec && (
                  <div>
                    <span className="text-[11px] text-slate-500">Distancia recorrida</span>
                    <p className="font-medium text-slate-900">
                      {cfdi.carta_porte_info.total_dist_rec} km
                    </p>
                  </div>
                )}
                {cfdi.carta_porte_info.num_mercancias && (
                  <div>
                    <span className="text-[11px] text-slate-500">Mercancías / Peso</span>
                    <p className="font-medium text-slate-900">
                      {cfdi.carta_porte_info.num_mercancias} partidas
                      {cfdi.carta_porte_info.peso_bruto_total
                        ? ` (${cfdi.carta_porte_info.peso_bruto_total} ${cfdi.carta_porte_info.unidad_peso || 'KGM'})`
                        : ''}
                    </p>
                  </div>
                )}
                {cfdi.carta_porte_info.origen && (
                  <div>
                    <span className="text-[11px] text-slate-500">Origen</span>
                    <p className="font-medium text-slate-900">{cfdi.carta_porte_info.origen}</p>
                  </div>
                )}
                {cfdi.carta_porte_info.destino && (
                  <div>
                    <span className="text-[11px] text-slate-500">Destino</span>
                    <p className="font-medium text-slate-900">{cfdi.carta_porte_info.destino}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Estado Contable Aspel SAE */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Estado contable (Aspel SAE)
              </span>
              {cfdi.estatus_contable === 'con_poliza' ? (
                <StatusBadge variant="success">
                  <CheckCircle2 className="h-3 w-3" /> Con póliza
                </StatusBadge>
              ) : (
                <StatusBadge variant="warning">
                  <Clock className="h-3 w-3" />{' '}
                  {cfdi.estatus_contable === 'pendiente' ? 'Pendiente de póliza' : 'Sin registro'}
                </StatusBadge>
              )}
            </div>
            {cfdi.poliza_aspel && (
              <p className="mt-1.5 text-xs text-slate-600">
                Póliza <strong>{cfdi.poliza_aspel}</strong> · Cuenta{' '}
                <span className="font-mono-code">{cfdi.cuenta_contable}</span> · Fecha{' '}
                {formatShortDate(cfdi.fecha_poliza)}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
