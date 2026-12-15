import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FiscalDatabaseState } from '../../src/types/fiscal';
import { createInitialSeed } from '../../src/data/mockSeed';
import { safeJsonParse, stripSensitiveSecrets } from '../../src/utils/security';
import { queueStatePush, registerHydrateHooks } from './supabaseSync';

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const DB_FILE_PATH = path.join(DATA_DIR, 'fiscal_db.json');
const HEDMA_ID = 'emp-hedma';

export function createCleanInitialState(): FiscalDatabaseState {
  // Arranque LIMPIO para producción: solo la empresa real y su usuario titular.
  // Nunca se cargan CFDIs, descargas, e.firmas, documentos ni listas 69-B de demostración.
  const nowIso = new Date().toISOString();
  const demo = createInitialSeed();

  return {
    fecha_corte_sat: '',
    empresas: [
      {
        id: HEDMA_ID,
        rfc: 'HTE1107133B3',
        razon_social: 'HEDMA TECNOCONTROL',
        regimen: '601',
        regimen_descripcion: 'General de Ley Personas Morales',
        tipo_persona: 'moral',
        favorita: true,
        ultimo_acceso: nowIso,
        codigo_postal: '',
      },
    ],
    usuarios: [
      {
        id: 'usr-nayra-hedma',
        usuario_id: 'usr-nayra-mendoza',
        empresa_id: HEDMA_ID,
        nombre: 'Nayra Gutiérrez Alvarado',
        correo: 'contabilidad@tecnocontrol.com.mx',
        rol: 'propietario',
        invitado_por: 'Sistema',
        invitado_en: nowIso,
        aceptado_en: nowIso,
      },
    ],
    efirmas: [],
    descargas: [],
    cfdis: [],
    relaciones: [],
    pagos: [],
    conceptos: [],
    ajustes: [],
    totales_sat: [],
    documentos: [],
    // Solo configuración (definiciones de indicadores/grupos), no datos fiscales
    indicadores_custom: demo.indicadores_custom.filter((i) => i.empresa_id === 'global'),
    grupos_indicadores: demo.grupos_indicadores,
    notificaciones: [],
    bitacora: [],
    contable_logs: [],
    aspel_configs: [],
    consumos: [],
    lista_efos: [],
  };
}

/** Ya no se renombran ni se eliminan usuarios automáticamente al cargar la base. */
function normalizeSingleNayraProfile(state: FiscalDatabaseState): FiscalDatabaseState {
  return state;
}

export interface BackendStorageAdapter {
  readonly driverName: 'node-file-storage' | 'supabase-postgres';
  loadState(): FiscalDatabaseState;
  saveState(state: FiscalDatabaseState): FiscalDatabaseState;
  resetState(): FiscalDatabaseState;
  getStorageStats(): {
    driver: string;
    dbPath: string;
    fileSizeBytes: number;
    lastModified: string;
    totalCfdis: number;
    totalEmpresas: number;
  };
}

class NodeFileStorageAdapter implements BackendStorageAdapter {
  readonly driverName = 'node-file-storage' as const;
  private cache: FiscalDatabaseState | null = null;

  private ensureDataDir(): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  loadState(): FiscalDatabaseState {
    this.ensureDataDir();
    if (this.cache) {
      return this.cache;
    }

    if (!fs.existsSync(DB_FILE_PATH)) {
      const clean = createCleanInitialState();
      return this.saveState(clean);
    }

    try {
      const st = fs.statSync(DB_FILE_PATH);
      if (st.size === 0) {
        const clean = createCleanInitialState();
        return this.saveState(clean);
      }
      const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const parsed = safeJsonParse<FiscalDatabaseState>(raw);
      if (!parsed || !Array.isArray(parsed.empresas)) {
        throw new Error('Estructura de fiscal_db.json corrupta o inválida.');
      }
      const normalized = normalizeSingleNayraProfile(parsed);
      this.cache = normalized;
      return normalized;
    } catch (err) {
      if (this.cache) {
        return this.cache;
      }
      throw err;
    }
  }

  saveState(state: FiscalDatabaseState): FiscalDatabaseState {
    this.ensureDataDir();
    // Jamás persistir llaves privadas ni contraseñas en la base de datos general
    const sanitized = stripSensitiveSecrets(normalizeSingleNayraProfile(state));
    const uniqueSuffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
    const tmpPath = `${DB_FILE_PATH}.${uniqueSuffix}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(sanitized, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    try {
      fs.renameSync(tmpPath, DB_FILE_PATH);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
    this.cache = sanitized;
    queueStatePush(sanitized);
    return sanitized;
  }

  /** Reemplaza el archivo local con lo descargado de Supabase (sin volver a subirlo). */
  replaceFromRemote(state: FiscalDatabaseState): void {
    this.ensureDataDir();
    const base = createCleanInitialState();
    const merged = { ...base, ...state } as FiscalDatabaseState;
    const tmpPath = `${DB_FILE_PATH}.${process.pid}.${Date.now()}.remote.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpPath, DB_FILE_PATH);
    this.cache = null;
  }

  clearCache(): void {
    this.cache = null;
  }

  resetState(): FiscalDatabaseState {
    const clean = createCleanInitialState();
    return this.saveState(clean);
  }

  getStorageStats() {
    const state = this.loadState();
    let fileSizeBytes = 0;
    let lastModified = new Date().toISOString();
    try {
      if (fs.existsSync(DB_FILE_PATH)) {
        const st = fs.statSync(DB_FILE_PATH);
        fileSizeBytes = st.size;
        lastModified = st.mtime.toISOString();
      }
    } catch {
      // ignore stat errors
    }

    return {
      driver: this.driverName,
      dbPath: 'almacenamiento-servidor',
      fileSizeBytes,
      lastModified,
      totalCfdis: state.cfdis.length,
      totalEmpresas: state.empresas.length,
    };
  }
}

const nodeFileAdapter = new NodeFileStorageAdapter();
export const backendStorage: BackendStorageAdapter = nodeFileAdapter;

registerHydrateHooks({
  replaceLocalState: (state) => nodeFileAdapter.replaceFromRemote(state as FiscalDatabaseState),
  loadLocalState: () => nodeFileAdapter.loadState(),
  resetCaches: () => {
    nodeFileAdapter.clearCache();
    resetSecurityCaches.forEach((fn) => fn());
  },
});

/** Otros módulos (auth) registran aquí cómo limpiar sus cachés tras la descarga inicial. */
export const resetSecurityCaches: Array<() => void> = [];
