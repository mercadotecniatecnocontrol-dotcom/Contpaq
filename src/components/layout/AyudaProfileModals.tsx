import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Building2,
  CheckCheck,
  CheckCircle2,
  HelpCircle,
  LogOut,
  Mail,
  Search,
  Shield,
  Sparkles,
  UserCircle2,
  X,
} from 'lucide-react';
import type { FiscalRoute, NotificacionFiscal, TipoNotificacion } from '../../types/fiscal';
import {
  canAccessRoute,
  normalizeFiscalRoute,
  type RouteFilterPreset,
  useFiscal,
} from '../../context/FiscalContext';
import { PAGE_GUIDE_CATALOG, type PageGuideDefinition } from '../../services/pageGuideEngine';
import { CATALOGO_REGIMEN, CATALOGO_ROLES, formatDateTime, shortUuid } from '../../utils/format';
import { StatusBadge } from '../shared/StatusBadge';

// =========================================================================
// 1. MODAL MI PERFIL (Equivalente a /perfil -> Mi perfil + Mis empresas)
// =========================================================================
interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({ open, onClose }) => {
  const { currentUser, db, activeEmpresa, selectEmpresa, navigate, logout } = useFiscal();

  if (!open) return null;

  const initials = currentUser.nombre
    .split(/\s+/)
    .filter((w) => w.length > 1 && !w.includes('.'))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'NM';

  return (
    <div className="no-print animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]">
      <div className="animate-modal-card w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/10 text-blue-700">
              <UserCircle2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Mi perfil y empresas</h2>
              <p className="text-xs text-slate-500">
                Información del titular de la cuenta y empresas fiscales asignadas
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[78vh] space-y-5 overflow-y-auto p-5">
          {/* Tarjeta Mi Perfil */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-sm font-bold text-white shadow-sm">
                  {initials}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900">{currentUser.nombre}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-600">
                    <Mail className="h-3.5 w-3.5 text-slate-400" />
                    {currentUser.correo}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800">
                      <Shield className="h-3 w-3" />
                      Tipo de cuenta: {CATALOGO_ROLES[currentUser.rol].label}
                    </span>
                    <span className="rounded-full bg-slate-200/70 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                      {currentUser.area}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  void logout();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                Cerrar sesión
              </button>
            </div>
          </div>

          {/* Tabla Mis empresas */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Mis empresas ({db.empresas.length})
              </h3>
              {canAccessRoute(currentUser.rol, 'empresas') && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate('empresas');
                  }}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                >
                  Administrar empresas →
                </button>
              )}
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3.5 py-2.5">Razón social</th>
                    <th className="px-3.5 py-2.5">RFC</th>
                    <th className="px-3.5 py-2.5">Régimen</th>
                    <th className="px-3.5 py-2.5">Rol</th>
                    <th className="px-3.5 py-2.5 text-right">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {db.empresas.map((emp) => {
                    const isCurrent = emp.id === activeEmpresa.id;
                    const userRel = db.usuarios.find(
                      (u) =>
                        u.empresa_id === emp.id &&
                        u.correo.toLowerCase() === currentUser.correo.toLowerCase(),
                    );
                    const rol = userRel?.rol || currentUser.rol;
                    return (
                      <tr key={emp.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5 font-semibold text-slate-900">
                          <div className="flex items-center gap-2">
                            <Building2 className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                            <span>{emp.razon_social}</span>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono-code text-slate-700">{emp.rfc}</td>
                        <td className="px-3.5 py-2.5 text-slate-600">
                          {emp.regimen} · {CATALOGO_REGIMEN[emp.regimen] || emp.regimen_descripcion}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <StatusBadge variant="info">{CATALOGO_ROLES[rol].label}</StatusBadge>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          {isCurrent ? (
                            <StatusBadge variant="success" dot>
                              Empresa activa
                            </StatusBadge>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                selectEmpresa(emp.id);
                                onClose();
                              }}
                              className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 cursor-pointer"
                            >
                              Seleccionar
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// =========================================================================
// 2. CAJÓN DE AYUDA Y MANUAL DE REFERENCIA (Manual + Novedades)
// =========================================================================
interface AyudaDrawerProps {
  open: boolean;
  onClose: () => void;
}

const PLATFORM_UPDATES: Array<{
  version: string;
  fecha: string;
  titulo: string;
  puntos: string[];
}> = [
  {
    version: 'Edición Operativa 2026.12',
    fecha: 'Diciembre 2026',
    titulo: 'Matrices anuales de impuestos, 58 columnas CFDI y constructor avanzado',
    puntos: [
      'Gestor de CFDIs ampliado a 58 columnas configurables y reordenables (incluyendo Saldo vivo de factura, regímenes, retenciones y traslados por impuesto), constructor dinámico de filtros avanzados y tabla dedicada para trámites en proceso de cancelación.',
      'Cédulas y matrices anuales mes a mes (Enero–Diciembre + Totales) en Impuestos IVA e ISR con desglose por tasas (16%, 8%, 0% y Exento) y resumen por tipo de documento.',
      'Cajón de detalle CFDI expandible con cálculo de saldo insoluto, exportación XLS de conceptos y alternador de vista Tarjetas / Tabla.',
      'Auditoría fiscal de proveedores sujetos al Art. 49 Bis del CFF, vista separada Emitidos vs Recibidos en Indicadores, zoom y envío por correo en Datos Fiscales, y menú lateral colapsable.',
    ],
  },
  {
    version: 'Edición Operativa 2026.11',
    fecha: 'Noviembre 2026',
    titulo: 'Bóveda criptográfica e.firma AES-256-GCM e impresión fiscal limpia',
    puntos: [
      'Validación criptográfica real X.509 + PKCS#8 (.cer/.key) y resguardo cifrado AES-256-GCM en servidor.',
      'Impresión oficial en una sola hoja para Constancia de Situación Fiscal, Opiniones 32-D SAT/IMSS y representación impresa de CFDIs.',
      'Conector dedicado de vinculación contable para Aspel SAE y Asistente Tecno con análisis multi-documento (XML, ZIP, PDF, Excel, CSV y Word).',
    ],
  },
];

export const AyudaDrawer: React.FC<AyudaDrawerProps> = ({ open, onClose }) => {
  const { activeRoute, currentUser, navigate, explainCurrentPageWithAssistant } = useFiscal();
  const [tab, setTab] = useState<'manual' | 'novedades'>('manual');
  const [query, setQuery] = useState('');
  const [selectedRoute, setSelectedRoute] = useState<FiscalRoute>(activeRoute);

  const allGuides = useMemo(() => {
    return (Object.values(PAGE_GUIDE_CATALOG) as PageGuideDefinition[]).filter((g) =>
      canAccessRoute(currentUser.rol, g.route),
    );
  }, [currentUser.rol]);

  const filteredGuides = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allGuides;
    return allGuides.filter(
      (g) =>
        g.titulo.toLowerCase().includes(q) ||
        g.nombreCorto.toLowerCase().includes(q) ||
        g.proposito.toLowerCase().includes(q) ||
        g.seccionesYElementos.some((s) => s.toLowerCase().includes(q)) ||
        g.dudasFrecuentes.some(
          (d) => d.pregunta.toLowerCase().includes(q) || d.respuesta.toLowerCase().includes(q),
        ),
    );
  }, [allGuides, query]);

  if (!open) return null;

  const activeGuide =
    filteredGuides.find((g) => g.route === selectedRoute) ||
    filteredGuides[0] ||
    PAGE_GUIDE_CATALOG[activeRoute];

  return (
    <div className="no-print animate-modal-backdrop fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]">
      <div className="animate-drawer-right flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Centro de Ayuda y Manual de Referencia
              </h2>
              <p className="text-xs text-slate-500">
                Documentación operativa por módulo y novedades del portal
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            aria-label="Cerrar ayuda"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs + Buscador */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setTab('manual')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  tab === 'manual'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Manual de referencia
              </button>
              <button
                type="button"
                onClick={() => setTab('novedades')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  tab === 'novedades'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Novedades
              </button>
            </div>

            {tab === 'manual' && (
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar en el manual..."
                  className="w-full rounded-xl border border-slate-200 bg-white py-1.5 pr-7 pl-8 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Contenido */}
        {tab === 'manual' ? (
          <div className="grid flex-1 grid-cols-1 overflow-hidden sm:grid-cols-12">
            {/* Índice izquierdo */}
            <div className="border-b border-slate-200 bg-slate-50/40 p-3 overflow-y-auto sm:col-span-4 sm:border-r sm:border-b-0">
              <p className="mb-2 px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Módulos ({filteredGuides.length})
              </p>
              <div className="space-y-1">
                {filteredGuides.map((g) => {
                  const isSel = activeGuide?.route === g.route;
                  return (
                    <button
                      key={g.route}
                      type="button"
                      onClick={() => setSelectedRoute(g.route)}
                      className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                        isSel
                          ? 'bg-blue-600 font-semibold text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="truncate">{g.nombreCorto}</span>
                      {g.route === activeRoute && (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                            isSel ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-700'
                          }`}
                        >
                          Actual
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Artículo derecho */}
            <div className="space-y-4 overflow-y-auto p-5 sm:col-span-8">
              {activeGuide ? (
                <>
                  <div>
                    <p className="text-[11px] font-semibold text-blue-700">
                      {activeGuide.ubicacionMenu}
                    </p>
                    <h3 className="mt-0.5 text-base font-bold text-slate-900">
                      {activeGuide.titulo}
                    </h3>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">
                      {activeGuide.proposito}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigate(activeGuide.route);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                    >
                      Ir a {activeGuide.nombreCorto}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        void explainCurrentPageWithAssistant(activeGuide.route);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Explicar con cifras en vivo
                    </button>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                    <h4 className="text-xs font-bold text-slate-900">
                      Elementos y controles de la pantalla
                    </h4>
                    <ul className="mt-2 space-y-2 text-xs leading-relaxed text-slate-600">
                      {activeGuide.seccionesYElementos.map((sec, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                          <span>{sec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {activeGuide.dudasFrecuentes.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-slate-900">Preguntas frecuentes</h4>
                      {activeGuide.dudasFrecuentes.map((faq, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-slate-200 bg-white p-3"
                        >
                          <p className="flex items-start gap-1.5 text-xs font-semibold text-slate-900">
                            <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                            {faq.pregunta}
                          </p>
                          <p className="mt-1 pl-5 text-xs leading-relaxed text-slate-600">
                            {faq.respuesta}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="py-10 text-center text-xs text-slate-500">
                  No se encontraron temas con ese término.
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {PLATFORM_UPDATES.map((rel) => (
              <div
                key={rel.version}
                className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-bold text-blue-800">
                    {rel.version}
                  </span>
                  <span className="text-xs text-slate-500">{rel.fecha}</span>
                </div>
                <h3 className="mt-2 text-sm font-bold text-slate-900">{rel.titulo}</h3>
                <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-slate-600">
                  {rel.puntos.map((p, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>{p}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// =========================================================================
// 3. MODAL VER TODAS LAS NOTIFICACIONES
// =========================================================================
interface NotificationsCenterModalProps {
  open: boolean;
  onClose: () => void;
}

const TIPO_LABELS: Record<TipoNotificacion, string> = {
  cancelacion_proceso: 'Cancelación en proceso',
  cfdi_cancelado: 'CFDI cancelado',
  descarga_error: 'Descarga SAT',
  indicador_incidencia: 'Indicadores',
  opinion_negativa: 'Opinión 32-D',
  efirma_vencimiento: 'e.firma (FIEL)',
};

function resolveModalNotifRoute(n: NotificacionFiscal): FiscalRoute {
  const fallbackByType: Record<string, FiscalRoute> = {
    cancelacion_proceso: n.titulo.toLowerCase().includes('recibido') ? 'recibidos' : 'emitidos',
    cfdi_cancelado: n.titulo.toLowerCase().includes('recibido') ? 'recibidos' : 'emitidos',
    descarga_error: 'sincronizacion',
    indicador_incidencia: 'indicadores',
    opinion_negativa: 'documentos',
    efirma_vencimiento: 'efirma',
  };
  return normalizeFiscalRoute(n.ruta_destino, fallbackByType[n.tipo] || 'sincronizacion');
}

export const NotificationsCenterModal: React.FC<NotificationsCenterModalProps> = ({
  open,
  onClose,
}) => {
  const {
    db,
    activeEmpresa,
    currentUser,
    notifPrefs,
    markNotificationRead,
    markAllNotificationsRead,
    navigate,
    openCfdiDetail,
  } = useFiscal();
  const [search, setSearch] = useState('');
  const [tipoFilter, setTipoFilter] = useState<'ALL' | TipoNotificacion>('ALL');
  const [readFilter, setReadFilter] = useState<'todas' | 'no_leidas' | 'leidas'>('todas');

  if (!open) return null;

  const companyNotifs = db.notificaciones.filter(
    (n) =>
      n.empresa_id === activeEmpresa.id &&
      notifPrefs[n.tipo] &&
      canAccessRoute(currentUser.rol, resolveModalNotifRoute(n)),
  );
  const unreadCount = companyNotifs.filter((n) => !n.leida).length;

  const filtered = companyNotifs.filter((n) => {
    if (tipoFilter !== 'ALL' && n.tipo !== tipoFilter) return false;
    if (readFilter === 'no_leidas' && n.leida) return false;
    if (readFilter === 'leidas' && !n.leida) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      n.titulo.toLowerCase().includes(q) ||
      n.mensaje.toLowerCase().includes(q) ||
      (n.uuid || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="no-print animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]">
      <div className="animate-modal-card flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/10 text-blue-700">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Historial de notificaciones ({companyNotifs.length})
              </h2>
              <p className="text-xs text-slate-500">
                {activeEmpresa.razon_social} · {unreadCount} pendiente(s) de lectura
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllNotificationsRead}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Marcar todas como leídas
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Filtros */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-5 py-3">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-semibold">
            {(
              [
                ['todas', 'Todas'],
                ['no_leidas', `No leídas (${unreadCount})`],
                ['leidas', 'Leídas'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setReadFilter(k)}
                className={`rounded-lg px-2.5 py-1 transition-colors cursor-pointer ${
                  readFilter === k ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <select
            value={tipoFilter}
            onChange={(e) => setTipoFilter(e.target.value as 'ALL' | TipoNotificacion)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="ALL">Todas las categorías</option>
            {(Object.keys(TIPO_LABELS) as TipoNotificacion[]).map((t) => (
              <option key={t} value={t}>
                {TIPO_LABELS[t]}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por mensaje o UUID..."
              className="w-full rounded-xl border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Lista */}
        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="py-12 text-center text-xs text-slate-500">
              No hay notificaciones que coincidan con los filtros seleccionados.
            </p>
          ) : (
            filtered.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  markNotificationRead(n.id);
                  onClose();
                  const targetRoute = resolveModalNotifRoute(n);
                  const preset: RouteFilterPreset | undefined =
                    n.tipo === 'cancelacion_proceso'
                      ? { estatus: 'en_cancelacion' }
                      : n.tipo === 'cfdi_cancelado'
                        ? { estatus: 'cancelado' }
                        : undefined;
                  navigate(targetRoute, preset);
                  if (n.uuid && db.cfdis.some((c) => c.uuid === n.uuid)) {
                    openCfdiDetail(n.uuid);
                  }
                }}
                className={`flex w-full items-start justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 cursor-pointer ${
                  !n.leida ? 'bg-blue-50/40' : ''
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      variant={
                        n.tipo === 'opinion_negativa' || n.tipo === 'cancelacion_proceso'
                          ? 'danger'
                          : n.tipo === 'indicador_incidencia' || n.tipo === 'efirma_vencimiento'
                            ? 'warning'
                            : 'info'
                      }
                    >
                      {TIPO_LABELS[n.tipo]}
                    </StatusBadge>
                    <p className="text-xs font-bold text-slate-900">{n.titulo}</p>
                    {!n.leida && <span className="h-2 w-2 rounded-full bg-blue-600" />}
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{n.mensaje}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                    <span>{formatDateTime(n.fecha)}</span>
                    {n.uuid && (
                      <span className="font-mono-code font-medium text-blue-600">
                        UUID {shortUuid(n.uuid)}
                      </span>
                    )}
                  </div>
                </div>
                <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
