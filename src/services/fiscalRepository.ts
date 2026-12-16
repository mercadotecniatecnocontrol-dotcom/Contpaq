import type {
  Cfdi,
  CfdiConcepto,
  CfdiPago,
  CfdiRelacion,
  FiscalDatabaseState,
  RolEmpresa,
  TipoDocumentoFiscal,
} from '../types/fiscal';
import { stripSensitiveSecrets } from '../utils/security';

const LEGACY_STORAGE_KEY = 'tecnocontrol_fiscal_db_v1';
const LEGACY_CHAT_HISTORY_KEY = 'tecnocontrol_assistant_history_v1';
const API_BASE = '/api';

export function createEmptyFiscalState(): FiscalDatabaseState {
  return {
    empresas: [],
    efirmas: [],
    usuarios: [],
    descargas: [],
    cfdis: [],
    conceptos: [],
    relaciones: [],
    pagos: [],
    ajustes: [],
    totales_sat: [],
    documentos: [],
    indicadores_custom: [],
    grupos_indicadores: [],
    aspel_configs: [],
    contable_logs: [],
    consumos: [],
    notificaciones: [],
    bitacora: [],
    lista_efos: [],
    fecha_corte_sat: '',
  };
}

export function purgeLegacyClientStorage(includeChatHistory = false): void {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    if (includeChatHistory) {
      localStorage.removeItem(LEGACY_CHAT_HISTORY_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export interface BackendActorHeaders {
  rol: RolEmpresa;
  usuario: string;
  empresaId: string;
}

export interface BackendHealthStatus {
  ok: boolean;
  service: string;
  version: string;
  status: string;
  timestamp: string;
  storage: {
    driver: string;
    dbPath: string;
    fileSizeBytes: number;
    lastModified: string;
    totalCfdis: number;
    totalEmpresas: number;
  };
  vault: {
    configuredInVault: boolean;
    algoritmo: string;
    kdf: string;
    rfc?: string;
    numeroSerie?: string;
    cerSha256?: string;
    keySha256?: string;
    updatedAt?: string;
    updatedBy?: string;
  };
}

export interface AuthUserProfile {
  id: string;
  nombre: string;
  correo: string;
  rol: RolEmpresa;
  area: string;
  ultimoAcceso?: string;
  /** Contraseña temporal: debe cambiarse antes de usar la plataforma */
  debeCambiarPassword?: boolean;
}

export interface SatSoapPreviewResponse {
  endpoint: string;
  soapAction: string;
  timestampCreated: string;
  timestampExpires: string;
  digestSha1Base64: string;
  signedWithVault: boolean;
  rfcSolicitante: string;
  numeroSerieFiel: string;
  soapXml: string;
}

function buildHeaders(actor?: BackendActorHeaders): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-fiscal-role': actor?.rol || 'propietario',
    'x-fiscal-user': encodeURIComponent(actor?.usuario || ''),
    'x-fiscal-empresa': actor?.empresaId || '',
  };
}

export interface FiscalDataRepository {
  getSession(): Promise<{
    authenticated: boolean;
    user: AuthUserProfile | null;
    expiresAt?: string | null;
    online: boolean;
  }>;
  login(payload: {
    email: string;
    password: string;
    rememberMe?: boolean;
  }): Promise<{
    ok: boolean;
    user?: AuthUserProfile;
    expiresAt?: string;
    error?: string;
  }>;
  logout(): Promise<void>;
  changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ ok: boolean; error?: string }>;
  load(): FiscalDatabaseState;
  save(state: FiscalDatabaseState, actor?: BackendActorHeaders): void;
  reset(actor?: BackendActorHeaders): Promise<FiscalDatabaseState | null>;
  fetchRemoteState(actor?: BackendActorHeaders): Promise<{
    state: FiscalDatabaseState | null;
    online: boolean;
    unauthorized?: boolean;
    health?: BackendHealthStatus;
  }>;
  uploadEfirmaToVault(
    payload: {
      empresaId: string;
      cerFile: File;
      keyFile: File;
      password: string;
    },
    actor?: BackendActorHeaders,
  ): Promise<{
    ok: boolean;
    error?: string;
    state?: FiscalDatabaseState;
    vault?: BackendHealthStatus['vault'];
  }>;
  getEfirmaVaultStatus(
    empresaId: string,
    actor?: BackendActorHeaders,
  ): Promise<BackendHealthStatus['vault'] | null>;
  triggerBackendSatSync(
    empresaId: string,
    actor?: BackendActorHeaders,
  ): Promise<{
    ok: boolean;
    error?: string;
    state?: FiscalDatabaseState;
    soapPreview?: SatSoapPreviewResponse;
  }>;
  getBackendSatSoapPreview(
    empresaId: string,
    actor?: BackendActorHeaders,
  ): Promise<SatSoapPreviewResponse | null>;
  triggerBackendHistoricalSat(
    empresaId: string,
    years: number[],
    actor?: BackendActorHeaders,
  ): Promise<{ ok: boolean; error?: string; requestsCreated?: number; state?: FiscalDatabaseState }>;
  clearEmpresaCfdisOnBackend(
    empresaId: string,
    actor?: BackendActorHeaders,
  ): Promise<{ ok: boolean; error?: string; removed?: number; state?: FiscalDatabaseState }>;
  importBatchOnBackend(
    empresaId: string,
    xmls: Array<{ name: string; xml: string }>,
    sourceLabel: string,
    actor?: BackendActorHeaders,
  ): Promise<{
    ok: boolean;
    error?: string;
    importedCount?: number;
    rechazados?: Array<{ archivo: string; motivo: string }>;
    state?: FiscalDatabaseState;
  }>;
  syncAspelOnBackend(
    empresaId: string,
    actor?: BackendActorHeaders,
  ): Promise<{ ok: boolean; linkedCount?: number; state?: FiscalDatabaseState }>;
  uploadDocumentoPdf(
    payload: {
      empresaId: string;
      tipo: TipoDocumentoFiscal;
      pdfFile: File;
    },
    actor?: BackendActorHeaders,
  ): Promise<{
    ok: boolean;
    pdfUrl?: string;
    fileName?: string;
    error?: string;
  }>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK_SIZE = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE));
  }
  return btoa(binary);
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

class HybridBackendFiscalRepository implements FiscalDataRepository {
  async getSession() {
    try {
      const res = await fetch(`${API_BASE}/auth/me`, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        return { authenticated: false, user: null, online: false };
      }
      const data = (await res.json()) as {
        ok: boolean;
        authenticated?: boolean;
        user?: AuthUserProfile | null;
        expiresAt?: string | null;
      };
      return {
        authenticated: Boolean(data.ok && data.authenticated && data.user),
        user: data.user || null,
        expiresAt: data.expiresAt || null,
        online: true,
      };
    } catch {
      return { authenticated: false, user: null, online: false };
    }
  }

  async login(payload: { email: string; password: string; rememberMe?: boolean }) {
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok: boolean;
        user?: AuthUserProfile;
        expiresAt?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.user) {
        return {
          ok: false,
          error: data.error || 'No fue posible iniciar sesión. Verifica tus credenciales.',
        };
      }
      return { ok: true, user: data.user, expiresAt: data.expiresAt };
    } catch {
      return {
        ok: false,
        error: 'No se pudo conectar con el servidor de acceso. Intenta nuevamente.',
      };
    }
  }

  async logout() {
    try {
      await fetch(`${API_BASE}/auth/logout`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      // ignore network error on logout
    }
  }

  async changePassword(payload: { currentPassword: string; newPassword: string }) {
    try {
      const res = await fetch(`${API_BASE}/auth/change-password`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'No se pudo actualizar la contraseña.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Error de conexión al actualizar la contraseña.' };
    }
  }

  load(): FiscalDatabaseState {
    purgeLegacyClientStorage(false);
    return createEmptyFiscalState();
  }

  save(state: FiscalDatabaseState, actor?: BackendActorHeaders): void {
    void fetch(`${API_BASE}/state`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: buildHeaders(actor),
      body: JSON.stringify({ state: stripSensitiveSecrets(state) }),
    }).catch(() => {
      // Ignorar fallo transitorio de red
    });
  }

  async reset(actor?: BackendActorHeaders): Promise<FiscalDatabaseState | null> {
    try {
      const res = await fetch(`${API_BASE}/reset`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        ok: boolean;
        state?: FiscalDatabaseState;
      };
      return data.ok && data.state ? data.state : null;
    } catch {
      return null;
    }
  }

  async fetchRemoteState(actor?: BackendActorHeaders) {
    try {
      const [stateRes, healthRes] = await Promise.all([
        fetch(`${API_BASE}/state`, { credentials: 'same-origin', headers: buildHeaders(actor) }),
        fetch(`${API_BASE}/health`, { credentials: 'same-origin', headers: buildHeaders(actor) }),
      ]);
      if (stateRes.status === 401) {
        return { state: null, online: true, unauthorized: true };
      }
      if (!stateRes.ok) {
        return { state: null, online: false };
      }
      const stateJson = (await stateRes.json()) as {
        ok: boolean;
        state?: FiscalDatabaseState;
      };
      const healthJson = healthRes.ok
        ? ((await healthRes.json()) as BackendHealthStatus)
        : undefined;

      if (stateJson.ok && stateJson.state) {
        return { state: stateJson.state, online: true, health: healthJson };
      }
      return { state: null, online: false };
    } catch {
      return { state: null, online: false };
    }
  }

  async uploadEfirmaToVault(
    payload: {
      empresaId: string;
      cerFile: File;
      keyFile: File;
      password: string;
    },
    actor?: BackendActorHeaders,
  ) {
    try {
      const [cerBase64, keyBase64] = await Promise.all([
        fileToBase64(payload.cerFile),
        fileToBase64(payload.keyFile),
      ]);

      const res = await fetch(`${API_BASE}/efirma/upload`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
        body: JSON.stringify({
          empresaId: payload.empresaId,
          cerFileName: payload.cerFile.name,
          cerBase64,
          keyFileName: payload.keyFile.name,
          keyBase64,
          password: payload.password,
        }),
      });

      const data = (await res.json()) as {
        ok: boolean;
        error?: string;
        state?: FiscalDatabaseState;
        vault?: BackendHealthStatus['vault'];
      };

      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'No fue posible validar ni cifrar la e.firma en el servidor.',
        };
      }

      return {
        ok: true,
        state: data.state,
        vault: data.vault,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Error de red al conectar con el backend.',
      };
    }
  }

  async getEfirmaVaultStatus(empresaId: string, actor?: BackendActorHeaders) {
    try {
      const res = await fetch(
        `${API_BASE}/efirma/status?empresaId=${encodeURIComponent(empresaId)}`,
        { credentials: 'same-origin', headers: buildHeaders(actor) },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        ok: boolean;
        vault?: BackendHealthStatus['vault'];
      };
      return data.vault || null;
    } catch {
      return null;
    }
  }

  async triggerBackendSatSync(empresaId: string, actor?: BackendActorHeaders) {
    try {
      const res = await fetch(`${API_BASE}/sat/sync`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
        body: JSON.stringify({ empresaId }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        return { ok: false, error: err?.error };
      }
      const data = (await res.json()) as {
        ok: boolean;
        state?: FiscalDatabaseState;
        soapPreview?: SatSoapPreviewResponse;
      };
      return data;
    } catch {
      return { ok: false };
    }
  }

  async getBackendSatSoapPreview(empresaId: string, actor?: BackendActorHeaders) {
    try {
      const res = await fetch(
        `${API_BASE}/sat/soap-preview?empresaId=${encodeURIComponent(empresaId)}`,
        { credentials: 'same-origin', headers: buildHeaders(actor) },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        ok: boolean;
        soapPreview?: SatSoapPreviewResponse;
      };
      return data.soapPreview || null;
    } catch {
      return null;
    }
  }

  async triggerBackendHistoricalSat(
    empresaId: string,
    years: number[],
    actor?: BackendActorHeaders,
  ) {
    try {
      const res = await fetch(`${API_BASE}/sat/historical`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
        body: JSON.stringify({ empresaId, years }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        return { ok: false, error: err?.error };
      }
      const data = (await res.json()) as {
        ok: boolean;
        requestsCreated?: number;
        state?: FiscalDatabaseState;
      };
      return data;
    } catch {
      return { ok: false };
    }
  }

  async importBatchOnBackend(
    empresaId: string,
    xmls: Array<{ name: string; xml: string }>,
    sourceLabel: string,
    actor?: BackendActorHeaders,
  ) {
    try {
      const res = await fetch(`${API_BASE}/sat/import-batch`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
        body: JSON.stringify({ empresaId, xmls, sourceLabel }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        return { ok: false, error: err?.error };
      }
      const data = (await res.json()) as {
        ok: boolean;
        importedCount?: number;
        rechazados?: Array<{ archivo: string; motivo: string }>;
        state?: FiscalDatabaseState;
      };
      return data;
    } catch {
      return { ok: false };
    }
  }

  async clearEmpresaCfdisOnBackend(empresaId: string, actor?: BackendActorHeaders) {
    try {
      const res = await fetch(`${API_BASE}/empresa/clear-cfdis`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
        body: JSON.stringify({ empresaId }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok: boolean;
        error?: string;
        removed?: number;
        state?: FiscalDatabaseState;
      } | null;
      if (!res.ok || !data) return { ok: false, error: data?.error };
      return data;
    } catch {
      return { ok: false };
    }
  }

  async syncAspelOnBackend(empresaId: string, actor?: BackendActorHeaders) {
    try {
      const res = await fetch(`${API_BASE}/aspel/sync`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
        body: JSON.stringify({ empresaId }),
      });
      if (!res.ok) return { ok: false };
      const data = (await res.json()) as {
        ok: boolean;
        linkedCount?: number;
        state?: FiscalDatabaseState;
      };
      return data;
    } catch {
      return { ok: false };
    }
  }

  async uploadDocumentoPdf(
    payload: {
      empresaId: string;
      tipo: TipoDocumentoFiscal;
      pdfFile: File;
    },
    actor?: BackendActorHeaders,
  ) {
    try {
      const lowerName = payload.pdfFile.name.toLowerCase().trim();
      if (!lowerName.endsWith('.pdf')) {
        return {
          ok: false,
          error: 'Únicamente se admiten archivos con extensión .pdf.',
        };
      }
      if (payload.pdfFile.size < 64 || payload.pdfFile.size > 12 * 1024 * 1024) {
        return {
          ok: false,
          error: 'El archivo PDF está vacío o excede el tamaño máximo permitido (12 MB).',
        };
      }

      const buf = await payload.pdfFile.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isPdfMagic =
        bytes.byteLength >= 5 &&
        bytes[0] === 0x25 && // %
        bytes[1] === 0x50 && // P
        bytes[2] === 0x44 && // D
        bytes[3] === 0x46 && // F
        bytes[4] === 0x2d;   // -

      if (!isPdfMagic) {
        return {
          ok: false,
          error:
            'Archivo rechazado por seguridad: el contenido binario no corresponde a un PDF real (%PDF-).',
        };
      }

      const pdfBase64 = bytesToBase64(bytes);
      const res = await fetch(`${API_BASE}/documentos/upload-pdf`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildHeaders(actor),
        body: JSON.stringify({
          empresaId: payload.empresaId,
          tipo: payload.tipo,
          fileName: payload.pdfFile.name,
          pdfBase64,
        }),
      });

      const data = (await res.json()) as {
        ok: boolean;
        pdfUrl?: string;
        fileName?: string;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.pdfUrl) {
        return {
          ok: false,
          error: data.error || 'No fue posible validar y resguardar el archivo PDF.',
        };
      }

      return {
        ok: true,
        pdfUrl: data.pdfUrl,
        fileName: data.fileName || payload.pdfFile.name,
      };
    } catch {
      return {
        ok: false,
        error: 'Error de conexión al validar el archivo PDF con el servidor.',
      };
    }
  }
}

export const fiscalRepository: FiscalDataRepository = new HybridBackendFiscalRepository();
