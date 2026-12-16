import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Respaldo y fuente de verdad en Supabase (esquema `fiscal`, aislado del Portal).
 *
 * Los módulos del servidor siguen leyendo archivos locales en server/data (rápido y síncrono),
 * pero:
 *  - Al arrancar, se DESCARGA todo desde Supabase a server/data (si Supabase ya tiene datos).
 *    Si Supabase está vacío, se SUBE lo que haya localmente (migración inicial).
 *  - Cada guardado local se replica a Supabase en segundo plano.
 *
 * Variables de entorno (solo en la PC servidor, NUNCA en el navegador):
 *   SUPABASE_FISCAL_URL          https://xxxx.supabase.co
 *   SUPABASE_FISCAL_SERVICE_KEY  service_role / secret key
 * Sin ellas, la plataforma funciona solo con archivos locales como antes.
 */

import { DATA_DIR, IS_SERVERLESS } from '../runtime';
const URL_BASE = String(process.env.SUPABASE_FISCAL_URL || '').trim().replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_FISCAL_SERVICE_KEY || '').trim();

export const SECURITY_KEYS = {
  auth_users: 'auth_users.json',
  sessions: 'sessions.json',
  lockouts: 'lockouts.json',
  vault: 'vault.enc.json',
} as const;
export type SecurityKey = keyof typeof SECURITY_KEYS;

export function isRemoteEnabled(): boolean {
  return Boolean(URL_BASE && SERVICE_KEY);
}

function log(msg: string): void {
  // eslint-disable-next-line no-console
  console.log(`[Fiscal Supabase] ${msg}`);
}

async function rest(
  method: string,
  table: string,
  query = '',
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<unknown> {
  const res = await fetch(`${URL_BASE}/rest/v1/${table}${query ? `?${query}` : ''}`, {
    method,
    headers: {
      apikey: SERVICE_KEY,
      // Las llaves nuevas (sb_secret_...) no son JWT: solo van en "apikey"
      ...(SERVICE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SERVICE_KEY}` } : {}),
      'Accept-Profile': 'fiscal',
      'Content-Profile': 'fiscal',
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`${method} ${table} → HTTP ${res.status} ${txt.slice(0, 300)}`);
  }
  if (res.status === 204) return null;
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}

async function upsert(table: string, rows: unknown[], conflict: string): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    await rest('POST', table, `on_conflict=${conflict}`, rows.slice(i, i + 500), {
      Prefer: 'resolution=merge-duplicates,return=minimal',
    });
  }
}

function inList(values: string[]): string {
  return `(${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')})`;
}

async function selectAll<T>(table: string, select: string, order: string): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = (await rest('GET', table, `select=${select}&order=${order}&limit=1000&offset=${offset}`)) as T[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cola de escrituras: se ejecutan en orden y nunca bloquean la respuesta al usuario
// ---------------------------------------------------------------------------
let queue: Promise<void> = Promise.resolve();
let pendingError: string | null = null;
function enqueue(label: string, job: () => Promise<void>): void {
  queue = queue.then(job).catch((err) => {
    pendingError = `Error al guardar ${label}: ${(err as Error).message}`;
    log(pendingError);
  });
}

// ---------------------------------------------------------------------------
// Versiones: cada guardado deja una marca en fiscal.seguridad. En Vercel puede haber varias
// copias del servidor a la vez; antes de atender, cada una compara la marca y, si otra copia
// guardó algo, vuelve a descargar solo lo que cambió (estado fiscal o seguridad).
// ---------------------------------------------------------------------------
type VersionKind = 'estado' | 'seguridad';
let knownVer: Record<VersionKind, string> = { estado: '', seguridad: '' };

async function readVersions(): Promise<Record<VersionKind, string>> {
  const rows = (await rest(
    'GET',
    'seguridad',
    `select=clave,valor&clave=in.${encodeURIComponent('(__ver_estado,__ver_seguridad)')}`,
  )) as Array<{ clave: string; valor: unknown }>;
  const out: Record<VersionKind, string> = { estado: '', seguridad: '' };
  for (const r of rows) {
    if (r.clave === '__ver_estado') out.estado = String(r.valor ?? '');
    if (r.clave === '__ver_seguridad') out.seguridad = String(r.valor ?? '');
  }
  return out;
}

async function bumpVersion(kind: VersionKind): Promise<void> {
  const token = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
  await upsert('seguridad', [{ clave: `__ver_${kind}`, valor: token, actualizado: new Date().toISOString() }], 'clave');
  knownVer[kind] = token;
}

// ---------------------------------------------------------------------------
// Estado fiscal (fiscal.registros + fiscal.config)
// ---------------------------------------------------------------------------
type AnyState = Record<string, unknown>;

function itemKeys(coleccion: string, items: unknown[]): string[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const o = (it || {}) as Record<string, unknown>;
    let base: string;
    if (coleccion === 'cfdis' && typeof o.uuid === 'string') base = o.uuid;
    else if (typeof o.id === 'string' && o.id) base = o.id;
    else base = `h:${crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex')}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}#${n}`;
  });
}

/** Lo último que quedó guardado en Supabase: coleccion → (id → json) y config clave → json */
let pushedRows = new Map<string, Map<string, string>>();
let pushedConfig = new Map<string, string>();

function splitState(state: AnyState): {
  rows: Map<string, Map<string, { json: string; empresa_id: string | null; datos: unknown }>>;
  config: Map<string, unknown>;
} {
  const rows = new Map<string, Map<string, { json: string; empresa_id: string | null; datos: unknown }>>();
  const config = new Map<string, unknown>();
  for (const [coleccion, value] of Object.entries(state)) {
    const isObjArray =
      Array.isArray(value) && value.every((v) => v !== null && typeof v === 'object' && !Array.isArray(v));
    if (!isObjArray) {
      config.set(coleccion, value);
      continue;
    }
    const items = value as unknown[];
    const keys = itemKeys(coleccion, items);
    const m = new Map<string, { json: string; empresa_id: string | null; datos: unknown }>();
    items.forEach((it, i) => {
      const o = it as Record<string, unknown>;
      m.set(keys[i], {
        json: JSON.stringify(it),
        empresa_id: typeof o.empresa_id === 'string' ? o.empresa_id : null,
        datos: it,
      });
    });
    rows.set(coleccion, m);
    config.set(`orden:${coleccion}`, keys);
  }
  return { rows, config };
}

async function pushStateDiff(state: AnyState): Promise<void> {
  const { rows, config } = splitState(state);
  const nextPushed = new Map<string, Map<string, string>>();

  let huboCambios = false;
  const colecciones = new Set([...rows.keys(), ...pushedRows.keys()]);
  for (const coleccion of colecciones) {
    const now = rows.get(coleccion) || new Map();
    const before = pushedRows.get(coleccion) || new Map<string, string>();
    const changed: unknown[] = [];
    for (const [id, r] of now) {
      if (before.get(id) !== r.json) {
        changed.push({ coleccion, id, empresa_id: r.empresa_id, datos: r.datos, actualizado: new Date().toISOString() });
      }
    }
    const removed = [...before.keys()].filter((id) => !now.has(id));
    if (changed.length || removed.length) huboCambios = true;
    if (changed.length) await upsert('registros', changed, 'coleccion,id');
    for (let i = 0; i < removed.length; i += 100) {
      await rest(
        'DELETE',
        'registros',
        `coleccion=eq.${encodeURIComponent(coleccion)}&id=in.${encodeURIComponent(inList(removed.slice(i, i + 100)))}`,
      );
    }
    nextPushed.set(coleccion, new Map([...now].map(([id, r]) => [id, r.json])));
  }

  const cfgChanged: unknown[] = [];
  const nextConfig = new Map<string, string>();
  for (const [clave, valor] of config) {
    const json = JSON.stringify(valor);
    nextConfig.set(clave, json);
    if (pushedConfig.get(clave) !== json) {
      cfgChanged.push({ clave, valor, actualizado: new Date().toISOString() });
    }
  }
  if (cfgChanged.length) await upsert('config', cfgChanged, 'clave');

  pushedRows = nextPushed;
  pushedConfig = nextConfig;
  if (huboCambios || cfgChanged.length) await bumpVersion('estado');
}

export function queueStatePush(state: unknown): void {
  if (!isRemoteEnabled() || !hydrated) return;
  const snapshot = JSON.parse(JSON.stringify(state)) as AnyState;
  enqueue('estado fiscal', () => pushStateDiff(snapshot));
}

async function pullState(): Promise<AnyState | null> {
  const regs = await selectAll<{ coleccion: string; id: string; datos: unknown }>(
    'registros',
    'coleccion,id,datos',
    'coleccion.asc,id.asc',
  );
  const cfg = await selectAll<{ clave: string; valor: unknown }>('config', 'clave,valor', 'clave.asc');
  if (regs.length === 0 && cfg.length === 0) return null;

  const byCol = new Map<string, Map<string, unknown>>();
  for (const r of regs) {
    if (!byCol.has(r.coleccion)) byCol.set(r.coleccion, new Map());
    byCol.get(r.coleccion)!.set(r.id, r.datos);
  }
  const state: AnyState = {};
  const cfgMap = new Map(cfg.map((c) => [c.clave, c.valor]));
  for (const [clave, valor] of cfgMap) {
    if (!clave.startsWith('orden:')) state[clave] = valor;
  }
  const colecciones = new Set([
    ...byCol.keys(),
    ...[...cfgMap.keys()].filter((k) => k.startsWith('orden:')).map((k) => k.slice(6)),
  ]);
  for (const coleccion of colecciones) {
    const items = byCol.get(coleccion) || new Map<string, unknown>();
    const orden = (cfgMap.get(`orden:${coleccion}`) as string[] | undefined) || [];
    const used = new Set<string>();
    const list: unknown[] = [];
    for (const id of orden) {
      if (items.has(id)) {
        list.push(items.get(id));
        used.add(id);
      }
    }
    for (const [id, v] of items) if (!used.has(id)) list.push(v);
    state[coleccion] = list;
  }

  // Lo descargado es lo que ya está en Supabase
  const split = splitState(state);
  pushedRows = new Map([...split.rows].map(([c, m]) => [c, new Map([...m].map(([id, r]) => [id, r.json]))]));
  pushedConfig = new Map([...split.config].map(([k, v]) => [k, JSON.stringify(v)]));
  return state;
}

// ---------------------------------------------------------------------------
// Seguridad (usuarios, sesiones, bloqueos, bóveda cifrada) → fiscal.seguridad
// La llave maestra de la bóveda NO se sube: se queda solo en la PC servidor.
// ---------------------------------------------------------------------------
const securityTimers = new Map<SecurityKey, ReturnType<typeof setTimeout>>();

const securityJobs = new Map<SecurityKey, () => void>();

export function queueSecurityPush(clave: SecurityKey, valor: unknown): void {
  if (!isRemoteEnabled() || !hydrated) return;
  const snapshot = JSON.parse(JSON.stringify(valor ?? null));
  const prev = securityTimers.get(clave);
  if (prev) clearTimeout(prev);
  const job = () => {
    securityTimers.delete(clave);
    securityJobs.delete(clave);
    enqueue(`seguridad:${clave}`, async () => {
      await upsert('seguridad', [{ clave, valor: snapshot, actualizado: new Date().toISOString() }], 'clave');
      await bumpVersion('seguridad');
    });
  };
  if (IS_SERVERLESS) {
    // En Vercel no se puede esperar: se guarda antes de responder
    job();
    return;
  }
  securityJobs.set(clave, job);
  // Agrupa escrituras seguidas (p. ej. sesiones) en una sola cada 1.5 s
  securityTimers.set(
    clave,
    setTimeout(job, 1500),
  );
}

function writeLocalJson(file: string, data: unknown): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const target = path.join(DATA_DIR, file);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, target);
}

function readLocalJson(file: string): unknown {
  const target = path.join(DATA_DIR, file);
  if (!fs.existsSync(target)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(target, 'utf-8'));
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// XML originales → fiscal.cfdi_xml
// ---------------------------------------------------------------------------
export function queueXmlPush(empresaId: string, uuid: string, xml: string): void {
  if (!isRemoteEnabled() || !hydrated) return;
  enqueue(`xml ${uuid}`, () => upsert('cfdi_xml', [{ empresa_id: empresaId, uuid, xml }], 'empresa_id,uuid'));
}

export function queueXmlDeleteEmpresa(empresaId: string): void {
  if (!isRemoteEnabled() || !hydrated) return;
  enqueue(`xml empresa ${empresaId}`, async () => {
    await rest('DELETE', 'cfdi_xml', `empresa_id=eq.${encodeURIComponent(empresaId)}`);
  });
}

export async function fetchRemoteXml(empresaId: string, uuid: string): Promise<string | null> {
  if (!isRemoteEnabled()) return null;
  try {
    const rows = (await rest(
      'GET',
      'cfdi_xml',
      `select=xml&empresa_id=eq.${encodeURIComponent(empresaId)}&uuid=eq.${encodeURIComponent(uuid)}&limit=1`,
    )) as Array<{ xml: string }>;
    return rows[0]?.xml ?? null;
  } catch (err) {
    log(`No se pudo leer el XML ${uuid}: ${(err as Error).message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// PDFs de documentos fiscales → fiscal.documentos_pdf
// ---------------------------------------------------------------------------
export function queueDocPush(id: string, empresaId: string, tipo: string, pdfBase64: string): void {
  if (!isRemoteEnabled() || !hydrated) return;
  enqueue(`pdf ${id}`, () =>
    upsert(
      'documentos_pdf',
      [{ id, empresa_id: empresaId, tipo, pdf_base64: pdfBase64, actualizado: new Date().toISOString() }],
      'id',
    ),
  );
}

export async function fetchRemoteDoc(id: string): Promise<string | null> {
  if (!isRemoteEnabled()) return null;
  try {
    const rows = (await rest(
      'GET',
      'documentos_pdf',
      `select=pdf_base64&id=eq.${encodeURIComponent(id)}&limit=1`,
    )) as Array<{ pdf_base64: string }>;
    return rows[0]?.pdf_base64 ?? null;
  } catch (err) {
    log(`No se pudo leer el PDF ${id}: ${(err as Error).message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Arranque: sincronización inicial (una sola vez, antes de atender peticiones)
// ---------------------------------------------------------------------------
let hydrated = false;
let readyPromise: Promise<void> | null = null;

export interface HydrateHooks {
  /** Escribe el estado descargado en el archivo local (sin volver a subirlo) */
  replaceLocalState(state: unknown): void;
  /** Estado local actual (para la migración inicial si Supabase está vacío) */
  loadLocalState(): unknown;
  /** Borra cachés en memoria tras reemplazar archivos */
  resetCaches(): void;
}

let hooks: HydrateHooks | null = null;
export function registerHydrateHooks(h: HydrateHooks): void {
  hooks = h;
}

async function hydrate(): Promise<void> {
  if (!isRemoteEnabled()) {
    if (IS_SERVERLESS) {
      throw new Error('faltan las variables SUPABASE_FISCAL_URL y SUPABASE_FISCAL_SERVICE_KEY en Vercel.');
    }
    log('Sin SUPABASE_FISCAL_URL / SUPABASE_FISCAL_SERVICE_KEY: se usan solo archivos locales.');
    hydrated = true;
    return;
  }
  if (!hooks) throw new Error('Hooks de almacenamiento no registrados.');

  // Marcas de versión ANTES de descargar: si alguien guarda durante la descarga, se detecta después
  const versiones = await readVersions();

  // 1) Seguridad
  const seg = await selectAll<{ clave: string; valor: unknown }>('seguridad', 'clave,valor', 'clave.asc');
  const segMap = new Map(seg.map((s) => [s.clave, s.valor]));
  const toUpload: Array<{ clave: string; valor: unknown }> = [];
  for (const [clave, file] of Object.entries(SECURITY_KEYS)) {
    if (segMap.has(clave)) {
      writeLocalJson(file, segMap.get(clave));
    } else {
      const local = readLocalJson(file);
      if (local !== undefined) toUpload.push({ clave, valor: local });
    }
  }
  if (toUpload.length) {
    await upsert(
      'seguridad',
      toUpload.map((r) => ({ ...r, actualizado: new Date().toISOString() })),
      'clave',
    );
  }

  // 2) Estado fiscal
  const remote = await pullState();
  if (remote) {
    hooks.replaceLocalState(remote);
    log(`Datos descargados de Supabase (${Array.isArray(remote.cfdis) ? remote.cfdis.length : 0} CFDI).`);
  } else {
    const local = hooks.loadLocalState() as AnyState;
    await pushStateDiff(local);
    log('Supabase estaba vacío: se subió el estado local (migración inicial).');
  }

  // 3) XML originales locales que aún no estén en Supabase
  const xmlRoot = path.join(DATA_DIR, 'xml');
  if (fs.existsSync(xmlRoot)) {
    const existentes = new Set(
      (await selectAll<{ empresa_id: string; uuid: string }>('cfdi_xml', 'empresa_id,uuid', 'empresa_id.asc,uuid.asc')).map(
        (r) => `${r.empresa_id}/${r.uuid}`,
      ),
    );
    for (const empresaId of fs.readdirSync(xmlRoot)) {
      const dir = path.join(xmlRoot, empresaId);
      if (!fs.statSync(dir).isDirectory()) continue;
      const rows: unknown[] = [];
      for (const f of fs.readdirSync(dir)) {
        if (!f.toLowerCase().endsWith('.xml')) continue;
        const uuid = f.slice(0, -4).toUpperCase();
        if (existentes.has(`${empresaId}/${uuid}`)) continue;
        rows.push({ empresa_id: empresaId, uuid, xml: fs.readFileSync(path.join(dir, f), 'utf-8') });
      }
      if (rows.length) await upsert('cfdi_xml', rows, 'empresa_id,uuid');
    }
  }

  hooks.resetCaches();
  knownVer = versiones;
  hydrated = true;
  log('Conectado a Supabase (esquema fiscal).');
}

async function pullSecurityToLocal(): Promise<void> {
  const seg = await selectAll<{ clave: string; valor: unknown }>('seguridad', 'clave,valor', 'clave.asc');
  const segMap = new Map(seg.map((r) => [r.clave, r.valor]));
  for (const [clave, file] of Object.entries(SECURITY_KEYS)) {
    if (segMap.has(clave)) writeLocalJson(file, segMap.get(clave));
  }
}

/**
 * Vercel: antes de atender, si otra copia del servidor guardó algo, se descarga lo nuevo.
 * Si hay otras peticiones en curso en esta misma copia no se recarga (para no pisar sus cambios
 * a medio guardar); la siguiente petición lo hará.
 */
export async function syncBeforeRequest(otrasEnCurso: boolean): Promise<void> {
  if (!IS_SERVERLESS || !isRemoteEnabled() || !hydrated || !hooks || otrasEnCurso) return;
  await queue;
  const v = await readVersions();
  let recargado = false;
  if (v.seguridad !== knownVer.seguridad) {
    await pullSecurityToLocal();
    recargado = true;
  }
  if (v.estado !== knownVer.estado) {
    const remote = await pullState();
    if (remote) hooks.replaceLocalState(remote);
    recargado = true;
  }
  if (recargado) hooks.resetCaches();
  knownVer = v;
}

/**
 * Manda a Supabase todo lo pendiente y espera a que termine. En Vercel se llama antes de
 * responder, porque al terminar la petición el proceso se congela. Devuelve el error, si hubo.
 */
export async function flushRemote(): Promise<string | null> {
  for (const [clave, job] of [...securityJobs.entries()]) {
    const t = securityTimers.get(clave);
    if (t) clearTimeout(t);
    job();
  }
  await queue;
  const err = pendingError;
  pendingError = null;
  return err;
}

/** Se espera en cada petición /api/*; la primera dispara la sincronización inicial. */
export function remoteReady(): Promise<void> {
  if (!readyPromise) {
    readyPromise = hydrate().catch((err) => {
      readyPromise = null; // se reintenta en la siguiente petición
      throw new Error(`No fue posible conectar con Supabase: ${(err as Error).message}`);
    });
  }
  return readyPromise;
}

export function remoteStatus(): { enabled: boolean; hydrated: boolean } {
  return { enabled: isRemoteEnabled(), hydrated };
}
