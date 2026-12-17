import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileText,
  Filter,
  Link2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Cfdi, DireccionCfdi, TipoCfdi } from '../types/fiscal';
import { useFiscal } from '../context/FiscalContext';
import {
  getCfdiPaidAndBalanceMxn,
  getCfdiRowTaxAndAlerts,
} from '../services/fiscalCalculations';
import {
  CATALOGO_FORMA_PAGO,
  CATALOGO_REGIMEN,
  CATALOGO_TIPO_CFDI,
  CATALOGO_TIPO_RELACION,
  CATALOGO_USO_CFDI,
  formatDateTime,
  formatShortDate,
  getAvailableYears,
  getLastDayOfMonth,
  shortUuid,
  currentMonthRange,
  currentYear,
} from '../utils/format';
import {
  downloadMultipleCfdisBundle,
  downloadSingleCfdiXml,
  exportToExcel,
} from '../utils/exportExcel';
import { safeJsonParse } from '../utils/security';
import { Money } from '../components/shared/Money';
import { estatusSatBadge, StatusBadge } from '../components/shared/StatusBadge';
import { ColumnConfigMenu, type ColumnOption } from '../components/shared/ColumnConfigMenu';

interface CfdisPageProps {
  direccion: DireccionCfdi;
}

const CATALOGO_MOTIVO_CANCELACION: Record<string, string> = {
  '01': '01 - Comprobante emitido con errores con relación',
  '02': '02 - Comprobante emitido con errores sin relación',
  '03': '03 - No se llevó a cabo la operación',
  '04': '04 - Operación nominativa relacionada en factura global',
};

// Catálogo exhaustivo de 62 columnas (las 58 columnas XML + Efecto fiscal, Validaciones, Asociados y Póliza SAE)
const ALL_COLUMNS: ColumnOption[] = [
  { key: 'uuid', label: 'UUID / Folio', locked: true },
  { key: 'fecha_emision', label: 'Fecha de expedición' },
  { key: 'efecto_impuestos', label: 'Efecto en impuestos' },
  { key: 'validaciones', label: 'Validaciones' },
  { key: 'nombre_receptor', label: 'Nombre receptor' },
  { key: 'rfc_receptor', label: 'RFC receptor' },
  { key: 'regimen_receptor', label: 'Régimen fiscal receptor' },
  { key: 'regimen_receptor_desc', label: 'Régimen fiscal receptor descripción' },
  { key: 'nombre_emisor', label: 'Nombre emisor' },
  { key: 'rfc_emisor', label: 'RFC emisor' },
  { key: 'regimen_emisor', label: 'Régimen fiscal emisor' },
  { key: 'regimen_emisor_desc', label: 'Régimen fiscal emisor descripción' },
  { key: 'forma_pago', label: 'Forma de pago' },
  { key: 'forma_pago_codigo', label: 'Forma de pago código' },
  { key: 'metodo_pago', label: 'Método de pago' },
  { key: 'metodo_pago_codigo', label: 'Método de pago código' },
  { key: 'moneda', label: 'Moneda' },
  { key: 'tipo_cambio', label: 'Tipo de cambio' },
  { key: 'subtotal_mxn', label: 'Subtotal MXN' },
  { key: 'subtotal', label: 'Subtotal (moneda origen)' },
  { key: 'total_descuento_mxn', label: 'Total descuento MXN' },
  { key: 'total_descuento', label: 'Total descuento' },
  { key: 'neto_mxn', label: 'Neto MXN' },
  { key: 'neto', label: 'Neto' },
  { key: 'traslado_iva_mxn', label: 'Traslado IVA MXN' },
  { key: 'traslado_iva', label: 'Traslado IVA' },
  { key: 'traslado_ieps_mxn', label: 'Traslado IEPS MXN' },
  { key: 'traslado_ieps', label: 'Traslado IEPS' },
  { key: 'traslado_isr_mxn', label: 'Traslado ISR MXN' },
  { key: 'traslado_isr', label: 'Traslado ISR' },
  { key: 'retencion_isr_mxn', label: 'Retención ISR MXN' },
  { key: 'retencion_isr', label: 'Retención ISR' },
  { key: 'retencion_iva_mxn', label: 'Retención IVA MXN' },
  { key: 'retencion_iva', label: 'Retención IVA' },
  { key: 'retencion_ieps_mxn', label: 'Retención IEPS MXN' },
  { key: 'retencion_ieps', label: 'Retención IEPS' },
  { key: 'total_mxn', label: 'Total MXN' },
  { key: 'total', label: 'Total (moneda origen)' },
  { key: 'saldo_factura', label: 'Saldo de la factura' },
  { key: 'cfdis_pago_rel', label: 'CFDIs de pago relacionados' },
  { key: 'cfdis_egreso_rel', label: 'CFDIs de egreso relacionados' },
  { key: 'total_egresos_rel', label: 'Total egresos relacionados' },
  { key: 'asociados', label: 'Asociados' },
  { key: 'uso_cfdi', label: 'Uso de CFDI' },
  { key: 'tipo_relacion', label: 'Tipo de relación' },
  { key: 'uuid_relacionado', label: 'UUID relacionado' },
  { key: 'estatus_sat', label: 'Estatus SAT' },
  { key: 'fecha_cancelacion', label: 'Fecha de cancelación' },
  { key: 'serie', label: 'Serie' },
  { key: 'folio', label: 'Folio' },
  { key: 'tipo_comprobante', label: 'Tipo de comprobante' },
  { key: 'version', label: 'Versión' },
  { key: 'fecha_timbrado', label: 'Fecha de timbrado' },
  { key: 'anio_comprobante', label: 'Año comprobante' },
  { key: 'mes_comprobante', label: 'Mes comprobante' },
  { key: 'anio_timbrado', label: 'Año timbrado' },
  { key: 'mes_timbrado', label: 'Mes de timbrado' },
  { key: 'lugar_expedicion', label: 'Lugar de expedición' },
  { key: 'no_certificado', label: 'No certificado' },
  { key: 'condiciones_pago', label: 'Condiciones de pago' },
  { key: 'exportacion', label: 'Exportación' },
  { key: 'periodicidad', label: 'Periodicidad' },
  { key: 'poliza_aspel', label: 'Póliza Aspel SAE' },
];

const DEFAULT_VISIBLE_EMITIDOS = [
  'uuid',
  'fecha_emision',
  'nombre_receptor',
  'rfc_receptor',
  'efecto_impuestos',
  'validaciones',
  'forma_pago',
  'metodo_pago_codigo',
  'subtotal_mxn',
  'traslado_iva_mxn',
  'total_mxn',
  'saldo_factura',
  'uso_cfdi',
  'asociados',
  'estatus_sat',
];

const DEFAULT_VISIBLE_RECIBIDOS = [
  'uuid',
  'cfdis_pago_rel',
  'fecha_emision',
  'nombre_emisor',
  'rfc_emisor',
  'regimen_emisor',
  'efecto_impuestos',
  'validaciones',
  'forma_pago',
  'metodo_pago_codigo',
  'moneda',
  'subtotal_mxn',
  'traslado_iva_mxn',
  'retencion_isr_mxn',
  'retencion_iva_mxn',
  'total_mxn',
  'saldo_factura',
  'uso_cfdi',
  'estatus_sat',
];

const TIPO_CARDS: Array<{ tipo: TipoCfdi; label: string; accent: string }> = [
  { tipo: 'I', label: 'Ingresos', accent: 'border-l-blue-600' },
  { tipo: 'E', label: 'Egresos', accent: 'border-l-amber-500' },
  { tipo: 'P', label: 'Pagos', accent: 'border-l-emerald-600' },
  { tipo: 'N', label: 'Nóminas', accent: 'border-l-indigo-600' },
  { tipo: 'T', label: 'Traslados', accent: 'border-l-slate-500' },
];

type AdvRuleField =
  | 'rfc_contraparte'
  | 'nombre_contraparte'
  | 'folio'
  | 'serie'
  | 'forma_pago'
  | 'metodo_pago'
  | 'uso_cfdi'
  | 'moneda'
  | 'regimen_contraparte'
  | 'total_mxn'
  | 'subtotal_mxn'
  | 'iva_trasladado'
  | 'saldo_factura'
  | 'estatus_contable';

type AdvRuleOp = 'contains' | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte';

interface AdvFilterRule {
  id: string;
  field: AdvRuleField;
  op: AdvRuleOp;
  value: string;
}

const ADV_FIELD_OPTIONS: Array<{ value: AdvRuleField; label: string; isNumeric?: boolean }> = [
  { value: 'rfc_contraparte', label: 'RFC contraparte' },
  { value: 'nombre_contraparte', label: 'Razón social contraparte' },
  { value: 'folio', label: 'Folio' },
  { value: 'serie', label: 'Serie' },
  { value: 'forma_pago', label: 'Forma de pago (01, 03, 99...)' },
  { value: 'metodo_pago', label: 'Método de pago (PUE / PPD)' },
  { value: 'uso_cfdi', label: 'Uso de CFDI (G01, G03, S01...)' },
  { value: 'moneda', label: 'Moneda (MXN, USD, EUR)' },
  { value: 'regimen_contraparte', label: 'Régimen fiscal contraparte (601, 626...)' },
  { value: 'total_mxn', label: 'Total MXN', isNumeric: true },
  { value: 'subtotal_mxn', label: 'Subtotal MXN', isNumeric: true },
  { value: 'iva_trasladado', label: 'IVA trasladado MXN', isNumeric: true },
  { value: 'saldo_factura', label: 'Saldo pendiente de la factura MXN', isNumeric: true },
  { value: 'estatus_contable', label: 'Estatus Aspel SAE (con_poliza / pendiente)' },
];

const ADV_OP_OPTIONS: Array<{ value: AdvRuleOp; label: string }> = [
  { value: 'contains', label: 'Contiene' },
  { value: 'eq', label: 'Igual a (=)' },
  { value: 'neq', label: 'Diferente de (≠)' },
  { value: 'gt', label: 'Mayor que (>)' },
  { value: 'gte', label: 'Mayor o igual (≥)' },
  { value: 'lt', label: 'Menor que (<)' },
  { value: 'lte', label: 'Menor o igual (≤)' },
];

export const CfdisPage: React.FC<CfdisPageProps> = ({ direccion }) => {
  const {
    db,
    activeEmpresa,
    routePreset,
    clearRoutePreset,
    openCfdiDetail,
    openCfdiPdf,
    navigate,
    showToast,
  } = useFiscal();

  const defaultCols = direccion === 'E' ? DEFAULT_VISIBLE_EMITIDOS : DEFAULT_VISIBLE_RECIBIDOS;
  const colStorageKey = `tecnocontrol_cols_cfdi_v3_${direccion}`;

  const [fechaIni, setFechaIni] = useState(currentMonthRange().ini);
  const [fechaFin, setFechaFin] = useState(currentMonthRange().fin);
  const [estatusTab, setEstatusTab] = useState<'todos' | 'vigente' | 'cancelado' | 'en_cancelacion'>(
    'todos',
  );
  const [cancelViewDedicated, setCancelViewDedicated] = useState(true);
  const [hideEmptyBoards, setHideEmptyBoards] = useState(false);
  const [metodoFilter, setMetodoFilter] = useState<'ALL' | 'PUE' | 'PPD'>('ALL');
  const [tipoFilter, setTipoFilter] = useState<'ALL' | TipoCfdi>('ALL');
  const [search, setSearch] = useState('');
  const [soloConAlertas, setSoloConAlertas] = useState(false);
  const [presetUuids, setPresetUuids] = useState<string[] | null>(null);
  const [presetTitle, setPresetTitle] = useState<string | null>(null);

  // Constructor dinámico de filtros avanzados (modal multicondición)
  const [advModalOpen, setAdvModalOpen] = useState(false);
  const [appliedRules, setAppliedRules] = useState<AdvFilterRule[]>([]);
  const [draftRules, setDraftRules] = useState<AdvFilterRule[]>([
    { id: 'r-1', field: 'forma_pago', op: 'eq', value: '' },
  ]);

  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [pageSize, setPageSize] = useState<number>(20);
  const [page, setPage] = useState<number>(1);
  const [selectedUuids, setSelectedUuids] = useState<Set<string>>(new Set());
  const [taxEffectCfdi, setTaxEffectCfdi] = useState<Cfdi | null>(null);

  const parseSavedColumns = (raw: string | null, fallback: string[]): string[] => {
    if (!raw) return fallback;
    const parsed = safeJsonParse<unknown>(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed.every((item): item is string => typeof item === 'string')
    ) {
      return parsed;
    }
    return fallback;
  };

  const [visibleCols, setVisibleCols] = useState<string[]>(() => {
    try {
      return parseSavedColumns(localStorage.getItem(colStorageKey), defaultCols);
    } catch {
      return defaultCols;
    }
  });

  useEffect(() => {
    try {
      setVisibleCols(parseSavedColumns(localStorage.getItem(colStorageKey), defaultCols));
    } catch {
      setVisibleCols(defaultCols);
    }
  }, [colStorageKey, defaultCols]);

  // Filtros recordados y enlace compartible: #fiscal/emitidos?desde=2026-11-01&hasta=...&metodo=PPD
  // Prioridad: 1) enlace que te compartieron, 2) los últimos filtros que usaste en este equipo.
  const claveFiltros = `tc_filtros_cfdi_${direccion}`;
  const [filtrosListos, setFiltrosListos] = useState(false);
  useEffect(() => {
    let f: Record<string, string> = {};
    try {
      const q = window.location.hash.split('?')[1];
      // Si vienes desde otra pantalla (Dashboard, Asistente…) mandan los filtros de esa pantalla
      if (q) f = Object.fromEntries(new URLSearchParams(q));
      else if (!routePreset) f = JSON.parse(localStorage.getItem(claveFiltros) || '{}');
    } catch {
      f = {};
    }
    const fecha = /^\d{4}-\d{2}-\d{2}$/;
    if (fecha.test(f.desde || '')) setFechaIni(f.desde);
    if (fecha.test(f.hasta || '')) setFechaFin(f.hasta);
    if (['vigente', 'cancelado', 'en_cancelacion'].includes(f.estatus)) setEstatusTab(f.estatus as typeof estatusTab);
    if (f.metodo === 'PUE' || f.metodo === 'PPD') setMetodoFilter(f.metodo);
    if (['I', 'E', 'P', 'N', 'T'].includes(f.tipo)) setTipoFilter(f.tipo as TipoCfdi);
    if (f.q) setSearch(String(f.q).slice(0, 120));
    if (f.alertas === '1') setSoloConAlertas(true);
    if (['15', '20', '50', '0'].includes(f.filas)) setPageSize(Number(f.filas));
    setFiltrosListos(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveFiltros]);

  const filtrosActuales = useMemo(() => {
    const f: Record<string, string> = {
      desde: fechaIni,
      hasta: fechaFin,
      estatus: estatusTab === 'todos' ? '' : estatusTab,
      metodo: metodoFilter === 'ALL' ? '' : metodoFilter,
      tipo: tipoFilter === 'ALL' ? '' : tipoFilter,
      q: search.trim(),
      alertas: soloConAlertas ? '1' : '',
      filas: pageSize === 20 ? '' : String(pageSize),
    };
    return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
  }, [fechaIni, fechaFin, estatusTab, metodoFilter, tipoFilter, search, soloConAlertas, pageSize]);

  useEffect(() => {
    if (!filtrosListos) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(claveFiltros, JSON.stringify(filtrosActuales));
      } catch {
        // sin almacenamiento: solo no se recuerdan
      }
      const base = `#fiscal/${direccion === 'E' ? 'emitidos' : 'recibidos'}`;
      const qs = new URLSearchParams(filtrosActuales).toString();
      const nuevo = qs ? `${base}?${qs}` : base;
      if (window.location.hash !== nuevo && window.location.hash.startsWith(base)) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nuevo}`);
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [filtrosListos, filtrosActuales, claveFiltros, direccion]);

  const copiarEnlace = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Enlace copiado: quien lo abra verá estas facturas con los mismos filtros.');
    } catch {
      showToast('No se pudo copiar. Copia la dirección del navegador.');
    }
  };

  // Aplicar presets cuando se navega desde Dashboard, Visor SAT o Indicadores
  useEffect(() => {
    if (routePreset) {
      if (routePreset.estatus) setEstatusTab(routePreset.estatus);
      if (routePreset.tipo) setTipoFilter(routePreset.tipo);
      if (routePreset.search !== undefined) setSearch(routePreset.search);
      if (routePreset.soloConAlertas !== undefined) setSoloConAlertas(routePreset.soloConAlertas);
      if (routePreset.uuids && routePreset.uuids.length > 0) {
        setPresetUuids(routePreset.uuids);
        setPresetTitle(routePreset.tituloFiltro || `${routePreset.uuids.length} CFDI(s) filtrados`);
        setFechaIni('2020-01-01');
        setFechaFin('2027-12-31');
      } else if (routePreset.periodo) {
        setFechaIni(`${routePreset.periodo}-01`);
        setFechaFin(getLastDayOfMonth(routePreset.periodo));
      }
      clearRoutePreset();
    }
  }, [routePreset, clearRoutePreset]);

  const handleColsChange = (next: string[]) => {
    setVisibleCols(next);
    try {
      localStorage.setItem(colStorageKey, JSON.stringify(next));
    } catch {
      // Ignorar errores de cuota localStorage
    }
  };

  const companyAllCfdis = useMemo(
    () => db.cfdis.filter((c) => c.empresa_id === activeEmpresa.id && !c.solo_en_sat),
    [db.cfdis, activeEmpresa.id],
  );

  const cfdiByUuid = useMemo(
    () => new Map(companyAllCfdis.map((c) => [c.uuid, c])),
    [companyAllCfdis],
  );

  const companyPagos = useMemo(
    () => db.pagos.filter((p) => p.empresa_id === activeEmpresa.id),
    [db.pagos, activeEmpresa.id],
  );

  const baseCfdis = useMemo(
    () => companyAllCfdis.filter((c) => c.direccion === direccion),
    [companyAllCfdis, direccion],
  );

  // Mapas de relaciones, pagos y egresos relacionados por UUID
  const relMap = useMemo(() => {
    const map = new Map<string, { tipo: string; uuidRel: string; egresoCount: number; egresoTotalMxn: number }>();
    for (const r of db.relaciones) {
      if (r.empresa_id !== activeEmpresa.id) continue;
      const cur = map.get(r.uuid) || { tipo: r.tipo_relacion, uuidRel: r.uuid_relacionado, egresoCount: 0, egresoTotalMxn: 0 };
      if (!cur.tipo) cur.tipo = r.tipo_relacion;
      if (!cur.uuidRel) cur.uuidRel = r.uuid_relacionado;
      map.set(r.uuid, cur);

      // Si el documento actual `r.uuid` es una nota de crédito (tipo E) ligada a `r.uuid_relacionado`
      const originCfdi = cfdiByUuid.get(r.uuid);
      if (originCfdi && originCfdi.tipo === 'E' && originCfdi.estatus_sat !== 'cancelado') {
        const relTarget = map.get(r.uuid_relacionado) || {
          tipo: r.tipo_relacion,
          uuidRel: originCfdi.uuid,
          egresoCount: 0,
          egresoTotalMxn: 0,
        };
        relTarget.egresoCount += 1;
        relTarget.egresoTotalMxn = Number((relTarget.egresoTotalMxn + originCfdi.total_mxn).toFixed(2));
        map.set(r.uuid_relacionado, relTarget);
      }
    }
    return map;
  }, [db.relaciones, activeEmpresa.id, cfdiByUuid]);

  // Tarjetas por tipo: periodo seleccionado vs acumulado del ejercicio (monto y conteo en ambos)
  const cardStats = useMemo(() => {
    const yearPrefix = fechaFin.slice(0, 4) || currentYear();
    return TIPO_CARDS.map((card) => {
      const customLabel = card.tipo === 'I' && direccion === 'R' ? 'Gastos' : card.label;
      const ofTypeYear = baseCfdis.filter(
        (c) =>
          c.tipo === card.tipo &&
          c.estatus_sat !== 'cancelado' &&
          c.fecha_fiscal.startsWith(yearPrefix),
      );
      const ofTypePeriod = ofTypeYear.filter(
        (c) => c.fecha_fiscal >= fechaIni && c.fecha_fiscal <= fechaFin,
      );

      const sumAmount = (arr: typeof baseCfdis) => {
        if (card.tipo === 'P') {
          const uuids = new Set(arr.map((a) => a.uuid));
          return companyPagos
            .filter((p) => uuids.has(p.uuid_pago))
            .reduce((s, p) => s + p.importe_pagado, 0);
        }
        return arr.reduce((s, c) => s + c.total_mxn, 0);
      };

      return {
        ...card,
        label: customLabel,
        periodCount: ofTypePeriod.length,
        periodAmount: sumAmount(ofTypePeriod),
        yearCount: ofTypeYear.length,
        yearAmount: sumAmount(ofTypeYear),
      };
    });
  }, [baseCfdis, companyPagos, fechaIni, fechaFin, direccion]);

  const emptyBoardsCount = useMemo(
    () => cardStats.filter((c) => c.periodCount === 0 && c.yearCount === 0).length,
    [cardStats],
  );

  const visibleCards = useMemo(
    () =>
      hideEmptyBoards
        ? cardStats.filter((c) => c.periodCount > 0 || c.yearCount > 0 || tipoFilter === c.tipo)
        : cardStats,
    [cardStats, hideEmptyBoards, tipoFilter],
  );

  // Pre-filtro por fecha, tipo y preset de UUIDs
  const dateScoped = useMemo(() => {
    const uuidSet = presetUuids ? new Set(presetUuids) : null;
    return baseCfdis.filter((c) => {
      if (uuidSet && !uuidSet.has(c.uuid)) return false;
      if (fechaIni && c.fecha_fiscal < fechaIni) return false;
      if (fechaFin && c.fecha_fiscal > fechaFin) return false;
      if (tipoFilter !== 'ALL' && c.tipo !== tipoFilter) return false;
      return true;
    });
  }, [baseCfdis, fechaIni, fechaFin, tipoFilter, presetUuids]);

  const tabCounts = useMemo(
    () => ({
      todos: dateScoped.length,
      vigente: dateScoped.filter((c) => c.estatus_sat === 'vigente').length,
      cancelado: dateScoped.filter((c) => c.estatus_sat === 'cancelado').length,
      en_cancelacion: dateScoped.filter((c) => c.estatus_sat === 'en_cancelacion').length,
    }),
    [dateScoped],
  );

  const evaluateAdvRule = (c: Cfdi, rule: AdvFilterRule): boolean => {
    const rawTarget = rule.value.trim();
    if (!rawTarget) return true;
    const fx = c.moneda === 'MXN' ? 1 : c.tipo_cambio || 1;
    const balance = getCfdiPaidAndBalanceMxn(c, companyPagos, cfdiByUuid);

    const getFieldVal = (): string | number => {
      switch (rule.field) {
        case 'rfc_contraparte':
          return direccion === 'E' ? c.rfc_receptor : c.rfc_emisor;
        case 'nombre_contraparte':
          return direccion === 'E' ? c.nombre_receptor : c.nombre_emisor;
        case 'folio':
          return c.folio;
        case 'serie':
          return c.serie;
        case 'forma_pago':
          return c.forma_pago;
        case 'metodo_pago':
          return c.metodo_pago;
        case 'uso_cfdi':
          return c.uso_cfdi;
        case 'moneda':
          return c.moneda;
        case 'regimen_contraparte':
          return direccion === 'E' ? c.regimen_receptor : c.regimen_emisor;
        case 'total_mxn':
          return c.total_mxn;
        case 'subtotal_mxn':
          return Number((c.subtotal * fx).toFixed(2));
        case 'iva_trasladado':
          return c.iva_trasladado;
        case 'saldo_factura':
          return balance.saldoMxn;
        case 'estatus_contable':
          return c.estatus_contable || 'pendiente';
      }
    };

    const actual = getFieldVal();
    const fieldMeta = ADV_FIELD_OPTIONS.find((f) => f.value === rule.field);
    if (fieldMeta?.isNumeric || typeof actual === 'number') {
      const numActual = Number(actual);
      const numTarget = parseFloat(rawTarget);
      if (!Number.isFinite(numTarget)) return true;
      if (rule.op === 'eq') return Math.abs(numActual - numTarget) < 0.01;
      if (rule.op === 'neq') return Math.abs(numActual - numTarget) >= 0.01;
      if (rule.op === 'gt') return numActual > numTarget;
      if (rule.op === 'gte') return numActual >= numTarget;
      if (rule.op === 'lt') return numActual < numTarget;
      if (rule.op === 'lte') return numActual <= numTarget;
      return String(numActual).includes(rawTarget);
    }

    const strActual = String(actual || '').toLowerCase();
    const strTarget = rawTarget.toLowerCase();
    if (rule.op === 'eq') return strActual === strTarget;
    if (rule.op === 'neq') return strActual !== strTarget;
    return strActual.includes(strTarget);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    return dateScoped
      .filter((c) => {
        if (estatusTab !== 'todos' && c.estatus_sat !== estatusTab) return false;
        if (metodoFilter !== 'ALL' && c.metodo_pago !== metodoFilter) return false;
        const cpName = direccion === 'E' ? c.nombre_receptor : c.nombre_emisor;
        const cpRfc = direccion === 'E' ? c.rfc_receptor : c.rfc_emisor;

        if (q) {
          const hit =
            c.uuid.toLowerCase().includes(q) ||
            cpName.toLowerCase().includes(q) ||
            cpRfc.toLowerCase().includes(q) ||
            `${c.serie}-${c.folio}`.toLowerCase().includes(q);
          if (!hit) return false;
        }

        if (soloConAlertas) {
          const meta = getCfdiRowTaxAndAlerts(db, activeEmpresa, c);
          if (meta.validaciones.length === 0) return false;
        }

        for (const r of appliedRules) {
          if (!evaluateAdvRule(c, r)) return false;
        }
        return true;
      })
      .sort((a, b) =>
        sortDir === 'desc'
          ? b.fecha_emision.localeCompare(a.fecha_emision)
          : a.fecha_emision.localeCompare(b.fecha_emision),
      );
  }, [
    dateScoped,
    estatusTab,
    metodoFilter,
    search,
    direccion,
    soloConAlertas,
    appliedRules,
    sortDir,
    db,
    activeEmpresa,
  ]);

  useEffect(() => {
    setPage(1);
  }, [fechaIni, fechaFin, estatusTab, metodoFilter, tipoFilter, search, soloConAlertas, appliedRules, pageSize, direccion]);

  const totalPages = pageSize <= 0 ? 1 : Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    if (pageSize <= 0) return filtered;
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, pageSize, safePage]);

  const targetExportList = useMemo(
    () =>
      selectedUuids.size > 0
        ? filtered.filter((c) => selectedUuids.has(c.uuid))
        : filtered,
    [filtered, selectedUuids],
  );

  const activeAdvCount = appliedRules.filter((r) => r.value.trim() !== '').length + (soloConAlertas ? 1 : 0);

  const handleResetAllFilters = () => {
    setFechaIni(currentMonthRange().ini);
    setFechaFin(currentMonthRange().fin);
    setEstatusTab('todos');
    setMetodoFilter('ALL');
    setTipoFilter('ALL');
    setSearch('');
    setSoloConAlertas(false);
    setPresetUuids(null);
    setPresetTitle(null);
    setAppliedRules([]);
    setDraftRules([{ id: 'r-1', field: 'forma_pago', op: 'eq', value: '' }]);
    setSelectedUuids(new Set());
  };

  // Columnas visibles en el orden exacto configurado por el usuario
  const orderedVisibleCols = useMemo(() => {
    const valid = new Map(ALL_COLUMNS.map((c) => [c.key, c]));
    const list = visibleCols
      .map((k) => valid.get(k))
      .filter((c): c is ColumnOption => Boolean(c));
    return list.length > 0 ? list : [ALL_COLUMNS[0]];
  }, [visibleCols]);

  // Helper de valor plano por columna (usado también al exportar Excel con las columnas activas)
  const getPlainColValue = (key: string, c: Cfdi): string | number => {
    const fx = c.moneda === 'MXN' ? 1 : c.tipo_cambio || 1;
    const rel = relMap.get(c.uuid);
    const meta = getCfdiRowTaxAndAlerts(db, activeEmpresa, c);
    const bal = getCfdiPaidAndBalanceMxn(c, companyPagos, cfdiByUuid);

    switch (key) {
      case 'uuid':
        return c.uuid;
      case 'serie':
        return c.serie;
      case 'folio':
        return c.folio;
      case 'tipo_comprobante':
        return CATALOGO_TIPO_CFDI[c.tipo] || c.tipo;
      case 'version':
        return c.version;
      case 'fecha_emision':
        return c.fecha_emision;
      case 'fecha_timbrado':
        return c.fecha_timbrado;
      case 'anio_comprobante':
        return c.fecha_fiscal.slice(0, 4);
      case 'mes_comprobante':
        return c.fecha_fiscal.slice(5, 7);
      case 'anio_timbrado':
        return (c.fecha_timbrado || c.fecha_fiscal).slice(0, 4);
      case 'mes_timbrado':
        return (c.fecha_timbrado || c.fecha_fiscal).slice(5, 7);
      case 'nombre_receptor':
        return c.nombre_receptor;
      case 'rfc_receptor':
        return c.rfc_receptor;
      case 'regimen_receptor':
        return c.regimen_receptor;
      case 'regimen_receptor_desc':
        return CATALOGO_REGIMEN[c.regimen_receptor] || c.regimen_receptor;
      case 'nombre_emisor':
        return c.nombre_emisor;
      case 'rfc_emisor':
        return c.rfc_emisor;
      case 'regimen_emisor':
        return c.regimen_emisor;
      case 'regimen_emisor_desc':
        return CATALOGO_REGIMEN[c.regimen_emisor] || c.regimen_emisor;
      case 'efecto_impuestos':
        return meta.efectoLabel;
      case 'validaciones':
        return meta.validaciones.map((v) => v.label).join(', ') || 'OK';
      case 'forma_pago':
        return CATALOGO_FORMA_PAGO[c.forma_pago] || c.forma_pago || '';
      case 'forma_pago_codigo':
        return c.forma_pago || '';
      case 'metodo_pago':
        return c.metodo_pago === 'PUE'
          ? 'Pago en una sola exhibición'
          : c.metodo_pago === 'PPD'
            ? 'Pago en parcialidades o diferido'
            : '';
      case 'metodo_pago_codigo':
        return c.metodo_pago || '';
      case 'moneda':
        return c.moneda;
      case 'tipo_cambio':
        return c.tipo_cambio;
      case 'subtotal_mxn':
        return Number((c.subtotal * fx).toFixed(2));
      case 'subtotal':
        return c.subtotal;
      case 'total_descuento_mxn':
        return Number((c.descuento * fx).toFixed(2));
      case 'total_descuento':
        return c.descuento;
      case 'neto_mxn':
        return Number(((c.subtotal - c.descuento) * fx).toFixed(2));
      case 'neto':
        return Number((c.subtotal - c.descuento).toFixed(2));
      case 'traslado_iva_mxn':
        return c.iva_trasladado;
      case 'traslado_iva':
        return Number((c.iva_trasladado / fx).toFixed(2));
      case 'traslado_ieps_mxn':
        return c.ieps;
      case 'traslado_ieps':
        return Number((c.ieps / fx).toFixed(2));
      case 'traslado_isr_mxn':
        return c.isr_trasladado ?? 0;
      case 'traslado_isr':
        return Number(((c.isr_trasladado ?? 0) / fx).toFixed(2));
      case 'retencion_isr_mxn':
        return c.isr_retenido;
      case 'retencion_isr':
        return Number((c.isr_retenido / fx).toFixed(2));
      case 'retencion_iva_mxn':
        return c.iva_retenido;
      case 'retencion_iva':
        return Number((c.iva_retenido / fx).toFixed(2));
      case 'retencion_ieps_mxn':
        return c.ieps_retenido ?? 0;
      case 'retencion_ieps':
        return Number(((c.ieps_retenido ?? 0) / fx).toFixed(2));
      case 'total_mxn':
        return c.total_mxn;
      case 'total':
        return c.total;
      case 'saldo_factura':
        return bal.saldoMxn;
      case 'cfdis_pago_rel':
        return bal.repCount;
      case 'cfdis_egreso_rel':
        return rel?.egresoCount ?? 0;
      case 'total_egresos_rel':
        return rel?.egresoTotalMxn ?? 0;
      case 'asociados':
        return meta.asociadosCount;
      case 'uso_cfdi':
        return c.uso_cfdi;
      case 'tipo_relacion':
        return rel?.tipo ? `${rel.tipo} - ${CATALOGO_TIPO_RELACION[rel.tipo] || rel.tipo}` : '';
      case 'uuid_relacionado':
        return rel?.uuidRel || '';
      case 'estatus_sat':
        return c.estatus_sat;
      case 'fecha_cancelacion':
        return c.fecha_cancelacion || '';
      case 'lugar_expedicion':
        return c.lugar_expedicion || activeEmpresa.codigo_postal || '';
      case 'no_certificado':
        return c.no_certificado || '';
      case 'condiciones_pago':
        return c.condiciones_pago || '';
      case 'exportacion':
        return c.exportacion || '01';
      case 'periodicidad':
        return c.periodicidad || '';
      case 'poliza_aspel':
        return c.poliza_aspel || '';
      default:
        return '';
    }
  };

  const handleExportExcel = () => {
    exportToExcel(
      targetExportList.map((c) => {
        const record: Record<string, string | number> = {};
        for (const col of orderedVisibleCols) {
          record[col.label] = getPlainColValue(col.key, c);
        }
        return record;
      }),
      `CFDIs_${direccion === 'E' ? 'Emitidos' : 'Recibidos'}_${activeEmpresa.rfc}`,
      direccion === 'E' ? 'Emitidos' : 'Recibidos',
    );
  };

  const availableYears = useMemo(() => getAvailableYears(baseCfdis), [baseCfdis]);
  const selectedYearFilter =
    fechaIni.slice(0, 4) === fechaFin.slice(0, 4) && availableYears.includes(fechaIni.slice(0, 4))
      ? fechaIni.slice(0, 4)
      : 'ALL';
  const activePresetYear = selectedYearFilter === 'ALL' ? availableYears[0] || currentYear() : selectedYearFilter;

  const applyPresetRange = (preset: 'nov' | 'oct' | 'year' | 'all') => {
    if (preset === 'nov') {
      setFechaIni(`${activePresetYear}-11-01`);
      setFechaFin(getLastDayOfMonth(`${activePresetYear}-11`));
    } else if (preset === 'oct') {
      setFechaIni(`${activePresetYear}-10-01`);
      setFechaFin(getLastDayOfMonth(`${activePresetYear}-10`));
    } else if (preset === 'year') {
      setFechaIni(`${activePresetYear}-01-01`);
      setFechaFin(`${activePresetYear}-12-31`);
    } else {
      setFechaIni('2020-01-01');
      setFechaFin('2027-12-31');
    }
  };

  const isNumericCol = (key: string) =>
    [
      'subtotal_mxn',
      'subtotal',
      'total_descuento_mxn',
      'total_descuento',
      'neto_mxn',
      'neto',
      'traslado_iva_mxn',
      'traslado_iva',
      'traslado_ieps_mxn',
      'traslado_ieps',
      'traslado_isr_mxn',
      'traslado_isr',
      'retencion_isr_mxn',
      'retencion_isr',
      'retencion_iva_mxn',
      'retencion_iva',
      'retencion_ieps_mxn',
      'retencion_ieps',
      'total_mxn',
      'total',
      'saldo_factura',
      'total_egresos_rel',
      'tipo_cambio',
    ].includes(key);

  const renderCellContent = (key: string, c: Cfdi) => {
    const fx = c.moneda === 'MXN' ? 1 : c.tipo_cambio || 1;
    const rel = relMap.get(c.uuid);
    const rowMeta = getCfdiRowTaxAndAlerts(db, activeEmpresa, c);
    const bal = getCfdiPaidAndBalanceMxn(c, companyPagos, cfdiByUuid);

    switch (key) {
      case 'uuid':
        return (
          <button
            type="button"
            onClick={() => openCfdiDetail(c.uuid)}
            className="text-left hover:text-blue-700 cursor-pointer"
          >
            <p className="font-semibold text-slate-900">
              {c.serie}-{c.folio}{' '}
              <span className="rounded bg-slate-100 px-1 text-[10px] font-medium text-slate-600">
                {CATALOGO_TIPO_CFDI[c.tipo] || c.tipo}
              </span>
            </p>
            <p className="font-mono-code text-[11px] text-blue-600">{shortUuid(c.uuid)}</p>
          </button>
        );
      case 'nombre_receptor':
        return (
          <div className="max-w-[190px] truncate font-medium text-slate-800" title={c.nombre_receptor}>
            {c.nombre_receptor}
          </div>
        );
      case 'rfc_receptor':
        return <span className="font-mono-code text-slate-700">{c.rfc_receptor}</span>;
      case 'regimen_receptor':
        return <span className="font-mono-code text-slate-600">{c.regimen_receptor}</span>;
      case 'regimen_receptor_desc':
        return (
          <span className="max-w-[180px] truncate block text-slate-600">
            {CATALOGO_REGIMEN[c.regimen_receptor] || c.regimen_receptor}
          </span>
        );
      case 'nombre_emisor':
        return (
          <div className="max-w-[190px] truncate font-medium text-slate-800" title={c.nombre_emisor}>
            {c.nombre_emisor}
          </div>
        );
      case 'rfc_emisor':
        return <span className="font-mono-code text-slate-700">{c.rfc_emisor}</span>;
      case 'regimen_emisor':
        return <span className="font-mono-code text-slate-600">{c.regimen_emisor}</span>;
      case 'regimen_emisor_desc':
        return (
          <span className="max-w-[180px] truncate block text-slate-600">
            {CATALOGO_REGIMEN[c.regimen_emisor] || c.regimen_emisor}
          </span>
        );
      case 'efecto_impuestos':
        return (
          <button
            type="button"
            onClick={() => setTaxEffectCfdi(c)}
            title={rowMeta.efectoDetalle}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer ${rowMeta.efectoEstado === 'con_efecto'
              ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
              : rowMeta.efectoEstado === 'con_alertas'
                ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
          >
            <Sparkles className="h-3 w-3" />
            {rowMeta.efectoLabel}
          </button>
        );
      case 'validaciones':
        return rowMeta.validaciones.length === 0 ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700">
            <CheckCircle2 className="h-3 w-3" /> OK
          </span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {rowMeta.validaciones.map((v, idx) => (
              <span
                key={idx}
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${v.variant === 'danger'
                  ? 'bg-rose-100 text-rose-800'
                  : v.variant === 'warning'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-blue-50 text-blue-800'
                  }`}
              >
                <AlertTriangle className="h-2.5 w-2.5" />
                {v.label}
              </span>
            ))}
          </div>
        );
      case 'fecha_emision':
        return <span className="text-slate-600">{formatShortDate(c.fecha_fiscal)}</span>;
      case 'fecha_timbrado':
        return <span className="text-slate-600">{formatDateTime(c.fecha_timbrado)}</span>;
      case 'forma_pago':
        return (
          <span className="max-w-[165px] truncate block text-slate-600" title={CATALOGO_FORMA_PAGO[c.forma_pago]}>
            {CATALOGO_FORMA_PAGO[c.forma_pago] || c.forma_pago || '—'}
          </span>
        );
      case 'forma_pago_codigo':
        return <span className="font-mono-code text-slate-600">{c.forma_pago || '—'}</span>;
      case 'metodo_pago':
        return (
          <span className="text-slate-600">
            {c.metodo_pago === 'PUE'
              ? 'Pago en una sola exhibición'
              : c.metodo_pago === 'PPD'
                ? 'Pago en parcialidades o diferido'
                : '—'}
          </span>
        );
      case 'metodo_pago_codigo':
        return c.metodo_pago ? (
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
            {c.metodo_pago}
          </span>
        ) : (
          <span className="text-slate-400">—</span>
        );
      case 'moneda':
        return <span className="font-mono-code font-semibold text-slate-700">{c.moneda}</span>;
      case 'tipo_cambio':
        return <span className="font-mono-code text-slate-600">{c.tipo_cambio.toFixed(4)}</span>;
      case 'subtotal_mxn':
        return <Money value={c.subtotal * fx} />;
      case 'subtotal':
        return <Money value={c.subtotal} moneda={c.moneda} />;
      case 'total_descuento_mxn':
        return <Money value={c.descuento * fx} />;
      case 'total_descuento':
        return <Money value={c.descuento} moneda={c.moneda} />;
      case 'neto_mxn':
        return <Money value={(c.subtotal - c.descuento) * fx} />;
      case 'neto':
        return <Money value={c.subtotal - c.descuento} moneda={c.moneda} />;
      case 'traslado_iva_mxn':
        return <Money value={c.iva_trasladado} />;
      case 'traslado_iva':
        return <Money value={c.iva_trasladado / fx} moneda={c.moneda} />;
      case 'traslado_ieps_mxn':
        return <Money value={c.ieps} />;
      case 'traslado_ieps':
        return <Money value={c.ieps / fx} moneda={c.moneda} />;
      case 'traslado_isr_mxn':
        return <Money value={c.isr_trasladado ?? 0} />;
      case 'traslado_isr':
        return <Money value={(c.isr_trasladado ?? 0) / fx} moneda={c.moneda} />;
      case 'retencion_isr_mxn':
        return <Money value={c.isr_retenido} />;
      case 'retencion_isr':
        return <Money value={c.isr_retenido / fx} moneda={c.moneda} />;
      case 'retencion_iva_mxn':
        return <Money value={c.iva_retenido} />;
      case 'retencion_iva':
        return <Money value={c.iva_retenido / fx} moneda={c.moneda} />;
      case 'retencion_ieps_mxn':
        return <Money value={c.ieps_retenido ?? 0} />;
      case 'retencion_ieps':
        return <Money value={(c.ieps_retenido ?? 0) / fx} moneda={c.moneda} />;
      case 'total_mxn':
        return (
          <span className="font-semibold text-slate-900">
            <Money value={c.total_mxn} />
          </span>
        );
      case 'total':
        return (
          <span className="font-semibold text-slate-900">
            <Money value={c.total} moneda={c.moneda} />
          </span>
        );
      case 'saldo_factura':
        if (bal.estadoPago === 'na') return <span className="text-slate-400">—</span>;
        return (
          <span
            className={`font-semibold ${bal.saldoMxn > 0.5 ? 'text-amber-700' : 'text-emerald-700'
              }`}
          >
            <Money value={bal.saldoMxn} />
          </span>
        );
      case 'cfdis_pago_rel':
        return (
          <span
            className={`inline-flex min-w-6 items-center justify-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${bal.repCount > 0 ? 'bg-emerald-50 text-emerald-700' : 'text-slate-400'
              }`}
          >
            {bal.repCount}
          </span>
        );
      case 'cfdis_egreso_rel':
        return <span className="text-slate-600">{rel?.egresoCount ?? 0}</span>;
      case 'total_egresos_rel':
        return <Money value={rel?.egresoTotalMxn ?? 0} />;
      case 'asociados':
        return (
          <button
            type="button"
            onClick={() => openCfdiDetail(c.uuid)}
            title="Ver documentos y complementos asociados"
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold cursor-pointer ${rowMeta.asociadosCount > 0
              ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
              : 'text-slate-400 hover:bg-slate-100'
              }`}
          >
            <Link2 className="h-3 w-3" />
            {rowMeta.asociadosCount}
          </button>
        );
      case 'uso_cfdi':
        return (
          <span
            className="font-mono-code text-slate-600"
            title={CATALOGO_USO_CFDI[c.uso_cfdi] || c.uso_cfdi}
          >
            {c.uso_cfdi}
          </span>
        );
      case 'tipo_relacion':
        return <span className="text-slate-600">{rel?.tipo || '—'}</span>;
      case 'uuid_relacionado':
        return (
          <span className="font-mono-code text-[11px] text-slate-500">
            {rel ? shortUuid(rel.uuidRel) : '—'}
          </span>
        );
      case 'estatus_sat':
        return estatusSatBadge(c.estatus_sat);
      case 'fecha_cancelacion':
        return <span className="text-slate-500">{formatShortDate(c.fecha_cancelacion)}</span>;
      case 'poliza_aspel':
        return c.poliza_aspel ? (
          <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono-code text-[11px] font-semibold text-emerald-700">
            {c.poliza_aspel}
          </span>
        ) : (
          <span className="text-slate-400">Pendiente</span>
        );
      default: {
        const val = getPlainColValue(key, c);
        return <span className="text-slate-600">{val !== '' ? String(val) : '—'}</span>;
      }
    }
  };

  const showCancellationSchema = estatusTab === 'en_cancelacion' && cancelViewDedicated;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            {direccion === 'E' ? 'CFDIs emitidos' : 'CFDIs recibidos'}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {direccion === 'E'
              ? 'Comprobantes fiscales expedidos a clientes, pagos REP y nómina timbrada.'
              : 'Comprobantes fiscales recibidos de proveedores y prestadores de servicios.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedUuids.size > 0 && (
            <button
              type="button"
              onClick={() => setSelectedUuids(new Set())}
              className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer"
            >
              {selectedUuids.size} seleccionado(s) · Limpiar
            </button>
          )}
          <button
            type="button"
            onClick={handleResetAllFilters}
            className="btn btn-secondary inline-flex items-center gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reiniciar filtros
          </button>
          <button
            type="button"
            onClick={() => void copiarEnlace()}
            className="btn btn-secondary inline-flex items-center gap-1.5"
            title="Copia un enlace con los filtros actuales"
          >
            <Link2 className="h-3.5 w-3.5" />
            Copiar enlace
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadMultipleCfdisBundle(
                targetExportList,
                db.conceptos,
                `XML_${direccion === 'E' ? 'Emitidos' : 'Recibidos'}_${activeEmpresa.rfc}`,
              )
            }
            disabled={targetExportList.length === 0}
            className="btn btn-secondary inline-flex items-center gap-1.5"
          >
            <FileArchive className="h-3.5 w-3.5" />
            Descargar ZIP ({targetExportList.length})
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CFDIs
          </button>
        </div>
      </div>

      {/* Pill de filtro cruzado desde Indicadores / Visor */}
      {presetUuids && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/80 px-3.5 py-2 text-xs text-blue-900">
          <span>
            <strong>Filtro activo:</strong> {presetTitle} ({filtered.length} resultado(s))
          </span>
          <button
            type="button"
            onClick={() => {
              setPresetUuids(null);
              setPresetTitle(null);
            }}
            className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-950 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" /> Quitar filtro
          </button>
        </div>
      )}

      {/* Rango de fechas, ocultar tableros sin datos y botón Constructor de Filtros Avanzados */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-500">Ejercicio</span>
            <select
              name="cfdi-ejercicio"
              aria-label="Ejercicio fiscal"
              value={selectedYearFilter}
              onChange={(e) => {
                const y = e.target.value;
                if (y === 'ALL') {
                  setFechaIni('2020-01-01');
                  setFechaFin('2027-12-31');
                } else {
                  setFechaIni(`${y}-01-01`);
                  setFechaFin(`${y}-12-31`);
                }
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
              <option value="ALL">Todos los años</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-500">Desde</span>
            <input
              type="date"
              name="cfdi-fecha-desde"
              aria-label="Fecha desde"
              value={fechaIni}
              onChange={(e) => setFechaIni(e.target.value)}
              className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-800"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-500">Hasta</span>
            <input
              type="date"
              name="cfdi-fecha-hasta"
              aria-label="Fecha hasta"
              value={fechaFin}
              onChange={(e) => setFechaFin(e.target.value)}
              className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-800"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                ['nov', `Nov ${activePresetYear}`],
                ['oct', `Oct ${activePresetYear}`],
                ['year', `Todo ${activePresetYear}`],
                ['all', 'Histórico'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => applyPresetRange(k)}
                className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {emptyBoardsCount > 0 && (
            <button
              type="button"
              onClick={() => setHideEmptyBoards((v) => !v)}
              title="Mostrar u ocultar tarjetas de tipos sin comprobantes"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              {hideEmptyBoards ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span>
                Tableros sin datos: <strong>{emptyBoardsCount}</strong>
              </span>
            </button>
          )}

          <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={soloConAlertas}
              onChange={(e) => setSoloConAlertas(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            Solo con alertas
          </label>

          <button
            type="button"
            onClick={() => {
              setDraftRules(
                appliedRules.length > 0
                  ? appliedRules.map((r) => ({ ...r }))
                  : [{ id: `r-${Date.now()}`, field: 'forma_pago', op: 'eq', value: '' }],
              );
              setAdvModalOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${activeAdvCount > 0
              ? 'border-blue-300 bg-blue-50 text-blue-700'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
          >
            <Filter className="h-3.5 w-3.5" />
            Filtros avanzados
            {activeAdvCount > 0 && (
              <span className="rounded-full bg-blue-600 px-1.5 py-0.2 text-[10px] font-bold text-white">
                {activeAdvCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Tarjetas KPI por tipo de CFDI (Periodo + Acumulado anual en pesos y conteo) */}
      <div
        className={`stagger-grid grid grid-cols-1 gap-3 sm:grid-cols-2 ${visibleCards.length >= 5
          ? 'lg:grid-cols-5'
          : visibleCards.length === 4
            ? 'lg:grid-cols-4'
            : 'lg:grid-cols-3'
          }`}
      >
        {visibleCards.map((card) => {
          const selected = tipoFilter === card.tipo;
          return (
            <button
              key={card.tipo}
              type="button"
              onClick={() => setTipoFilter(selected ? 'ALL' : card.tipo)}
              className={`card-interactive rounded-2xl border border-l-4 bg-white p-3.5 text-left cursor-pointer ${card.accent
                } ${selected
                  ? 'border-blue-500 ring-2 ring-blue-500/20 shadow-sm'
                  : 'border-slate-200 hover:border-blue-300'
                }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">{card.label}</span>
                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                  {card.periodCount} CFDIs
                </span>
              </div>
              <div className="mt-2">
                <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                  Periodo
                </p>
                <p className="text-base font-bold text-slate-900">
                  <Money value={card.periodAmount} animate />
                </p>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500">
                <span>Acumulado ({card.yearCount} CFDIs)</span>
                <span className="font-semibold text-slate-700">
                  <Money value={card.yearAmount} />
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Tabla de comprobantes con doble fila de pestañas rápidas */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {/* Sub-pestañas de tipo de comprobante */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3.5 py-2.5">
          <div className="flex flex-wrap gap-1">
            {(
              [
                ['ALL', 'Todos'],
                ['I', direccion === 'R' ? 'Gastos' : 'Ingresos'],
                ['E', 'Egresos'],
                ['P', 'Pagos'],
                ['N', 'Nómina'],
                ['T', 'Traslados'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTipoFilter(k)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${tipoFilter === k
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <span className="text-[11px] font-medium text-slate-500">
            Mostrando <strong>{filtered.length}</strong> comprobante(s)
          </span>
        </div>

        {/* Barra de estatus (Todos | Vigentes | Cancelados | En proceso de cancelación) + PUE/PPD + Columnas */}
        <div className="flex flex-col gap-3 border-b border-slate-200 p-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['todos', `Todos (${tabCounts.todos})`],
                ['vigente', `Vigentes (${tabCounts.vigente})`],
                ['cancelado', `Cancelados (${tabCounts.cancelado})`],
                ['en_cancelacion', `En proceso de cancelación (${tabCounts.en_cancelacion})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setEstatusTab(k)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${estatusTab === k
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
              >
                {k === 'en_cancelacion' && tabCounts.en_cancelacion > 0 && (
                  <span
                    className={`h-2 w-2 rounded-full ${estatusTab === k ? 'bg-white' : 'bg-rose-600'
                      }`}
                  />
                )}
                {label}
              </button>
            ))}

            {estatusTab === 'en_cancelacion' && (
              <button
                type="button"
                onClick={() => setCancelViewDedicated((v) => !v)}
                className="ml-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                {cancelViewDedicated ? 'Ver tabla completa' : 'Ver trámite de cancelación'}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sub-tabs Todos / PUE / PPD */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
              {(['ALL', 'PUE', 'PPD'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMetodoFilter(m)}
                  className={`rounded-lg px-2.5 py-1 cursor-pointer ${metodoFilter === m ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                    }`}
                >
                  {m === 'ALL' ? 'Todos' : m}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:w-56 sm:flex-none">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                name="cfdi-busqueda"
                aria-label="Buscar CFDI por UUID, RFC o nombre"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por UUID, RFC o nombre..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              title="Ordenar por fecha"
              className="btn btn-secondary btn-sm inline-flex items-center gap-1"
            >
              <ArrowDownUp className="h-3.5 w-3.5" />
              {sortDir === 'desc' ? 'Recientes' : 'Antiguos'}
            </button>

            {!showCancellationSchema && (
              <ColumnConfigMenu
                columns={ALL_COLUMNS}
                visibleKeys={visibleCols}
                onChange={handleColsChange}
                onReset={() => handleColsChange(defaultCols)}
              />
            )}
          </div>
        </div>

        {/* Vista dedicada de 7 columnas para "En proceso de cancelación" vs Tabla general de 60 columnas */}
        <div className="overflow-x-auto">
          {showCancellationSchema ? (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-amber-50/60 text-slate-700">
                <tr>
                  <th className="px-3.5 py-3 font-semibold">UUID / Folio</th>
                  <th className="px-3.5 py-3 font-semibold">
                    {direccion === 'E' ? 'Receptor' : 'Emisor'}
                  </th>
                  <th className="px-3.5 py-3 text-right font-semibold">Total MXN</th>
                  <th className="px-3.5 py-3 font-semibold">Estatus de proceso de cancelación</th>
                  <th className="px-3.5 py-3 font-semibold">Fecha de solicitud</th>
                  <th className="px-3.5 py-3 font-semibold">Motivo SAT</th>
                  <th className="px-3.5 py-3 font-semibold">Folio de sustitución</th>
                  <th className="px-3.5 py-3 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      No hay comprobantes en proceso de cancelación en el periodo seleccionado.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((c) => {
                    const rel = relMap.get(c.uuid);
                    const conceptos = db.conceptos.filter((item) => item.uuid === c.uuid);
                    const motivoCode = c.motivo_cancelacion || (rel?.tipo === '04' ? '01' : '02');
                    const sustUuid =
                      c.folio_sustitucion || (rel?.tipo === '04' ? rel.uuidRel : null);
                    const cpName = direccion === 'E' ? c.nombre_receptor : c.nombre_emisor;
                    const cpRfc = direccion === 'E' ? c.rfc_receptor : c.rfc_emisor;

                    return (
                      <tr key={c.uuid} className="hover:bg-amber-50/30">
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openCfdiDetail(c.uuid)}
                            className="text-left hover:text-blue-700 cursor-pointer"
                          >
                            <p className="font-semibold text-slate-900">
                              {c.serie}-{c.folio}
                            </p>
                            <p className="font-mono-code text-[11px] text-blue-600">
                              {shortUuid(c.uuid)}
                            </p>
                          </button>
                        </td>
                        <td className="px-3.5 py-3">
                          <p className="font-medium text-slate-900">{cpName}</p>
                          <p className="font-mono-code text-[10px] text-slate-500">{cpRfc}</p>
                        </td>
                        <td className="px-3.5 py-3 text-right font-bold text-slate-900 whitespace-nowrap">
                          <Money value={c.total_mxn} />
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <StatusBadge variant="warning" dot>
                            {c.estatus_proceso_cancelacion ||
                              (direccion === 'R'
                                ? 'Pendiente de aceptación en Buzón Tributario (72h)'
                                : 'En espera de aceptación del receptor')}
                          </StatusBadge>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap text-slate-600">
                          {formatShortDate(c.fecha_solicitud_cancelacion || c.fecha_fiscal)}
                        </td>
                        <td className="px-3.5 py-3 text-slate-700">
                          {CATALOGO_MOTIVO_CANCELACION[motivoCode] || motivoCode}
                        </td>
                        <td className="px-3.5 py-3 font-mono-code text-[11px] text-slate-600 whitespace-nowrap">
                          {sustUuid ? shortUuid(sustUuid) : 'No aplica'}
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openCfdiDetail(c.uuid)}
                              title="Ver CFDI"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadSingleCfdiXml(c, conceptos)}
                              title="Descargar XML"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openCfdiPdf(c.uuid)}
                              title="Representación impresa PDF"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                            >
                              <FileText className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="w-8 px-2.5 py-3">
                    <input
                      type="checkbox"
                      name="cfdi-select-all"
                      aria-label="Seleccionar todos los CFDIs visibles"
                      checked={
                        paginatedRows.length > 0 &&
                        paginatedRows.every((c) => selectedUuids.has(c.uuid))
                      }
                      onChange={(e) => {
                        setSelectedUuids((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) {
                            paginatedRows.forEach((c) => next.add(c.uuid));
                          } else {
                            paginatedRows.forEach((c) => next.delete(c.uuid));
                          }
                          return next;
                        });
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 cursor-pointer"
                    />
                  </th>
                  {orderedVisibleCols.map((col) => (
                    <th
                      key={col.key}
                      className={`px-2.5 py-3 font-semibold whitespace-nowrap ${isNumericCol(col.key)
                        ? 'text-right'
                        : col.key === 'asociados' || col.key === 'cfdis_pago_rel'
                          ? 'text-center'
                          : ''
                        }`}
                    >
                      {col.label}
                    </th>
                  ))}
                  <th className="sticky right-0 bg-slate-50 px-2.5 py-3 text-right font-semibold shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                    Acciones
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={orderedVisibleCols.length + 2}
                      className="px-4 py-10 text-center text-slate-500"
                    >
                      Sin CFDIs encontrados con los filtros seleccionados.
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((c) => {
                    const conceptos = db.conceptos.filter((item) => item.uuid === c.uuid);
                    const isChecked = selectedUuids.has(c.uuid);

                    return (
                      <tr
                        key={c.uuid}
                        className={`group ${isChecked ? 'bg-blue-50/40' : 'hover:bg-slate-50/80'
                          }`}
                      >
                        <td className="px-2.5 py-2.5">
                          <input
                            type="checkbox"
                            name={`cfdi-select-${c.uuid}`}
                            aria-label={`Seleccionar CFDI ${c.serie}-${c.folio}`}
                            checked={isChecked}
                            onChange={(e) => {
                              setSelectedUuids((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(c.uuid);
                                else next.delete(c.uuid);
                                return next;
                              });
                            }}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 cursor-pointer"
                          />
                        </td>
                        {orderedVisibleCols.map((col) => (
                          <td
                            key={col.key}
                            className={`px-2.5 py-2.5 whitespace-nowrap ${isNumericCol(col.key)
                              ? 'text-right'
                              : col.key === 'asociados' || col.key === 'cfdis_pago_rel'
                                ? 'text-center'
                                : ''
                              }`}
                          >
                            {renderCellContent(col.key, c)}
                          </td>
                        ))}
                        <td className="sticky right-0 bg-white group-hover:bg-slate-50 px-2.5 py-2.5 whitespace-nowrap text-right shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)]">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openCfdiDetail(c.uuid)}
                              title="Ver CFDI"
                              aria-label="Ver CFDI"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadSingleCfdiXml(c, conceptos)}
                              title="Descargar XML"
                              aria-label="Descargar XML"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openCfdiPdf(c.uuid)}
                              title="Vista PDF (Representación impresa)"
                              aria-label="Vista PDF (Representación impresa)"
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                            >
                              <FileText className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Barra de paginación */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <span>
              {filtered.length === 0
                ? '0 registros'
                : pageSize <= 0
                  ? `1–${filtered.length} de ${filtered.length} registros`
                  : `${(safePage - 1) * pageSize + 1}–${Math.min(
                    safePage * pageSize,
                    filtered.length,
                  )} de ${filtered.length} registros`}
            </span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              aria-label="Registros por página"
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
            >
              <option value={15}>15 por página</option>
              <option value={20}>20 por página</option>
              <option value={50}>50 por página</option>
              <option value={0}>Todos</option>
            </select>
          </div>

          {pageSize > 0 && totalPages > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="btn btn-secondary btn-icon"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-2 font-semibold text-slate-700">
                Página {safePage} de {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="btn btn-secondary btn-icon"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modal Constructor Dinámico de Filtros Avanzados (multicondición) */}
      {advModalOpen && (
        <div className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
          <div className="animate-modal-card w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Filtros avanzados</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Filtra y cruza información específica combinando múltiples condiciones sobre tus CFDIs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdvModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 max-h-[55vh] space-y-2.5 overflow-y-auto pr-1">
              {draftRules.map((rule, idx) => (
                <div
                  key={rule.id}
                  className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-12 sm:items-center"
                >
                  <div className="sm:col-span-5">
                    <label className="mb-0.5 block text-[10px] font-semibold uppercase text-slate-400">
                      Campo #{idx + 1}
                    </label>
                    <select
                      value={rule.field}
                      onChange={(e) => {
                        const nextField = e.target.value as AdvRuleField;
                        const isNum = ADV_FIELD_OPTIONS.find((f) => f.value === nextField)?.isNumeric;
                        setDraftRules((prev) =>
                          prev.map((r) =>
                            r.id === rule.id
                              ? { ...r, field: nextField, op: isNum ? 'gte' : 'contains' }
                              : r,
                          ),
                        );
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      {ADV_FIELD_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-0.5 block text-[10px] font-semibold uppercase text-slate-400">
                      Operador
                    </label>
                    <select
                      value={rule.op}
                      onChange={(e) =>
                        setDraftRules((prev) =>
                          prev.map((r) =>
                            r.id === rule.id ? { ...r, op: e.target.value as AdvRuleOp } : r,
                          ),
                        )
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      {ADV_OP_OPTIONS.map((op) => (
                        <option key={op.value} value={op.value}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-0.5 block text-[10px] font-semibold uppercase text-slate-400">
                      Valor
                    </label>
                    <input
                      type="text"
                      value={rule.value}
                      onChange={(e) =>
                        setDraftRules((prev) =>
                          prev.map((r) =>
                            r.id === rule.id ? { ...r, value: e.target.value } : r,
                          ),
                        )
                      }
                      placeholder="Escribe un valor..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    />
                  </div>

                  <div className="flex justify-end sm:col-span-1 sm:pt-4">
                    <button
                      type="button"
                      onClick={() =>
                        setDraftRules((prev) =>
                          prev.length <= 1
                            ? [{ id: `r-${Date.now()}`, field: 'forma_pago', op: 'eq', value: '' }]
                            : prev.filter((r) => r.id !== rule.id),
                        )
                      }
                      title="Eliminar condición"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}

              <button
                type="button"
                onClick={() =>
                  setDraftRules((prev) => [
                    ...prev,
                    { id: `r-${Date.now()}`, field: 'rfc_contraparte', op: 'contains', value: '' },
                  ])
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-blue-300 bg-blue-50/50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Nuevo filtro
              </button>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => {
                  setDraftRules([{ id: `r-${Date.now()}`, field: 'forma_pago', op: 'eq', value: '' }]);
                  setAppliedRules([]);
                  setAdvModalOpen(false);
                }}
                className="btn btn-secondary"
              >
                Limpiar filtros
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAdvModalOpen(false)}
                  className="btn btn-secondary"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAppliedRules(draftRules.filter((r) => r.value.trim() !== ''));
                    setAdvModalOpen(false);
                  }}
                  className="btn btn-primary"
                >
                  Aplicar filtros
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Explorador de Efecto en Impuestos por CFDI */}
      {taxEffectCfdi && (
        <div className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]">
          <div className="animate-modal-pop w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Efecto en impuestos · {taxEffectCfdi.serie}-{taxEffectCfdi.folio}
                </h3>
                <p className="font-mono-code text-[11px] text-slate-500">
                  {taxEffectCfdi.uuid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTaxEffectCfdi(null)}
                aria-label="Cerrar"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {(() => {
              const meta = getCfdiRowTaxAndAlerts(db, activeEmpresa, taxEffectCfdi);
              return (
                <div className="mt-4 space-y-3 text-xs">
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-blue-950">
                    <p className="font-bold">{meta.efectoLabel}</p>
                    <p className="mt-1 leading-relaxed text-blue-900">{meta.efectoDetalle}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-slate-50 p-3">
                    <div>
                      <span className="text-[11px] text-slate-500">Base MXN</span>
                      <p className="font-bold text-slate-900">
                        <Money
                          value={
                            (taxEffectCfdi.subtotal - taxEffectCfdi.descuento) *
                            (taxEffectCfdi.moneda === 'MXN' ? 1 : taxEffectCfdi.tipo_cambio)
                          }
                        />
                      </p>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500">IVA Trasladado</span>
                      <p className="font-bold text-slate-900">
                        <Money value={taxEffectCfdi.iva_trasladado} />
                      </p>
                    </div>
                  </div>

                  {meta.validaciones.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                      <p className="font-bold text-amber-900">Validaciones detectadas:</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-amber-800">
                        {meta.validaciones.map((v, i) => (
                          <li key={i}>{v.label}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        const p = taxEffectCfdi.fecha_fiscal.slice(0, 7);
                        setTaxEffectCfdi(null);
                        navigate('iva', { periodo: p });
                      }}
                      className="rounded-xl border border-slate-200 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Ver en Cédula IVA
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const p = taxEffectCfdi.fecha_fiscal.slice(0, 7);
                        setTaxEffectCfdi(null);
                        navigate('isr', { periodo: p });
                      }}
                      className="btn btn-primary"
                    >
                      Ver en Cédula ISR
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
