import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Cfdi,
  CfdiConcepto,
  CfdiPago,
  CfdiRelacion,
  DescargaSat,
  DocumentoFiscal,
  Empresa,
  FiscalDatabaseState,
  FiscalRoute,
  IndicadorDefinicion,
  NotificacionFiscal,
  PreferenciasNotificacion,
  RolEmpresa,
  SentidoDocumento,
  TipoDocumentoFiscal,
} from '../types/fiscal';
import {
  type AuthUserProfile,
  type BackendActorHeaders,
  type BackendHealthStatus,
  type SatSoapPreviewResponse,
  createEmptyFiscalState,
  cuerpoJson,
  fiscalRepository,
  purgeLegacyClientStorage,
} from '../services/fiscalRepository';
import type {
  AssistantMessage,
  AssistantPendingAction,
  AssistantSessionMemory,
} from '../services/assistantEngine';
import { buildAssistantAlerts } from '../services/assistantAlerts';
import type { AnalyzedDocument } from '../services/documentAnalyzer';
import { daysUntil } from '../utils/format';
import {
  safeJsonParse,
  sanitizeEmailInput,
  sanitizeFileName,
  sanitizeRfcInput,
  sanitizeSafeUrl,
  sanitizeTextInput,
} from '../utils/security';

const PREFS_HIDE_KEY = 'tecnocontrol_fiscal_hide_amounts';
const PREFS_NOTIF_KEY = 'tecnocontrol_fiscal_notif_prefs';
const PREFS_EMPRESA_KEY = 'tecnocontrol_fiscal_active_empresa';

// Cierre al cerrar el navegador o reiniciar: cada pestaña abierta del portal deja un "latido"
// cada 5 s. Si al abrir el portal no hay latido reciente ni otra pestaña que responda, el
// navegador estuvo cerrado y se pide iniciar sesión de nuevo (aunque la cookie siga guardada).
const CLAVE_LATIDO = 'tc_latido';
const CANAL_PESTANAS = 'tc_pestanas';
const LATIDO_RECIENTE_MS = 20 * 1000;
const ULTIMO_LATIDO_AL_CARGAR = (() => {
  try {
    return Number(localStorage.getItem(CLAVE_LATIDO)) || 0;
  } catch {
    return Date.now(); // sin almacenamiento no se puede saber: no se fuerza el cierre
  }
})();

/** ¿Hay otra pestaña del portal abierta? (responde aunque esté en segundo plano) */
function hayOtraPestanaAbierta(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof BroadcastChannel === 'undefined') return resolve(false);
    const canal = new BroadcastChannel(CANAL_PESTANAS);
    const fin = (v: boolean) => {
      canal.close();
      resolve(v);
    };
    canal.onmessage = (e) => {
      if (e.data === 'aqui-estoy') fin(true);
    };
    canal.postMessage('hay-alguien');
    window.setTimeout(() => fin(false), 600);
  });
}

const VALID_ROUTES: FiscalRoute[] = [
  'dashboard',
  'empresas',
  'efirma',
  'usuarios',
  'sincronizacion',
  'emitidos',
  'recibidos',
  'iva',
  'isr',
  'visor',
  'documentos',
  'indicadores',
  'contable',
  'vinculaciones',
  'consumo',
  'asistente',
  'control_pagos',
  'resumen_proyectos',
];

export interface RouteFilterPreset {
  estatus?: 'todos' | 'vigente' | 'cancelado' | 'en_cancelacion';
  tipo?: 'ALL' | 'I' | 'E' | 'P' | 'N' | 'T';
  periodo?: string;
  search?: string;
  soloConAlertas?: boolean;
  uuids?: string[];
  tituloFiltro?: string;
}

export interface SimulatedUserProfile {
  nombre: string;
  correo: string;
  rol: RolEmpresa;
  area: string;
}

const DEFAULT_USER_PROFILE: SimulatedUserProfile = {
  nombre: 'Usuario',
  correo: '',
  rol: 'propietario',
  area: 'Contabilidad y Fiscal',
};

export const ROLE_PROFILES: Record<RolEmpresa, SimulatedUserProfile> = {
  propietario: { ...DEFAULT_USER_PROFILE, rol: 'propietario' },
  contador: { ...DEFAULT_USER_PROFILE, rol: 'contador' },
  consulta: { ...DEFAULT_USER_PROFILE, rol: 'consulta' },
  pagos: { ...DEFAULT_USER_PROFILE, rol: 'pagos' },
};

const EMPTY_EMPRESA: Empresa = {
  id: '',
  rfc: 'Sin RFC',
  razon_social: 'Sin empresa registrada',
  regimen: '—',
  regimen_descripcion: 'Sin régimen asignado',
  tipo_persona: 'moral',
  favorita: false,
  ultimo_acceso: '',
  codigo_postal: '',
};

const ROUTE_ALIASES: Record<string, FiscalRoute> = {
  emitidos: 'emitidos',
  'cfdis-emitidos': 'emitidos',
  cfdis_emitidos: 'emitidos',
  recibidos: 'recibidos',
  'cfdis-recibidos': 'recibidos',
  cfdis_recibidos: 'recibidos',
  sincronizacion: 'sincronizacion',
  descargas: 'sincronizacion',
  indicadores: 'indicadores',
  documentos: 'documentos',
  'datos-fiscales': 'documentos',
  datos_fiscales: 'documentos',
  efirma: 'efirma',
  'e.firma': 'efirma',
  iva: 'iva',
  'impuestos-iva': 'iva',
  isr: 'isr',
  'impuestos-isr': 'isr',
  visor: 'visor',
  'visor-sat': 'visor',
  conciliacion: 'visor',
  vinculaciones: 'vinculaciones',
  contable: 'contable',
  add: 'contable',
  consumo: 'consumo',
  'usos-y-consumos': 'consumo',
  empresas: 'empresas',
  usuarios: 'usuarios',
  asistente: 'asistente',
  dashboard: 'dashboard',
};

export function normalizeFiscalRoute(
  rawRoute: string | undefined | null,
  fallback: FiscalRoute = 'dashboard',
): FiscalRoute {
  if (!rawRoute) return fallback;
  const cleaned = String(rawRoute)
    .trim()
    .toLowerCase()
    .replace(/^#\/?/, '')
    .replace(/^\/+/, '')
    .replace(/^fiscal\//, '')
    .split('?')[0]
    .split('#')[0];

  if (VALID_ROUTES.includes(cleaned as FiscalRoute)) {
    return cleaned as FiscalRoute;
  }
  if (ROUTE_ALIASES[cleaned]) {
    return ROUTE_ALIASES[cleaned];
  }
  return fallback;
}

function parseHashRoute(): FiscalRoute {
  return normalizeFiscalRoute(window.location.hash, 'dashboard');
}

export function canAccessRoute(rol: RolEmpresa, route: FiscalRoute): boolean {
  if (rol === 'propietario') return true;
  if (rol === 'contador') {
    // Contabilidad administra la e.firma (la contraseña se pide en cada uso)
    return true;
  }
  if (rol === 'consulta') {
    return route !== 'efirma' && route !== 'usuarios' && route !== 'resumen_proyectos';
  }
  if (rol === 'pagos') {
    // Pagos: emitidos y recibidos, sin impuestos ni administración sensible
    return ['empresas', 'emitidos', 'recibidos', 'sincronizacion', 'asistente', 'control_pagos'].includes(route);
  }
  return false;
}

interface FiscalContextValue {
  db: FiscalDatabaseState;
  activeEmpresa: Empresa;
  activeRoute: FiscalRoute;
  routePreset: RouteFilterPreset | null;
  clearRoutePreset: () => void;
  navigate: (route: FiscalRoute, preset?: RouteFilterPreset) => void;
  currentUser: SimulatedUserProfile;
  setRolSimulado: (rol: RolEmpresa) => void;
  ocultarMontos: boolean;
  toggleOcultarMontos: () => void;
  selectedCfdiUuid: string | null;
  openCfdiDetail: (uuid: string) => void;
  closeCfdiDetail: () => void;
  pdfCfdiUuid: string | null;
  openCfdiPdf: (uuid: string) => void;
  closeCfdiPdf: () => void;
  notifPrefs: PreferenciasNotificacion;
  updateNotifPrefs: (patch: Partial<PreferenciasNotificacion>) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;

  // Acciones de dominio (alineadas al esquema fiscal)
  selectEmpresa: (empresaId: string) => void;
  toggleFavorita: (empresaId: string) => void;
  addEmpresa: (payload: Omit<Empresa, 'id' | 'favorita' | 'ultimo_acceso'>) => Empresa;
  updateEmpresa: (
    empresaId: string,
    payload: Omit<Empresa, 'id' | 'favorita' | 'ultimo_acceso'>,
  ) => void;
  setCoeficienteUtilidad: (empresaId: string, coeficiente: number | null) => void;
  clearEmpresaCfdis: (empresaId?: string) => void;
  updateEfirma: (payload: {
    numero_serie: string;
    vigencia_desde: string;
    vigencia_hasta: string;
  }) => void;
  inviteUsuario: (payload: { nombre: string; correo: string; rol: RolEmpresa }) => void;
  /** Alta real con contraseña temporal (devuelve la contraseña solo si la cuenta es nueva) */
  guardarCuentaUsuario: (payload: { nombre: string; correo: string; rol: RolEmpresa }) => Promise<{ ok: boolean; error?: string; passwordTemporal?: string }>;
  restablecerPasswordDe: (correo: string) => Promise<{ ok: boolean; error?: string; passwordTemporal?: string }>;
  darDeBajaUsuario: (correo: string) => Promise<{ ok: boolean; error?: string }>;
  changeUsuarioRol: (usuarioRowId: string, nuevoRol: RolEmpresa) => void;
  acceptInvitation: (usuarioRowId: string) => void;
  removeUsuario: (usuarioRowId: string) => void;
  triggerSyncNow: () => void;
  retrySyncRow: (descargaId: string) => void;
  triggerHistoricalSync: (years: number[]) => void;
  importManualCfdis: (
    items: Array<{
      cfdi: Cfdi;
      conceptos: CfdiConcepto[];
      relaciones: CfdiRelacion[];
      pagos?: CfdiPago[];
      xml?: string;
      fileName?: string;
    }>,
    options?: { empresaId?: string; sourceLabel?: string },
  ) => void;
  setImpuestoAjuste: (payload: {
    uuid: string;
    impuesto: 'iva' | 'isr';
    periodo: string;
    incluido: boolean;
    motivo: string;
  }) => void;
  updateDocumentoFiscal: (payload: {
    tipo: TipoDocumentoFiscal;
    sentido: SentidoDocumento;
    folio_documento: string;
    archivo_nombre: string;
    blob_url?: string;
    notas?: string;
  }) => void;
  addCustomIndicator: (ind: Omit<IndicadorDefinicion, 'id' | 'empresa_id' | 'es_predefinido'>) => void;
  deleteCustomIndicator: (id: string) => void;
  addIndicatorGroup: (nombre: string) => void;
  toggleAspelConnection: () => void;
  syncAspelNow: () => void;
  assignPolizaAspel: (uuid: string, poliza: string, cuenta: string) => void;
  downloadMissingFromSat: (uuids: string[]) => void;
  verificarEstatusSat: () => Promise<void>;
  /** Control de pagos por factura (plan, pagos, comprobantes). Devuelve error si el servidor lo rechaza. */
  controlPago: (payload: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  actualizarLista69b: (archivo?: File | null) => Promise<void>;
  verificacionSatEnCurso: boolean;
  incrementAiQueries: () => void;
  assistantMessages: AssistantMessage[];
  assistantThinking: boolean;
  attachedDocs: AnalyzedDocument[];
  floatingAssistantOpen: boolean;
  setFloatingAssistantOpen: (open: boolean) => void;
  previousRoute: FiscalRoute;
  explainCurrentPageWithAssistant: (targetRoute?: FiscalRoute) => Promise<void>;
  sendAssistantMessage: (text: string, attachedFiles?: File | File[] | null) => Promise<void>;
  removeAttachedDoc: (docId: string) => void;
  clearAttachedDocs: () => void;
  clearAssistantMessages: () => void;
  runAssistantPendingAction: (messageId: string, action: AssistantPendingAction) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  resetDemoData: () => void;
  backendOnline: boolean;
  backendHealth: BackendHealthStatus | null;
  authUser: AuthUserProfile | null;
  authLoading: boolean;
  dataLoading: boolean;
  reloadRemoteState: () => Promise<void>;
  authNotice: string | null;
  /** Segundos que faltan para el cierre por inactividad (null = sin aviso) */
  avisoInactividad: number | null;
  seguirConectado: () => void;
  clearAuthNotice: () => void;
  login: (payload: {
    email: string;
    password: string;
    rememberMe?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  logout: (notice?: string) => Promise<void>;
  changePassword: (payload: {
    currentPassword: string;
    newPassword: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  uploadEfirmaToServerVault: (payload: {
    cerFile: File;
    keyFile: File;
    password: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  fetchSatSoapEnvelopePreview: () => Promise<SatSoapPreviewResponse | null>;
}

const FiscalContext = createContext<FiscalContextValue | null>(null);

const DEFAULT_NOTIF_PREFS: PreferenciasNotificacion = {
  cancelacion_proceso: true,
  cfdi_cancelado: true,
  descarga_error: true,
  indicador_incidencia: true,
  opinion_negativa: true,
  efirma_vencimiento: true,
};

export const FiscalProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [db, setDb] = useState<FiscalDatabaseState>(() => fiscalRepository.load());
  const [activeEmpresaId, setActiveEmpresaId] = useState<string>('');
  const [activeRoute, setActiveRoute] = useState<FiscalRoute>(() => parseHashRoute());
  const [previousRoute, setPreviousRoute] = useState<FiscalRoute>('dashboard');
  const [floatingAssistantOpen, setFloatingAssistantOpen] = useState<boolean>(false);
  const [routePreset, setRoutePreset] = useState<RouteFilterPreset | null>(null);
  const [rolSimulado, setRolSimuladoState] = useState<RolEmpresa>('propietario');
  const [ocultarMontos, setOcultarMontos] = useState<boolean>(() => {
    return localStorage.getItem(PREFS_HIDE_KEY) === 'true';
  });
  const [notifPrefs, setNotifPrefs] = useState<PreferenciasNotificacion>(() => {
    try {
      const raw = localStorage.getItem(PREFS_NOTIF_KEY);
      if (!raw) return DEFAULT_NOTIF_PREFS;
      const parsed = safeJsonParse<Partial<PreferenciasNotificacion>>(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...DEFAULT_NOTIF_PREFS, ...parsed };
      }
      return DEFAULT_NOTIF_PREFS;
    } catch {
      return DEFAULT_NOTIF_PREFS;
    }
  });
  const [selectedCfdiUuid, setSelectedCfdiUuid] = useState<string | null>(null);
  const [pdfCfdiUuid, setPdfCfdiUuid] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [assistantMessages, setAssistantMessages] = useState<AssistantMessage[]>([]);
  const [assistantMemory, setAssistantMemory] = useState<AssistantSessionMemory>({});
  const [attachedDocs, setAttachedDocs] = useState<AnalyzedDocument[]>([]);
  const [assistantThinking, setAssistantThinking] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [backendHealth, setBackendHealth] = useState<BackendHealthStatus | null>(null);
  const [authUser, setAuthUser] = useState<AuthUserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const actorRef = useRef<BackendActorHeaders | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  // Verificar sesión activa al iniciar el portal (y purgar cualquier rastro local heredado)
  const primeraVerificacionRef = useRef(true);
  useEffect(() => {
    let active = true;
    purgeLegacyClientStorage(false);
    void fiscalRepository.getSession().then(async (res) => {
      if (!active) return;
      const esPrimera = primeraVerificacionRef.current;
      primeraVerificacionRef.current = false;
      // Navegador cerrado o computadora reiniciada: la sesión no se reutiliza
      if (
        esPrimera &&
        res.authenticated &&
        Date.now() - ULTIMO_LATIDO_AL_CARGAR > LATIDO_RECIENTE_MS &&
        !(await hayOtraPestanaAbierta())
      ) {
        await fiscalRepository.logout();
        if (!active) return;
        res = { ...res, authenticated: false, user: null };
        setAuthNotice('Por seguridad, la sesión se cierra al cerrar el navegador o reiniciar la computadora. Vuelve a iniciar sesión.');
      }
      if (!active) return;
      setBackendOnline(res.online);
      if (res.authenticated && res.user) {
        setAuthUser(res.user);
        setRolSimuladoState(res.user.rol);
        setDataLoading(true);
      } else {
        setAuthUser(null);
        setDb(createEmptyFiscalState());
        setDataLoading(false);
      }
      setAuthLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const reloadRemoteState = useCallback(async () => {
    if (!authUser) return;
    setDataLoading(true);
    const savedEmpresa = localStorage.getItem(PREFS_EMPRESA_KEY) || '';
    const actor: BackendActorHeaders = {
      rol: authUser.rol,
      usuario: authUser.nombre,
      empresaId: activeEmpresaId || savedEmpresa,
    };
    const res = await fiscalRepository.fetchRemoteState(actor);
    if (res.unauthorized) {
      setDb(createEmptyFiscalState());
      setAuthUser(null);
      setAssistantMessages([]);
      setAssistantMemory({});
      setAttachedDocs([]);
      setSelectedCfdiUuid(null);
      setPdfCfdiUuid(null);
      setDataLoading(false);
      setAuthNotice('Tu sesión expiró. Inicia sesión nuevamente para continuar.');
      return;
    }
    if (res.online && res.state) {
      setDb(res.state);
      setBackendOnline(true);
      if (res.health) setBackendHealth(res.health);
      const preferred =
        res.state.empresas.find((e) => e.id === (activeEmpresaId || savedEmpresa))?.id ||
        res.state.empresas[0]?.id ||
        '';
      setActiveEmpresaId(preferred);
    }
    setDataLoading(false);
  }, [activeEmpresaId, authUser]);

  // Hidratar estado desde el servidor únicamente cuando existe sesión autenticada
  useEffect(() => {
    if (!authUser) {
      setDb(createEmptyFiscalState());
      setBackendHealth(null);
      setDataLoading(false);
      return;
    }
    let active = true;
    setDataLoading(true);
    const savedEmpresa = localStorage.getItem(PREFS_EMPRESA_KEY) || '';
    const actor: BackendActorHeaders = {
      rol: authUser.rol,
      usuario: authUser.nombre,
      empresaId: savedEmpresa,
    };
    void fiscalRepository.fetchRemoteState(actor).then((res) => {
      if (!active) return;
      if (res.unauthorized) {
        setDb(createEmptyFiscalState());
        setAuthUser(null);
        setAssistantMessages([]);
        setAssistantMemory({});
        setAttachedDocs([]);
        setSelectedCfdiUuid(null);
        setPdfCfdiUuid(null);
        setDataLoading(false);
        setAuthNotice('Tu sesión expiró. Inicia sesión nuevamente para continuar.');
        return;
      }
      if (res.online && res.state) {
        setDb(res.state);
        setBackendOnline(true);
        if (res.health) setBackendHealth(res.health);
        const preferred =
          res.state.empresas.find((e) => e.id === savedEmpresa)?.id ||
          res.state.empresas[0]?.id ||
          '';
        setActiveEmpresaId(preferred);
      }
      setDataLoading(false);
    });
    return () => {
      active = false;
    };
  }, [authUser]);

  const login = useCallback(
    async (payload: { email: string; password: string; rememberMe?: boolean }) => {
      setAuthNotice(null);
      const res = await fiscalRepository.login(payload);
      if (!res.ok || !res.user) {
        return { ok: false, error: res.error || 'No fue posible iniciar sesión.' };
      }
      // Cada inicio de sesión vuelve a mostrar la guía de Primeros pasos (si falta algo)
      try {
        for (const k of Object.keys(sessionStorage)) if (k.startsWith('tc_primeros_pasos_')) sessionStorage.removeItem(k);
      } catch {
        // ignorar
      }
      setDataLoading(true);
      setAuthUser(res.user);
      setRolSimuladoState(res.user.rol);
      setBackendOnline(true);
      showToast(`Bienvenida, ${res.user.nombre}`);
      return { ok: true };
    },
    [showToast],
  );

  const logout = useCallback(async (notice?: string) => {
    await fiscalRepository.logout();
    purgeLegacyClientStorage(true);
    try {
      localStorage.removeItem(PREFS_EMPRESA_KEY);
      // Conversaciones del asistente y avisos de "Primeros pasos" de esta sesión
      for (const k of Object.keys(sessionStorage))
        if (k.startsWith('tc_asistente_') || k.startsWith('tc_primeros_pasos_')) sessionStorage.removeItem(k);
    } catch {
      // ignore
    }
    setAuthUser(null);
    setDb(createEmptyFiscalState());
    setBackendHealth(null);
    setActiveEmpresaId('');
    setDataLoading(false);
    setFloatingAssistantOpen(false);
    setSelectedCfdiUuid(null);
    setPdfCfdiUuid(null);
    setAssistantMessages([]);
    setAssistantMemory({});
    setAttachedDocs([]);
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname);
    }
    if (notice) {
      setAuthNotice(notice);
    }
  }, []);

  const changePassword = useCallback(
    async (payload: { currentPassword: string; newPassword: string }) => {
      const res = await fiscalRepository.changePassword(payload);
      if (res.ok) {
        setAuthUser((prev) => (prev ? { ...prev, debeCambiarPassword: false } : prev));
        showToast('Contraseña actualizada correctamente');
      }
      return res;
    },
    [showToast],
  );

  // Latido de la pestaña y respuesta a otras pestañas que preguntan si hay alguien
  useEffect(() => {
    if (!authUser) return;
    const latir = () => {
      try {
        localStorage.setItem(CLAVE_LATIDO, String(Date.now()));
      } catch {
        // ignorar
      }
    };
    latir();
    const t = window.setInterval(latir, 5000);
    window.addEventListener('pagehide', latir);
    const canal = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CANAL_PESTANAS) : null;
    if (canal)
      canal.onmessage = (e) => {
        if (e.data === 'hay-alguien') canal.postMessage('aqui-estoy');
      };
    return () => {
      window.clearInterval(t);
      window.removeEventListener('pagehide', latir);
      canal?.close();
    };
  }, [authUser]);

  // Cierre automático por inactividad: 10 minutos sin mover el mouse, teclear o tocar la pantalla.
  // - Se cuenta por reloj (no con un temporizador), así funciona aunque la computadora se suspenda.
  // - Se comparte entre pestañas: actividad en una pestaña mantiene viva la sesión en todas.
  // - Al minuto 9 aparece un aviso para seguir conectado.
  // - El servidor también la cierra si pasan 10 minutos sin peticiones (ver authService).
  const [avisoInactividad, setAvisoInactividad] = useState<number | null>(null);
  const seguirConectadoRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!authUser) return;
    const LIMITE_MS = 10 * 60 * 1000;
    const AVISO_MS = 9 * 60 * 1000;
    const PING_MS = 2 * 60 * 1000;
    const CLAVE = 'tc_ultima_actividad';
    let ultimaLocal = Date.now();
    let ultimoPing = Date.now();
    let cerrando = false;

    const leerUltima = () => {
      let compartida = 0;
      try {
        compartida = Number(localStorage.getItem(CLAVE)) || 0;
      } catch {
        compartida = 0;
      }
      return Math.max(ultimaLocal, compartida);
    };
    const avisarServidor = () => {
      ultimoPing = Date.now();
      void fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' }).catch(() => undefined);
    };
    const registrar = () => {
      ultimaLocal = Date.now();
      try {
        localStorage.setItem(CLAVE, String(ultimaLocal));
      } catch {
        // ignorar
      }
      setAvisoInactividad(null);
      if (Date.now() - ultimoPing > PING_MS) avisarServidor();
    };
    seguirConectadoRef.current = () => {
      registrar();
      avisarServidor();
    };
    registrar();

    const revisar = () => {
      if (cerrando) return;
      const inactivo = Date.now() - leerUltima();
      if (inactivo >= LIMITE_MS) {
        cerrando = true;
        setAvisoInactividad(null);
        void logout('Tu sesión se cerró por 10 minutos de inactividad. Vuelve a iniciar sesión para continuar.');
      } else if (inactivo >= AVISO_MS) {
        setAvisoInactividad(Math.max(0, Math.ceil((LIMITE_MS - inactivo) / 1000)));
      } else {
        setAvisoInactividad(null);
      }
    };
    const intervalo = window.setInterval(revisar, 1000);
    const alVolver = () => {
      if (document.visibilityState === 'visible') revisar();
    };

    // Mover el mouse dentro del aviso no cuenta: hay que dar clic en "Seguir conectado"
    let ultimoEvento = 0;
    const onActividad = () => {
      const t = Date.now();
      if (t - ultimoEvento < 2000) return;
      ultimoEvento = t;
      if (Date.now() - leerUltima() >= AVISO_MS) return;
      registrar();
    };
    const events: Array<keyof WindowEventMap> = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart', 'wheel'];
    events.forEach((ev) => window.addEventListener(ev, onActividad, { passive: true }));
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener('focus', alVolver);
    return () => {
      window.clearInterval(intervalo);
      events.forEach((ev) => window.removeEventListener(ev, onActividad));
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('focus', alVolver);
      setAvisoInactividad(null);
    };
  }, [authUser, logout]);
  const seguirConectado = useCallback(() => seguirConectadoRef.current(), []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 3600);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  const activeEmpresa = useMemo(() => {
    return db.empresas.find((e) => e.id === activeEmpresaId) || db.empresas[0] || EMPTY_EMPRESA;
  }, [db.empresas, activeEmpresaId]);

  const currentUser: SimulatedUserProfile = useMemo(() => {
    if (authUser) {
      return {
        nombre: authUser.nombre,
        correo: authUser.correo,
        rol: authUser.rol,
        area: authUser.area,
      };
    }
    return ROLE_PROFILES[rolSimulado];
  }, [authUser, rolSimulado]);

  actorRef.current = authUser
    ? {
        rol: currentUser.rol,
        usuario: currentUser.nombre,
        empresaId: activeEmpresa.id,
      }
    : null;

  const updateDb = useCallback((updater: (prev: FiscalDatabaseState) => FiscalDatabaseState) => {
    const actor = actorRef.current;
    if (!actor) return;
    setDb((prev) => {
      const next = updater(prev);
      fiscalRepository.save(next, actor);
      return next;
    });
  }, []);

  // Sincronizar hash del navegador (#fiscal/...) únicamente con sesión iniciada
  useEffect(() => {
    if (!authUser) return;
    if (!window.location.hash || !window.location.hash.startsWith('#fiscal/')) {
      window.location.hash = `#fiscal/${activeRoute}`;
    }
    const onHashChange = () => {
      const nextRoute = parseHashRoute();
      setActiveRoute((prev) => {
        if (prev !== nextRoute && prev !== 'asistente') {
          setPreviousRoute(prev);
        }
        return nextRoute;
      });
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [authUser]);

  const navigate = useCallback((route: FiscalRoute, preset?: RouteFilterPreset) => {
    const safeRoute = normalizeFiscalRoute(route, 'dashboard');
    setRoutePreset(preset || null);
    setActiveRoute((prev) => {
      if (prev !== safeRoute && prev !== 'asistente') {
        setPreviousRoute(prev);
      }
      return safeRoute;
    });
    const targetHash = `#fiscal/${safeRoute}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const setRolSimulado = useCallback(
    (rol: RolEmpresa) => {
      setRolSimuladoState(rol);
      if (!canAccessRoute(rol, activeRoute)) {
        const fallback: FiscalRoute = rol === 'pagos' ? 'emitidos' : 'dashboard';
        navigate(fallback);
      }
      showToast(`Vista cambiada al perfil ${ROLE_PROFILES[rol].nombre} (${rol})`);
    },
    [activeRoute, navigate, showToast],
  );

  const toggleOcultarMontos = useCallback(() => {
    setOcultarMontos((prev) => {
      const next = !prev;
      localStorage.setItem(PREFS_HIDE_KEY, String(next));
      return next;
    });
  }, []);

  const updateNotifPrefs = useCallback((patch: Partial<PreferenciasNotificacion>) => {
    setNotifPrefs((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(PREFS_NOTIF_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const addBitacora = (
    prev: FiscalDatabaseState,
    accion: string,
    modulo: string,
    detalle: string,
    empresaId = activeEmpresa.id,
  ): FiscalDatabaseState['bitacora'] => [
    {
      id: `bit-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      empresa_id: empresaId,
      usuario: currentUser.nombre,
      rol: currentUser.rol,
      accion,
      modulo,
      detalle,
      fecha: new Date().toISOString(),
    },
    ...prev.bitacora,
  ];

  const selectEmpresa = useCallback(
    (empresaId: string) => {
      if (empresaId !== activeEmpresaId) {
        setSelectedCfdiUuid(null);
        setPdfCfdiUuid(null);
        setAssistantMessages([]);
        setAssistantMemory({});
        setAttachedDocs([]);
      }
      setActiveEmpresaId(empresaId);
      localStorage.setItem(PREFS_EMPRESA_KEY, empresaId);
      updateDb((prev) => ({
        ...prev,
        empresas: prev.empresas.map((e) =>
          e.id === empresaId ? { ...e, ultimo_acceso: new Date().toISOString() } : e,
        ),
      }));
      const emp = db.empresas.find((e) => e.id === empresaId);
      if (emp) showToast(`Empresa activa: ${emp.razon_social}`);
    },
    [activeEmpresaId, db.empresas, showToast, updateDb],
  );

  const toggleFavorita = useCallback(
    (empresaId: string) => {
      updateDb((prev) => ({
        ...prev,
        empresas: prev.empresas.map((e) =>
          e.id === empresaId ? { ...e, favorita: !e.favorita } : e,
        ),
      }));
    },
    [updateDb],
  );

  const addEmpresa = useCallback(
    (payload: Omit<Empresa, 'id' | 'favorita' | 'ultimo_acceso'>): Empresa => {
      const id = `emp-${Date.now()}`;
      const nueva: Empresa = {
        ...payload,
        id,
        rfc: sanitizeRfcInput(payload.rfc),
        razon_social: sanitizeTextInput(payload.razon_social, 180).toUpperCase(),
        regimen: sanitizeTextInput(payload.regimen, 10),
        regimen_descripcion: sanitizeTextInput(payload.regimen_descripcion, 140),
        favorita: false,
        ultimo_acceso: new Date().toISOString(),
      };
      updateDb((prev) => ({
        ...prev,
        empresas: [nueva, ...prev.empresas],
        usuarios: [
          ...prev.usuarios,
          {
            id: `usr-${Date.now()}`,
            usuario_id: 'u-owner',
            empresa_id: id,
            nombre: currentUser.nombre,
            correo: currentUser.correo,
            rol: 'propietario',
            invitado_por: 'Sistema',
            invitado_en: new Date().toISOString(),
            aceptado_en: new Date().toISOString(),
          },
        ],
        aspel_configs: [
          ...prev.aspel_configs,
          {
            empresa_id: id,
            conectado: false,
            servidor: 'Sin configurar',
            base_datos: '—',
            version_sae: 'Aspel SAE 9.0',
            ultima_sincronizacion: '—',
            error_conexion: 'Vinculación con Aspel SAE pendiente de configurar.',
          },
        ],
        consumos: [
          ...prev.consumos,
          {
            empresa_id: id,
            cfdi_historicos: 0,
            cfdi_ejercicio_limite: 0,
            consultas_ia_mes: 0,
            consultas_ia_limite: 0,
            almacenamiento_mb: 0,
            almacenamiento_limite_mb: 0,
            desglose_anual: [],
          },
        ],
        bitacora: addBitacora(
          prev,
          'Alta de empresa',
          'Empresas',
          `Se registró ${nueva.razon_social} (${nueva.rfc}), régimen ${nueva.regimen}.`,
          id,
        ),
      }));
      setActiveEmpresaId(id);
      localStorage.setItem(PREFS_EMPRESA_KEY, id);
      showToast(`Empresa ${nueva.razon_social} registrada correctamente`);
      return nueva;
    },
    [currentUser, showToast, updateDb],
  );

  const setCoeficienteUtilidad = useCallback(
    (empresaId: string, coeficiente: number | null) => {
      const valido =
        coeficiente !== null && Number.isFinite(coeficiente) && coeficiente > 0 && coeficiente < 1
          ? Number(coeficiente.toFixed(4))
          : null;
      updateDb((prev) => ({
        ...prev,
        empresas: prev.empresas.map((e) =>
          e.id === empresaId ? { ...e, coeficiente_utilidad: valido ?? undefined } : e,
        ),
        bitacora: addBitacora(
          prev,
          'Coeficiente de utilidad',
          'Impuestos ISR',
          valido !== null
            ? `Se capturó coeficiente de utilidad ${valido}.`
            : 'Se eliminó el coeficiente de utilidad.',
          empresaId,
        ),
      }));
    },
    [updateDb],
  );

  const updateEmpresa = useCallback(
    (empresaId: string, payload: Omit<Empresa, 'id' | 'favorita' | 'ultimo_acceso'>) => {
      const cleanRfc = payload.rfc.trim() ? sanitizeRfcInput(payload.rfc) : '';
      const cleanRazon = sanitizeTextInput(payload.razon_social, 180);
      const cleanRegimen = sanitizeTextInput(payload.regimen, 10);
      const cleanRegDesc = sanitizeTextInput(payload.regimen_descripcion, 140);
      const cleanCp = sanitizeTextInput(payload.codigo_postal, 10);

      updateDb((prev) => ({
        ...prev,
        empresas: prev.empresas.map((e) =>
          e.id === empresaId
            ? {
                ...e,
                rfc: cleanRfc,
                razon_social: cleanRazon,
                regimen: cleanRegimen,
                regimen_descripcion: cleanRegDesc,
                tipo_persona: payload.tipo_persona,
                codigo_postal: cleanCp,
              }
            : e,
        ),
        bitacora: addBitacora(
          prev,
          'Actualización de empresa',
          'Empresas',
          `Se actualizaron los datos fiscales de ${cleanRazon}${cleanRfc ? ` (${cleanRfc})` : ''}.`,
          empresaId,
        ),
      }));
      showToast(`Datos de ${cleanRazon} actualizados correctamente`);
    },
    [showToast, updateDb],
  );

  const clearEmpresaCfdis = useCallback(
    (empresaId?: string) => {
      const targetId = empresaId || activeEmpresa.id;
      const emp = db.empresas.find((e) => e.id === targetId);
      const actor = { rol: currentUser.rol, usuario: currentUser.nombre, empresaId: targetId };
      void fiscalRepository.clearEmpresaCfdisOnBackend(targetId, actor).then((res) => {
        if (res.ok && res.state) {
          setDb(res.state);
          showToast(`Se eliminaron ${res.removed ?? 0} comprobantes de ${emp?.rfc || ''}`);
          return;
        }
        showToast(res.error || 'No fue posible eliminar los comprobantes en el servidor');
      });
    },
    [activeEmpresa.id, currentUser.nombre, currentUser.rol, db.empresas, showToast],
  );

  const updateEfirma = useCallback(
    (payload: { numero_serie: string; vigencia_desde: string; vigencia_hasta: string }) => {
      const rem = daysUntil(payload.vigencia_hasta);
      const estado = rem < 0 ? 'vencida' : rem <= 30 ? 'por_vencer' : 'activa';
      updateDb((prev) => {
        const exists = prev.efirmas.some((e) => e.empresa_id === activeEmpresa.id);
        const updatedRecord = {
          empresa_id: activeEmpresa.id,
          numero_serie: payload.numero_serie,
          rfc_certificado: activeEmpresa.rfc,
          vigencia_desde: payload.vigencia_desde,
          vigencia_hasta: payload.vigencia_hasta,
          estado: estado as 'activa' | 'por_vencer' | 'vencida',
          actualizada_en: new Date().toISOString(),
          actualizada_por: currentUser.nombre,
        };
        return {
          ...prev,
          efirmas: exists
            ? prev.efirmas.map((e) => (e.empresa_id === activeEmpresa.id ? updatedRecord : e))
            : [...prev.efirmas, updatedRecord],
          bitacora: addBitacora(
            prev,
            'Actualización de e.firma',
            'e.firma',
            `Certificado FIEL serie ${payload.numero_serie} validado (vigencia hasta ${payload.vigencia_hasta}). Sin almacenamiento local de .key ni contraseña.`,
          ),
        };
      });
      showToast('e.firma validada y actualizada de forma segura');
    },
    [activeEmpresa, currentUser, showToast, updateDb],
  );

  const inviteUsuario = useCallback(
    (payload: { nombre: string; correo: string; rol: RolEmpresa }) => {
      const cleanNombre = sanitizeTextInput(payload.nombre, 120);
      const cleanCorreo = sanitizeEmailInput(payload.correo);
      updateDb((prev) => ({
        ...prev,
        usuarios: [
          {
            id: `usr-${Date.now()}`,
            usuario_id: `u-${Date.now()}`,
            empresa_id: activeEmpresa.id,
            nombre: cleanNombre,
            correo: cleanCorreo,
            rol: payload.rol,
            invitado_por: currentUser.nombre,
            invitado_en: new Date().toISOString(),
            aceptado_en: null,
          },
          ...prev.usuarios,
        ],
        bitacora: addBitacora(
          prev,
          'Invitación de usuario',
          'Usuarios',
          `Se invitó a ${cleanCorreo} con rol "${payload.rol}" en ${activeEmpresa.rfc}.`,
        ),
      }));
      showToast(`Invitación enviada a ${cleanCorreo}`);
    },
    [activeEmpresa, currentUser, showToast, updateDb],
  );

  const postUsuarios = useCallback(
    async (ruta: string, payload: Record<string, unknown>) => {
      try {
        const res = await fetch(`/api/usuarios/${ruta}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'x-fiscal-empresa': activeEmpresa.id },
          body: JSON.stringify({ empresaId: activeEmpresa.id, ...payload }),
        });
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok || !data?.ok) return { ok: false, error: (data?.error as string) || `Error ${res.status}` };
        if (data.state) setDb(data.state as FiscalDatabaseState);
        return { ok: true, passwordTemporal: data.passwordTemporal as string | undefined };
      } catch {
        return { ok: false, error: 'No fue posible conectar con el servidor.' };
      }
    },
    [activeEmpresa.id],
  );

  const controlPago = useCallback(
    async (payload: Record<string, unknown>) => {
      try {
        const { body, headers } = await cuerpoJson({ empresaId: activeEmpresa.id, ...payload });
        const res = await fetch('/api/control-pagos', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'x-fiscal-empresa': activeEmpresa.id, ...headers },
          body,
        });
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok || !data?.ok) {
          return {
            ok: false,
            error:
              (data?.error as string) ||
              (res.status === 413 ? 'Los archivos pesan demasiado: súbelos en varios envíos.' : `Error ${res.status}`),
          };
        }
        if (data.state) setDb(data.state as FiscalDatabaseState);
        return { ok: true };
      } catch {
        return { ok: false, error: 'No fue posible conectar con el servidor.' };
      }
    },
    [activeEmpresa.id],
  );

  const guardarCuentaUsuario = useCallback(
    (payload: { nombre: string; correo: string; rol: RolEmpresa }) => postUsuarios('cuenta', payload),
    [postUsuarios],
  );
  const restablecerPasswordDe = useCallback((correo: string) => postUsuarios('restablecer', { correo }), [postUsuarios]);
  const darDeBajaUsuario = useCallback((correo: string) => postUsuarios('baja', { correo }), [postUsuarios]);

  const changeUsuarioRol = useCallback(
    (usuarioRowId: string, nuevoRol: RolEmpresa) => {
      updateDb((prev) => {
        const target = prev.usuarios.find((u) => u.id === usuarioRowId);
        return {
          ...prev,
          usuarios: prev.usuarios.map((u) =>
            u.id === usuarioRowId ? { ...u, rol: nuevoRol } : u,
          ),
          bitacora: addBitacora(
            prev,
            'Cambio de rol',
            'Usuarios',
            `Rol de ${target?.correo || usuarioRowId} cambiado de ${target?.rol || '—'} a ${nuevoRol}.`,
          ),
        };
      });
      showToast(`Rol actualizado a ${nuevoRol}`);
    },
    [showToast, updateDb],
  );

  const acceptInvitation = useCallback(
    (usuarioRowId: string) => {
      updateDb((prev) => {
        const target = prev.usuarios.find((u) => u.id === usuarioRowId);
        return {
          ...prev,
          usuarios: prev.usuarios.map((u) =>
            u.id === usuarioRowId ? { ...u, aceptado_en: new Date().toISOString() } : u,
          ),
          bitacora: addBitacora(
            prev,
            'Invitación aceptada',
            'Usuarios',
            `${target?.correo || usuarioRowId} aceptó el acceso a ${activeEmpresa.rfc}.`,
          ),
        };
      });
      showToast('Invitación aceptada: usuario activo');
    },
    [activeEmpresa, showToast, updateDb],
  );

  const removeUsuario = useCallback(
    (usuarioRowId: string) => {
      updateDb((prev) => {
        const target = prev.usuarios.find((u) => u.id === usuarioRowId);
        return {
          ...prev,
          usuarios: prev.usuarios.filter((u) => u.id !== usuarioRowId),
          bitacora: addBitacora(
            prev,
            'Revocación de acceso',
            'Usuarios',
            `Se retiró el acceso de ${target?.correo || usuarioRowId} en ${activeEmpresa.rfc}.`,
          ),
        };
      });
      showToast('Acceso de usuario revocado');
    },
    [activeEmpresa, showToast, updateDb],
  );

  const triggerSyncNow = useCallback(() => {
    if (!activeEmpresa.id) {
      showToast('Registra primero una empresa (RFC) antes de sincronizar con el SAT');
      return;
    }
    const actor = {
      rol: currentUser.rol,
      usuario: currentUser.nombre,
      empresaId: activeEmpresa.id,
    };
    showToast('Consultando sincronización SAT...');
    void fiscalRepository.triggerBackendSatSync(activeEmpresa.id, actor).then((res) => {
      if (res.ok && res.state) {
        setDb(res.state);
        showToast('Consulta de sincronización registrada correctamente');
        return;
      }
      showToast(
        ('error' in res && res.error) || 'No fue posible conectar con el servicio SAT en este momento.',
      );
    });
  }, [activeEmpresa.id, currentUser.nombre, currentUser.rol, showToast]);

  const retrySyncRow = useCallback(
    (_descargaId: string) => {
      showToast('Carga la e.firma de la empresa para ejecutar reintentos ante el SAT');
    },
    [showToast],
  );

  const triggerHistoricalSync = useCallback(
    (years: number[]) => {
      if (!activeEmpresa.id) {
        showToast('Registra primero una empresa (RFC) para programar descargas históricas');
        return;
      }
      if (years.length === 0) return;
      const actor = {
        rol: currentUser.rol,
        usuario: currentUser.nombre,
        empresaId: activeEmpresa.id,
      };
      void fiscalRepository.triggerBackendHistoricalSat(activeEmpresa.id, years, actor).then((res) => {
        if (res.ok && res.state) {
          setDb(res.state);
          showToast(`Solicitud histórica registrada para los ejercicios ${years.join(', ')}`);
          return;
        }
        showToast(
          ('error' in res && res.error) || 'No fue posible registrar la solicitud histórica en el servidor',
        );
      });
    },
    [activeEmpresa.id, currentUser.nombre, currentUser.rol, showToast],
  );

  const importManualCfdis = useCallback(
    (
      items: Array<{
        cfdi: Cfdi;
        conceptos: CfdiConcepto[];
        relaciones: CfdiRelacion[];
        pagos?: CfdiPago[];
        xml?: string;
        fileName?: string;
      }>,
      options?: { empresaId?: string; sourceLabel?: string },
    ) => {
      if (items.length === 0) return;
      const targetEmpresaId = options?.empresaId || activeEmpresa.id;
      const label = options?.sourceLabel || 'Carga manual XML/ZIP';
      const actor = { rol: currentUser.rol, usuario: currentUser.nombre, empresaId: targetEmpresaId };
      // La carga se guarda SOLO en el servidor (upsert por UUID); el navegador no escribe CFDIs por PUT
      const xmls = items
        .filter((it) => typeof it.xml === 'string' && it.xml.length > 0)
        .map((it) => ({ name: it.fileName || `${it.cfdi.uuid}.xml`, xml: it.xml as string }));
      if (xmls.length === 0) {
        showToast('Solo se pueden importar archivos XML originales');
        return;
      }
      void fiscalRepository
        .importBatchOnBackend(targetEmpresaId, xmls, label, actor)
        .then((res) => {
          if (res.ok && res.state) {
            setDb(res.state);
            const rech = res.rechazados?.length ?? 0;
            showToast(
              `Se importaron ${res.importedCount ?? 0} comprobante(s) nuevos${rech > 0 ? ` · ${rech} rechazado(s) por el servidor` : ''}`,
            );
            return;
          }
          showToast(res.error || 'No fue posible guardar los comprobantes en el servidor');
        });
    },
    [activeEmpresa.id, currentUser.nombre, currentUser.rol, showToast],
  );

  const setImpuestoAjuste = useCallback(
    (payload: {
      uuid: string;
      impuesto: 'iva' | 'isr';
      periodo: string;
      incluido: boolean;
      motivo: string;
    }) => {
      updateDb((prev) => {
        const filtered = prev.ajustes.filter(
          (a) =>
            !(
              a.empresa_id === activeEmpresa.id &&
              a.uuid === payload.uuid &&
              a.impuesto === payload.impuesto &&
              a.periodo === payload.periodo
            ),
        );
        return {
          ...prev,
          ajustes: [
            {
              id: `aj-${Date.now()}`,
              empresa_id: activeEmpresa.id,
              uuid: payload.uuid,
              impuesto: payload.impuesto,
              periodo: payload.periodo,
              incluido: payload.incluido,
              motivo: payload.motivo,
              usuario: currentUser.nombre,
              fecha: new Date().toISOString(),
            },
            ...filtered,
          ],
          bitacora: addBitacora(
            prev,
            payload.incluido ? `Incluir CFDI en ${payload.impuesto.toUpperCase()}` : `Excluir CFDI de ${payload.impuesto.toUpperCase()}`,
            payload.impuesto === 'iva' ? 'Impuestos IVA' : 'Impuestos ISR',
            `UUID ${payload.uuid} (${payload.periodo}): ${payload.motivo}`,
          ),
        };
      });
      showToast(
        payload.incluido
          ? `CFDI incluido nuevamente en cálculo de ${payload.impuesto.toUpperCase()}`
          : `CFDI excluido de ${payload.impuesto.toUpperCase()} con motivo registrado`,
      );
    },
    [activeEmpresa, currentUser, showToast, updateDb],
  );

  const updateDocumentoFiscal = useCallback(
    (payload: {
      tipo: TipoDocumentoFiscal;
      sentido: SentidoDocumento;
      folio_documento: string;
      archivo_nombre: string;
      blob_url?: string;
      notas?: string;
    }) => {
      const today = new Date().toISOString().slice(0, 10);
      const titulos: Record<TipoDocumentoFiscal, string> = {
        constancia: 'Constancia de Situación Fiscal (CSF)',
        opinion_sat: 'Opinión de Cumplimiento SAT (32-D)',
        opinion_imss: 'Opinión de Cumplimiento IMSS',
      };
      updateDb((prev) => {
        const exists = prev.documentos.some(
          (d) => d.empresa_id === activeEmpresa.id && d.tipo === payload.tipo,
        );
        const safeArchivo = sanitizeFileName(payload.archivo_nombre);
        const safeFolio = sanitizeTextInput(payload.folio_documento, 60);
        const updatedDoc: DocumentoFiscal = {
          id: `doc-${activeEmpresa.id}-${payload.tipo}`,
          empresa_id: activeEmpresa.id,
          tipo: payload.tipo,
          titulo: titulos[payload.tipo],
          sentido: payload.sentido,
          folio_documento: safeFolio,
          fecha_consulta: today,
          archivo_path: `documentos/${activeEmpresa.rfc}/${safeArchivo}`,
          archivo_nombre: safeArchivo,
          blob_url: sanitizeSafeUrl(payload.blob_url),
          notas: payload.notas ? sanitizeTextInput(payload.notas, 400) : undefined,
        };

        const extraNotif: NotificacionFiscal[] =
          (payload.tipo === 'opinion_sat' || payload.tipo === 'opinion_imss') &&
          payload.sentido === 'negativa'
            ? [
                {
                  id: `not-op-${Date.now()}`,
                  empresa_id: activeEmpresa.id,
                  tipo: 'opinion_negativa',
                  titulo: `Alerta Dirección: ${titulos[payload.tipo]} NEGATIVA`,
                  mensaje: `Se cargó una opinión con sentido NEGATIVO (${payload.folio_documento}). Requiere regularización inmediata.`,
                  fecha: new Date().toISOString(),
                  leida: false,
                  ruta_destino: 'documentos',
                },
              ]
            : [];

        return {
          ...prev,
          documentos: exists
            ? prev.documentos.map((d) =>
                d.empresa_id === activeEmpresa.id && d.tipo === payload.tipo ? updatedDoc : d,
              )
            : [...prev.documentos, updatedDoc],
          notificaciones: [...extraNotif, ...prev.notificaciones],
          bitacora: addBitacora(
            prev,
            'Actualización de documento fiscal',
            'Datos fiscales',
            `${titulos[payload.tipo]} actualizado con sentido "${payload.sentido}" (${payload.archivo_nombre}).`,
          ),
        };
      });
      showToast(
        payload.sentido === 'negativa'
          ? 'Documento actualizado en sentido NEGATIVO — se notificó a Dirección'
          : 'Documento fiscal actualizado correctamente',
      );
    },
    [activeEmpresa, showToast, updateDb],
  );

  const addCustomIndicator = useCallback(
    (ind: Omit<IndicadorDefinicion, 'id' | 'empresa_id' | 'es_predefinido'>) => {
      updateDb((prev) => ({
        ...prev,
        indicadores_custom: [
          {
            ...ind,
            id: `ind-cust-${Date.now()}`,
            empresa_id: activeEmpresa.id,
            es_predefinido: false,
          },
          ...prev.indicadores_custom,
        ],
        grupos_indicadores: prev.grupos_indicadores.includes(ind.grupo)
          ? prev.grupos_indicadores
          : [...prev.grupos_indicadores, ind.grupo],
        bitacora: addBitacora(
          prev,
          'Creación de indicador personalizado',
          'Indicadores',
          `Indicador "${ind.nombre}" en grupo "${ind.grupo}"${ind.creado_con_ia ? ' (creado con texto)' : ''}.`,
        ),
      }));
      showToast(`Indicador "${ind.nombre}" guardado y evaluado`);
    },
    [activeEmpresa, showToast, updateDb],
  );

  const deleteCustomIndicator = useCallback(
    (id: string) => {
      updateDb((prev) => ({
        ...prev,
        indicadores_custom: prev.indicadores_custom.filter((i) => i.id !== id),
      }));
      showToast('Indicador personalizado eliminado');
    },
    [showToast, updateDb],
  );

  const addIndicatorGroup = useCallback(
    (nombre: string) => {
      const clean = nombre.trim();
      if (!clean) return;
      updateDb((prev) => ({
        ...prev,
        grupos_indicadores: prev.grupos_indicadores.includes(clean)
          ? prev.grupos_indicadores
          : [...prev.grupos_indicadores, clean],
      }));
      showToast(`Grupo "${clean}" creado`);
    },
    [showToast, updateDb],
  );

  const toggleAspelConnection = useCallback(() => {
    updateDb((prev) => ({
      ...prev,
      aspel_configs: prev.aspel_configs.map((cfg) =>
        cfg.empresa_id === activeEmpresa.id
          ? {
              ...cfg,
              conectado: !cfg.conectado,
              ultima_sincronizacion: !cfg.conectado
                ? new Date().toISOString()
                : cfg.ultima_sincronizacion,
              error_conexion: cfg.conectado
                ? 'Conexión interrumpida con el servidor local de Aspel SAE (puerto 3050 no responde).'
                : null,
            }
          : cfg,
      ),
    }));
  }, [activeEmpresa, updateDb]);

  const syncAspelNow = useCallback(() => {
    const cfg = db.aspel_configs.find((c) => c.empresa_id === activeEmpresa.id);
    if (!activeEmpresa.id || !cfg?.conectado) {
      showToast('Configura primero la conexión con Aspel SAE para sincronizar');
      return;
    }
    showToast('Sin registros nuevos pendientes de sincronizar con Aspel SAE');
  }, [activeEmpresa.id, db.aspel_configs, showToast]);

  const assignPolizaAspel = useCallback(
    (uuid: string, poliza: string, cuenta: string) => {
      updateDb((prev) => ({
        ...prev,
        cfdis: prev.cfdis.map((c) =>
          c.uuid === uuid
            ? {
                ...c,
                estatus_contable: 'con_poliza',
                poliza_aspel: poliza,
                fecha_poliza: new Date().toISOString().slice(0, 10),
                cuenta_contable: cuenta,
              }
            : c,
        ),
      }));
      showToast(`Póliza ${poliza} vinculada al CFDI`);
    },
    [showToast, updateDb],
  );

  const [verificacionSatEnCurso, setVerificacionSatEnCurso] = useState(false);

  const postSatPublico = useCallback(
    async (ruta: string, payload: Record<string, unknown>) => {
      const { body, headers } = await cuerpoJson({ empresaId: activeEmpresa.id, ...payload });
      const res = await fetch(`/api/sat/${ruta}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'x-fiscal-empresa': activeEmpresa.id, ...headers },
        body,
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !data?.ok) throw new Error((data?.error as string) || `Error ${res.status}`);
      if (data.state) setDb(data.state as FiscalDatabaseState);
      return data;
    },
    [activeEmpresa.id],
  );

  const verificarEstatusSat = useCallback(async () => {
    if (!activeEmpresa.id) return;
    setVerificacionSatEnCurso(true);
    try {
      const r = await postSatPublico('estatus', {});
      const cambios = (r.cambios as unknown[]) || [];
      const restantes = Number(r.restantes || 0);
      showToast(
        `Estatus SAT: ${r.revisados} revisado(s), ${cambios.length} cambio(s)` +
          `${Number(r.errores) > 0 ? `, ${r.errores} sin respuesta del SAT` : ''}` +
          `${restantes > 0 ? `. Quedan ${restantes}: vuelve a pulsar para continuar.` : '.'}`,
      );
    } catch (err) {
      showToast(`No se pudo verificar en el SAT: ${(err as Error).message}`);
    } finally {
      setVerificacionSatEnCurso(false);
    }
  }, [activeEmpresa.id, postSatPublico, showToast]);

  const actualizarLista69b = useCallback(
    async (archivo?: File | null) => {
      if (!activeEmpresa.id) return;
      setVerificacionSatEnCurso(true);
      try {
        let csv: string | undefined;
        if (archivo) {
          const buf = await archivo.arrayBuffer();
          csv = new TextDecoder('windows-1252').decode(buf);
        }
        const r = await postSatPublico('lista69b', csv ? { csv } : {});
        showToast(`Lista 69-B actualizada: ${r.total} contribuyentes (${r.definitivos} definitivos, ${r.presuntos} presuntos).`);
      } catch (err) {
        showToast((err as Error).message);
      } finally {
        setVerificacionSatEnCurso(false);
      }
    },
    [activeEmpresa.id, postSatPublico, showToast],
  );

  const downloadMissingFromSat = useCallback(
    (uuids: string[]) => {
      if (uuids.length === 0) return;
      // Sin conexión real al SAT no se marca nada como descargado
      showToast(
        `Para incorporar ${uuids.length} CFDI faltante(s) descarga sus XML del portal del SAT y súbelos en Sincronización › Carga manual.`,
      );
    },
    [showToast],
  );


  const incrementAiQueries = useCallback(() => {
    updateDb((prev) => ({
      ...prev,
      consumos: prev.consumos.map((c) =>
        c.empresa_id === activeEmpresa.id
          ? { ...c, consultas_ia_mes: c.consultas_ia_mes + 1 }
          : c,
      ),
    }));
  }, [activeEmpresa, updateDb]);

  const sendAssistantMessage = useCallback(
    async (rawText: string, attachedFiles?: File | File[] | null) => {
      const text = rawText.trim();
      const fileList = attachedFiles
        ? Array.isArray(attachedFiles)
          ? attachedFiles.filter(Boolean)
          : [attachedFiles]
        : [];
      if (!text && fileList.length === 0) return;

      const effectivePrompt =
        text ||
        (fileList.length === 1
          ? `Analiza el archivo adjunto ${fileList[0].name}`
          : `Analiza los ${fileList.length} archivos adjuntos`);

      const userMsg: AssistantMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        sender: 'user',
        text: effectivePrompt,
        timestamp: new Date().toISOString(),
        attachmentName: fileList.length === 1 ? fileList[0].name : undefined,
        attachmentNames: fileList.length > 0 ? fileList.map((f) => f.name) : undefined,
      };

      setAssistantMessages((prev) => [...prev, userMsg]);
      setAssistantThinking(true);
      incrementAiQueries();

      try {
        let newlyAnalyzed: AnalyzedDocument[] = [];
        let nextContextDocs = attachedDocs;

        if (fileList.length > 0) {
          const { analyzeUploadedFile } = await import('../services/documentAnalyzer');
          newlyAnalyzed = await Promise.all(
            fileList.map((f) => analyzeUploadedFile(f, db, activeEmpresa)),
          );
          // Acumular documentos en el contexto de la sesión (reemplazando solo si tienen el mismo nombre exacto)
          const newNames = new Set(newlyAnalyzed.map((d) => d.fileName.toLowerCase()));
          nextContextDocs = [
            ...attachedDocs.filter((d) => !newNames.has(d.fileName.toLowerCase())),
            ...newlyAnalyzed,
          ];
          setAttachedDocs(nextContextDocs);
        } else {
          // Pausa breve para retroalimentación natural en tiempo real
          await new Promise((r) => window.setTimeout(r, 280));
        }

        const { runAssistantQuery } = await import('../services/assistantEngine');
        const { message: reply, nextMemory } = runAssistantQuery(
          effectivePrompt,
          db,
          activeEmpresa,
          ocultarMontos,
          {
            userName: currentUser.nombre,
            currentRoute: activeRoute,
            previousRoute,
            attachmentName: fileList[0]?.name,
            attachedDocs: nextContextDocs,
            newlyAttachedDocs: newlyAnalyzed,
            memory: assistantMemory,
            userRole: currentUser.rol,
          },
        );

        if (reply.securityBlocked) {
          updateDb((prev) => ({
            ...prev,
            bitacora: addBitacora(
              prev,
              'Intento bloqueado (Seguridad)',
              'Asistente Tecno',
              `Firewall de entrada bloqueó una consulta con patrón sospechoso en ${activeEmpresa.rfc}.`,
            ),
          }));
        }

        setAssistantMemory(nextMemory);
        setAssistantMessages((prev) => [...prev, reply]);
      } catch {
        showToast('No fue posible procesar el documento o la consulta en este momento.');
      } finally {
        setAssistantThinking(false);
      }
    },
    [
      activeEmpresa,
      activeRoute,
      assistantMemory,
      attachedDocs,
      currentUser.nombre,
      currentUser.rol,
      db,
      incrementAiQueries,
      ocultarMontos,
      previousRoute,
      showToast,
      updateDb,
    ],
  );

  const explainCurrentPageWithAssistant = useCallback(
    async (targetRoute?: FiscalRoute) => {
      const { PAGE_GUIDE_CATALOG } = await import('../services/pageGuideEngine');
      const routeToExplain = targetRoute || activeRoute;
      const guide = Object.prototype.hasOwnProperty.call(PAGE_GUIDE_CATALOG, routeToExplain)
        ? PAGE_GUIDE_CATALOG[routeToExplain]
        : PAGE_GUIDE_CATALOG.dashboard;
      if (!canAccessRoute(currentUser.rol, guide.route)) {
        showToast('Tu rol actual no tiene permisos para consultar esa sección.');
        return;
      }
      if (activeRoute !== 'asistente') {
        setFloatingAssistantOpen(true);
      }
      await sendAssistantMessage(
        `Explícame la página de ${guide.nombreCorto}, todas sus secciones, sus rutas conectadas y dudas frecuentes`,
      );
    },
    [activeRoute, currentUser.rol, sendAssistantMessage, showToast],
  );

  const removeAttachedDoc = useCallback((docId: string) => {
    setAttachedDocs((prev) => prev.filter((d) => d.id !== docId));
  }, []);

  const clearAttachedDocs = useCallback(() => {
    setAttachedDocs([]);
  }, []);

  const clearAssistantMessages = useCallback(() => {
    setAssistantMessages([]);
    setAssistantMemory({});
    setAttachedDocs([]);
  }, []);

  // Avisos automáticos: se muestran una vez por empresa y sesión al abrir el asistente
  const alertasMostradasRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!floatingAssistantOpen && activeRoute !== 'asistente') return;
    if (assistantMessages.length > 0) return;
    const clave = activeEmpresa.id;
    if (!clave || alertasMostradasRef.current.has(clave)) return;
    const alerta = buildAssistantAlerts(db, activeEmpresa, currentUser.rol, ocultarMontos);
    alertasMostradasRef.current.add(clave);
    if (alerta) setAssistantMessages([alerta]);
  }, [activeEmpresa, activeRoute, assistantMessages.length, currentUser.rol, db, floatingAssistantOpen, ocultarMontos]);

  // Conversación del asistente: se conserva al recargar la página (solo en esta pestaña,
  // se borra al cerrar la pestaña o al cerrar sesión)
  const chatKey = authUser && activeEmpresa.id ? `tc_asistente_${authUser.id}_${activeEmpresa.id}` : '';
  const chatKeyRef = useRef('');
  const chatRecienRestauradoRef = useRef(false);
  useEffect(() => {
    if (!chatKey || chatKeyRef.current === chatKey) return;
    chatKeyRef.current = chatKey;
    chatRecienRestauradoRef.current = true;
    try {
      const raw = sessionStorage.getItem(chatKey);
      if (!raw) return;
      const guardado = JSON.parse(raw) as { m?: AssistantMessage[]; mem?: AssistantSessionMemory };
      if (Array.isArray(guardado.m) && guardado.m.length > 0) {
        setAssistantMessages(guardado.m);
        setAssistantMemory(guardado.mem || {});
        alertasMostradasRef.current.add(activeEmpresa.id);
      }
    } catch {
      // Sin almacenamiento disponible: la conversación simplemente no se conserva
    }
  }, [chatKey, activeEmpresa.id]);
  useEffect(() => {
    if (!chatKey || chatKeyRef.current !== chatKey) return;
    if (chatRecienRestauradoRef.current) {
      chatRecienRestauradoRef.current = false;
      return;
    }
    try {
      if (assistantMessages.length > 0) {
        sessionStorage.setItem(chatKey, JSON.stringify({ m: assistantMessages.slice(-80), mem: assistantMemory }));
      } else {
        sessionStorage.removeItem(chatKey);
      }
    } catch {
      // Cuota llena o almacenamiento bloqueado: se ignora
    }
  }, [chatKey, assistantMessages, assistantMemory]);

  // Acciones propuestas por el asistente: solo se aplican tras confirmación explícita
  const runAssistantPendingAction = useCallback(
    (messageId: string, action: AssistantPendingAction) => {
      if (currentUser.rol !== 'propietario' && currentUser.rol !== 'contador') {
        showToast('Su perfil no puede aplicar este cambio.');
        return;
      }
      if (!window.confirm(`${action.descripcion}\n\nMotivo: ${action.motivo}\n\n¿Confirmar?`)) return;
      if (action.tipo === 'excluir_deduccion_isr') {
        for (const periodo of action.periodos) {
          setImpuestoAjuste({ uuid: action.uuid, impuesto: 'isr', periodo, incluido: false, motivo: action.motivo });
        }
      }
      setAssistantMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, pendingAction: undefined, text: `${m.text}\n\n✔ **Aplicado** por ${currentUser.nombre}.` }
            : m,
        ),
      );
    },
    [currentUser.nombre, currentUser.rol, setImpuestoAjuste, showToast],
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      updateDb((prev) => ({
        ...prev,
        notificaciones: prev.notificaciones.map((n) =>
          n.id === id ? { ...n, leida: true } : n,
        ),
      }));
    },
    [updateDb],
  );

  const markAllNotificationsRead = useCallback(() => {
    updateDb((prev) => ({
      ...prev,
      notificaciones: prev.notificaciones.map((n) =>
        n.empresa_id === activeEmpresa.id ? { ...n, leida: true } : n,
      ),
    }));
    showToast('Todas las notificaciones marcadas como leídas');
  }, [activeEmpresa, showToast, updateDb]);

  const resetDemoData = useCallback(() => {
    void fiscalRepository
      .reset({
        rol: currentUser.rol,
        usuario: currentUser.nombre,
        empresaId: activeEmpresa.id,
      })
      .then((fresh) => {
        if (!fresh) {
          showToast('No fue posible restaurar los datos iniciales en el servidor');
          return;
        }
        setDb(fresh);
        const firstId = fresh.empresas[0]?.id || '';
        setActiveEmpresaId(firstId);
        if (firstId) {
          localStorage.setItem(PREFS_EMPRESA_KEY, firstId);
        }
        showToast('Datos iniciales restaurados correctamente');
      });
  }, [activeEmpresa.id, currentUser.nombre, currentUser.rol, showToast]);

  const uploadEfirmaToServerVault = useCallback(
    async (payload: {
      cerFile: File;
      keyFile: File;
      password: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const actor = {
        rol: currentUser.rol,
        usuario: currentUser.nombre,
        empresaId: activeEmpresa.id,
      };
      const result = await fiscalRepository.uploadEfirmaToVault(
        {
          empresaId: activeEmpresa.id,
          cerFile: payload.cerFile,
          keyFile: payload.keyFile,
          password: payload.password,
        },
        actor,
      );
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      if (result.state) {
        setDb(result.state);
      }
      if (result.vault) {
        setBackendHealth((prev) => (prev ? { ...prev, vault: result.vault! } : prev));
      }
      showToast('e.firma validada y resguardada de forma segura');
      return { ok: true };
    },
    [activeEmpresa.id, currentUser.nombre, currentUser.rol, showToast],
  );

  const fetchSatSoapEnvelopePreview = useCallback(async (): Promise<SatSoapPreviewResponse | null> => {
    return fiscalRepository.getBackendSatSoapPreview(activeEmpresa.id, {
      rol: currentUser.rol,
      usuario: currentUser.nombre,
      empresaId: activeEmpresa.id,
    });
  }, [activeEmpresa.id, currentUser.nombre, currentUser.rol]);

  return (
    <FiscalContext.Provider
      value={{
        db,
        activeEmpresa,
        activeRoute,
        routePreset,
        clearRoutePreset: () => setRoutePreset(null),
        navigate,
        currentUser,
        setRolSimulado,
        ocultarMontos,
        toggleOcultarMontos,
        selectedCfdiUuid,
        openCfdiDetail: setSelectedCfdiUuid,
        closeCfdiDetail: () => setSelectedCfdiUuid(null),
        pdfCfdiUuid,
        openCfdiPdf: setPdfCfdiUuid,
        closeCfdiPdf: () => setPdfCfdiUuid(null),
        notifPrefs,
        updateNotifPrefs,
        toastMessage,
        showToast,
        selectEmpresa,
        toggleFavorita,
        addEmpresa,
        updateEmpresa,
        setCoeficienteUtilidad,
        clearEmpresaCfdis,
        updateEfirma,
        inviteUsuario,
        guardarCuentaUsuario,
        restablecerPasswordDe,
        darDeBajaUsuario,
        changeUsuarioRol,
        acceptInvitation,
        removeUsuario,
        triggerSyncNow,
        retrySyncRow,
        triggerHistoricalSync,
        importManualCfdis,
        setImpuestoAjuste,
        updateDocumentoFiscal,
        addCustomIndicator,
        deleteCustomIndicator,
        addIndicatorGroup,
        toggleAspelConnection,
        syncAspelNow,
        assignPolizaAspel,
        downloadMissingFromSat,
        verificarEstatusSat,
        controlPago,
        actualizarLista69b,
        verificacionSatEnCurso,
        incrementAiQueries,
        assistantMessages,
        assistantThinking,
        attachedDocs,
        floatingAssistantOpen,
        setFloatingAssistantOpen,
        previousRoute,
        explainCurrentPageWithAssistant,
        sendAssistantMessage,
        removeAttachedDoc,
        clearAttachedDocs,
        clearAssistantMessages,
        runAssistantPendingAction,
        markNotificationRead,
        markAllNotificationsRead,
        resetDemoData,
        backendOnline,
        backendHealth,
        authUser,
        authLoading,
        dataLoading,
        reloadRemoteState,
        authNotice,
        avisoInactividad,
        seguirConectado,
        clearAuthNotice: () => setAuthNotice(null),
        login,
        logout,
        changePassword,
        uploadEfirmaToServerVault,
        fetchSatSoapEnvelopePreview,
      }}
    >
      {children}
    </FiscalContext.Provider>
  );
};

export function useFiscal(): FiscalContextValue {
  const ctx = useContext(FiscalContext);
  if (!ctx) throw new Error('useFiscal debe usarse dentro de FiscalProvider');
  return ctx;
}
