import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FiscalDatabaseState, TipoDocumentoFiscal } from '../src/types/fiscal';
import { daysUntil } from '../src/utils/format';
import { safeJsonParse, sanitizeFileName } from '../src/utils/security';
import {
  evaluateIndicadores,
  getCedulaIsrPeriodo,
  getCedulaIvaPeriodo,
  getIndicadoresFinancieros,
  getResumenMensual,
  getVisorSatAuditoria,
} from '../src/services/fiscalCalculations';
import { backendStorage } from './storage/fileDatabase';
import {
  clearEfirmaVault,
  getPublicVaultStatus,
  inspectAndValidateEfirma,
  purgarPasswordsGuardadas,
} from './crypto/efirmaVault';
import { AREA_POR_ROL, USUARIOS_INICIALES, aplicarUsuariosIniciales, upsertMembresia } from './auth/usuariosIniciales';
import { getPpdPendientesCobro } from '../src/services/fiscalCalculations';
import {
  buildSatAuthSoapEnvelope,
  importCfdiBatchOnServer,
} from './sat/satWebService';
import { syncAspelPendingOnServer } from './contable/aspelSaeConnector';
import { deleteEmpresaXmls, parseXmlBatchOnServer, readOriginalXmlAsync, storeOriginalXml } from './sat/xmlImport';
import { fetchRemoteDoc, queueDocPush, remoteReady } from './storage/supabaseSync';
import { DATA_DIR, IS_SERVERLESS } from './runtime';
import { consultarEstatusLote, descargarLista69b, parseLista69b } from './sat/satPublico';
import {
  type AccionControlPago,
  type ArchivoEntrante,
  aplicarAccion,
  asignarProyecto,
  buscarComprobante,
  validarArchivos,
} from './pagos/controlPagos';
import {
  INITIAL_ADMIN_EMAIL,
  aplicarPasswordInicialComun,
  authenticateCredentials,
  changeUserPassword,
  desactivarCuentaUsuario,
  restablecerPasswordUsuario,
  upsertCuentaUsuario,
  clearSessionCookie,
  extractSessionToken,
  getAuthenticatedSession,
  revokeSessionFromRequest,
  setSessionCookie,
} from './auth/authService';
import {
  applyBackendSecurityHeaders,
  checkRateLimit,
  inspectPayloadForThreats,
} from './security/apiFirewall';
import {
  filterStateForUser,
  getAuthorizedEmpresaRoles,
  mergeScopedStateUpdate,
  resolveAuthorizedTargetEmpresa,
} from './security/tenantAccess';

const MAX_BATCH_BODY_BYTES = 18 * 1024 * 1024; // 18 MB únicamente para lotes grandes de XMLs/estado
const MAX_AUTH_BODY_BYTES = 16 * 1024; // 16 KB máximo en endpoints de autenticación
const MAX_EFIRMA_BODY_BYTES = 6 * 1024 * 1024; // 6 MB máximo para carga de .cer/.key
const MAX_PDF_UPLOAD_BODY_BYTES = 16 * 1024 * 1024; // ~12 MB PDF en Base64
const MAX_DEFAULT_BODY_BYTES = 256 * 1024; // 256 KB para el resto de operaciones JSON
const SAFE_EMPRESA_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_PERIODO_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const VALID_DOC_TIPOS = new Set<TipoDocumentoFiscal>(['constancia', 'opinion_sat', 'opinion_imss']);
const DOCS_STORAGE_DIR = path.join(DATA_DIR, 'docs');

const CONFIGURED_ALLOWED_ORIGINS = new Set(
  String(process.env.FISCAL_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);

class PayloadTooLargeError extends Error {
  readonly statusCode = 413;
  constructor(maxBytes: number) {
    const label =
      maxBytes >= 1024 * 1024
        ? `${Math.round(maxBytes / (1024 * 1024))} MB`
        : `${Math.round(maxBytes / 1024)} KB`;
    super(`El tamaño de la solicitud excede el límite permitido (${label}).`);
  }
}

function isAuthorizedOrigin(req: IncomingMessage, reqOrigin: string): boolean {
  if (!reqOrigin) return true;
  try {
    const parsedOrigin = new URL(reqOrigin);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
      return false;
    }
    const reqHost = String(req.headers.host || '').trim().toLowerCase();
    if (reqHost && parsedOrigin.host.toLowerCase() === reqHost) {
      return true;
    }
    return CONFIGURED_ALLOWED_ORIGINS.has(parsedOrigin.origin.toLowerCase());
  } catch {
    return false;
  }
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  applyBackendSecurityHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function readRequestBody(
  req: IncomingMessage,
  maxBytes = MAX_DEFAULT_BODY_BYTES,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const contentLen = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      req.resume();
      reject(new PayloadTooLargeError(maxBytes));
      return;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let failed = false;
    req.on('data', (chunk: Buffer) => {
      if (failed) return;
      total += chunk.length;
      if (total > maxBytes) {
        failed = true;
        req.resume();
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      const buf = Buffer.concat(chunks);
      // El navegador comprime los envíos grandes (gzip) para caber en el límite de Vercel
      if (String(req.headers['content-encoding'] || '').trim().toLowerCase() === 'gzip') {
        try {
          resolve(zlib.gunzipSync(buf, { maxOutputLength: maxBytes }).toString('utf-8'));
        } catch {
          reject(new PayloadTooLargeError(maxBytes));
        }
        return;
      }
      resolve(buf.toString('utf-8'));
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

function readRequestedEmpresaId(
  req: IncomingMessage,
  explicit?: string | null,
): { ok: true; empresaId: string } | { ok: false; error: string } {
  const rawHeader = typeof req.headers['x-fiscal-empresa'] === 'string' ? req.headers['x-fiscal-empresa'] : '';
  const candidate = String(explicit ?? rawHeader ?? '').trim();
  if (!candidate) {
    return { ok: true, empresaId: '' };
  }
  if (!SAFE_EMPRESA_ID_RE.test(candidate)) {
    return { ok: false, error: 'Identificador de empresa con formato inválido.' };
  }
  return { ok: true, empresaId: candidate };
}

// -------------------------------------------------------------------------
// Rol efectivo: la interfaz usa el rol más alto que la persona tenga en sus empresas
// (así un cambio de rol hecho en Usuarios se refleja al volver a entrar).
// -------------------------------------------------------------------------
const PESO_ROL: Record<string, number> = { consulta: 1, pagos: 2, contador: 3, propietario: 4 };
function conRolEfectivo<T extends { correo: string; rol: string }>(user: T): T {
  try {
    const roles = [...getAuthorizedEmpresaRoles(backendStorage.loadState(), user.correo).values()];
    if (roles.length === 0) return user;
    const mejor = roles.sort((a, b) => (PESO_ROL[b] || 0) - (PESO_ROL[a] || 0))[0];
    return { ...user, rol: mejor };
  } catch {
    return user;
  }
}

// Tareas de arranque (una sola vez): cuentas iniciales y migración de la bóveda
let arranqueHecho = false;
function tareasDeArranque(): void {
  if (arranqueHecho) return;
  arranqueHecho = true;
  try {
    const state = backendStorage.loadState();
    const r = aplicarUsuariosIniciales(state);
    if (r.cambios) backendStorage.saveState(r.state);
    // Primer acceso con la contraseña inicial común (FISCAL_PASSWORD_INICIAL) y cambio obligatorio
    const n = aplicarPasswordInicialComun([INITIAL_ADMIN_EMAIL, ...USUARIOS_INICIALES.map((u) => u.correo)]);
    if (n > 0) console.warn(`[Usuarios] ${n} cuenta(s) quedaron con la contraseña inicial y cambio obligatorio.`);
  } catch (err) {
    console.warn(`[Usuarios] No se pudieron crear las cuentas iniciales: ${(err as Error).message}`);
  }
  try {
    const n = purgarPasswordsGuardadas();
    if (n > 0) console.warn(`[e.firma] Se eliminó la contraseña guardada de ${n} e.firma(s); ahora se pide en cada uso.`);
  } catch {
    // ignorar
  }
}

// API de consulta para el Portal Tecnocontrol (solo por UUID exacto; nunca listados)
const PORTAL_API_KEY = String(process.env.FISCAL_PORTAL_API_KEY || '').trim();
function llavePortalValida(req: IncomingMessage): boolean {
  const k = typeof req.headers['x-portal-key'] === 'string' ? req.headers['x-portal-key'].trim() : '';
  if (!PORTAL_API_KEY || PORTAL_API_KEY.length < 24 || k.length !== PORTAL_API_KEY.length) return false;
  return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(PORTAL_API_KEY));
}

export async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const rawUrl = req.url || '';
  if (!rawUrl.startsWith('/api/')) {
    return false;
  }

  const parsedUrl = new URL(rawUrl, 'http://127.0.0.1:3000');
  const pathname = parsedUrl.pathname;
  const method = (req.method || 'GET').toUpperCase();

  // Primera petición: descarga/sube los datos de Supabase antes de atender nada
  try {
    await remoteReady();
    tareasDeArranque();
  } catch (err) {
    sendJson(res, 503, { ok: false, error: (err as Error).message });
    return true;
  }

  const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const originAllowed = isAuthorizedOrigin(req, reqOrigin);
  res.setHeader('Vary', 'Origin');
  if (reqOrigin && originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, x-fiscal-empresa, x-portal-key',
    );
  }

  if (method === 'OPTIONS') {
    applyBackendSecurityHeaders(res);
    res.statusCode = originAllowed ? 204 : 403;
    res.end();
    return true;
  }

  if (reqOrigin && !originAllowed) {
    sendJson(res, 403, { ok: false, error: 'Origen cruzado no autorizado por política de seguridad.' });
    return true;
  }

  // En Vercel la conexión llega desde su proxy: la IP real del usuario viene en x-real-ip (la pone Vercel)
  const vercelIp = IS_SERVERLESS && typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'].trim() : '';
  const clientIp = String(vercelIp || req.socket?.remoteAddress || '127.0.0.1');
  const rate = checkRateLimit(clientIp);
  if (!rate.allowed) {
    sendJson(res, 429, {
      ok: false,
      error: `Límite de peticiones excedido. Reintente en ${rate.retryAfterSec} segundos.`,
    });
    return true;
  }

  try {
    // 1. GET /api/health — Diagnóstico mínimo público; detalles filtrados solo con sesión válida
    if (method === 'GET' && pathname === '/api/health') {
      const healthSession = getAuthenticatedSession(req);
      if (!healthSession.authenticated || !healthSession.user) {
        sendJson(res, 200, {
          ok: true,
          status: 'online',
        });
        return true;
      }

      const fullState = backendStorage.loadState();
      const empInput = readRequestedEmpresaId(req);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      if (fullState.empresas.length === 0 && healthSession.user.rol === 'propietario') {
        const rawStats = backendStorage.getStorageStats();
        sendJson(res, 200, {
          ok: true,
          service: 'Portal Operativo Tecnocontrol',
          version: '2.2.0',
          status: 'online',
          timestamp: new Date().toISOString(),
          storage: {
            driver: rawStats.driver,
            dbPath: 'almacenamiento-servidor',
            fileSizeBytes: rawStats.fileSizeBytes,
            lastModified: rawStats.lastModified,
            totalCfdis: 0,
            totalEmpresas: 0,
          },
          vault: {
            configuredInVault: false,
            algoritmo: 'AES-256-GCM',
            kdf: 'PBKDF2-SHA512-100000',
          },
        });
        return true;
      }

      const access = resolveAuthorizedTargetEmpresa(
        fullState,
        healthSession.user,
        empInput.empresaId,
      );
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const filtered = filterStateForUser(fullState, healthSession.user);
      const rawStats = backendStorage.getStorageStats();
      const vault =
        access.rol === 'propietario'
          ? getPublicVaultStatus(access.empresaId)
          : {
            configuredInVault: false,
            algoritmo: 'AES-256-GCM',
            kdf: 'PBKDF2-SHA512-100000',
          };

      sendJson(res, 200, {
        ok: true,
        service: 'Portal Operativo Tecnocontrol',
        version: '2.2.0',
        status: 'online',
        timestamp: new Date().toISOString(),
        storage: {
          driver: rawStats.driver,
          dbPath: 'almacenamiento-servidor',
          fileSizeBytes: rawStats.fileSizeBytes,
          lastModified: rawStats.lastModified,
          totalCfdis: filtered.cfdis.length,
          totalEmpresas: filtered.empresas.length,
        },
        vault,
      });
      return true;
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const session = getAuthenticatedSession(req);
      sendJson(res, 200, {
        ok: true,
        authenticated: session.authenticated,
        user: session.user ? conRolEfectivo(session.user) : null,
        expiresAt: session.expiresAt || null,
      });
      return true;
    }

    // 1.2 POST /api/auth/login — Iniciar sesión con correo y contraseña
    if (method === 'POST' && pathname === '/api/auth/login') {
      const raw = await readRequestBody(req, MAX_AUTH_BODY_BYTES);
      const body = safeJsonParse<{
        email?: string;
        password?: string;
        rememberMe?: boolean;
      }>(raw);

      const waf = inspectPayloadForThreats([String(body?.email || '')]);
      if (!waf.safe) {
        sendJson(res, 403, { ok: false, error: waf.reason });
        return true;
      }

      const authRes = authenticateCredentials({
        email: body?.email || '',
        password: body?.password || '',
        rememberMe: Boolean(body?.rememberMe),
        clientIp,
      });

      if (!authRes.ok || !authRes.token || !authRes.user) {
        sendJson(res, authRes.statusCode, {
          ok: false,
          error: authRes.error || 'Credenciales inválidas.',
        });
        return true;
      }

      setSessionCookie(res, authRes.token, authRes.maxAgeSeconds || 28800, req);

      // Registrar inicio de sesión únicamente en una empresa perteneciente al usuario autenticado
      try {
        const state = backendStorage.loadState();
        const roleMap = getAuthorizedEmpresaRoles(state, authRes.user.correo);
        const targetEmpId = Array.from(roleMap.keys())[0];
        if (targetEmpId) {
          backendStorage.saveState({
            ...state,
            bitacora: [
              {
                id: `bit-login-${Date.now()}`,
                empresa_id: targetEmpId,
                usuario: authRes.user.nombre,
                rol: roleMap.get(targetEmpId) || authRes.user.rol,
                modulo: 'Acceso y Seguridad',
                accion: 'Inicio de sesión',
                detalle: `Acceso autorizado para ${authRes.user.correo}.`,
                fecha: new Date().toISOString(),
              },
              ...state.bitacora,
            ],
          });
        }
      } catch {
        // no bloquear login si falla escritura de bitácora
      }

      sendJson(res, 200, {
        ok: true,
        user: conRolEfectivo(authRes.user),
        expiresAt: authRes.expiresAt,
      });
      return true;
    }

    // 1.3 POST /api/auth/logout — Cerrar sesión activa
    if (method === 'POST' && pathname === '/api/auth/logout') {
      const prevSession = getAuthenticatedSession(req);
      revokeSessionFromRequest(req);
      clearSessionCookie(res, req);

      if (prevSession.authenticated && prevSession.user) {
        try {
          const state = backendStorage.loadState();
          const roleMap = getAuthorizedEmpresaRoles(state, prevSession.user.correo);
          const targetEmpId = Array.from(roleMap.keys())[0];
          if (targetEmpId) {
            backendStorage.saveState({
              ...state,
              bitacora: [
                {
                  id: `bit-logout-${Date.now()}`,
                  empresa_id: targetEmpId,
                  usuario: prevSession.user.nombre,
                  rol: roleMap.get(targetEmpId) || prevSession.user.rol,
                  modulo: 'Acceso y Seguridad',
                  accion: 'Cierre de sesión',
                  detalle: `${prevSession.user.nombre} cerró sesión en el portal.`,
                  fecha: new Date().toISOString(),
                },
                ...state.bitacora,
              ],
            });
          }
        } catch {
          // ignore
        }
      }

      sendJson(res, 200, { ok: true });
      return true;
    }

    // 1.4 GET /api/portal/cfdi?uuid=A,B,C — Consulta para el Portal Tecnocontrol con llave de API.
    //     Solo por UUID exacto (máx. 50), sin listados, para no exponer información de más.
    if (method === 'GET' && pathname === '/api/portal/cfdi') {
      if (!llavePortalValida(req)) {
        sendJson(res, 401, { ok: false, error: 'Llave de API del Portal inválida o no configurada.' });
        return true;
      }
      const uuids = String(parsedUrl.searchParams.get('uuid') || '')
        .split(',')
        .map((u) => u.trim().toUpperCase())
        .filter((u) => /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(u))
        .slice(0, 50);
      if (uuids.length === 0) {
        sendJson(res, 400, { ok: false, error: 'Indica uno o más UUID válidos en ?uuid=' });
        return true;
      }
      const state = backendStorage.loadState();
      const saldos = new Map<string, number>();
      for (const emp of state.empresas) {
        for (const p of getPpdPendientesCobro(state, emp.id)) saldos.set(p.cfdi.uuid.toUpperCase(), p.pendiente);
      }
      const porUuid = new Map(state.cfdis.map((c) => [c.uuid.toUpperCase(), c]));
      const resultados = uuids.map((u) => {
        const c = porUuid.get(u);
        if (!c) return { uuid: u, existe: false };
        return {
          uuid: u,
          existe: true,
          estatus_sat: c.estatus_sat,
          ultima_verificacion_sat: c.ultima_verificacion_sat || null,
          direccion: c.direccion === 'E' ? 'emitido' : 'recibido',
          tipo: c.tipo,
          serie: c.serie,
          folio: c.folio,
          fecha: c.fecha_fiscal,
          rfc_emisor: c.rfc_emisor,
          nombre_emisor: c.nombre_emisor,
          rfc_receptor: c.rfc_receptor,
          nombre_receptor: c.nombre_receptor,
          moneda: c.moneda,
          total: c.total,
          total_mxn: c.total_mxn,
          metodo_pago: c.metodo_pago,
          saldo_pendiente_mxn: c.metodo_pago === 'PPD' && c.direccion === 'E' ? saldos.get(u) ?? 0 : null,
          estatus_contable: c.estatus_contable || null,
        };
      });
      sendJson(res, 200, { ok: true, resultados });
      return true;
    }

    // =========================================================================
    // BARRERA DE AUTENTICACIÓN: todos los demás endpoints requieren sesión activa
    // =========================================================================
    const session = getAuthenticatedSession(req);
    if (!session.authenticated || !session.user) {
      sendJson(res, 401, {
        ok: false,
        error: 'Sesión no iniciada o expirada. Inicia sesión para continuar.',
      });
      return true;
    }

    const sessionUser = session.user;

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const raw = await readRequestBody(req, MAX_AUTH_BODY_BYTES);
      const body = safeJsonParse<{
        currentPassword?: string;
        newPassword?: string;
      }>(raw);

      const result = changeUserPassword({
        userId: sessionUser.id,
        currentPassword: body?.currentPassword || '',
        newPassword: body?.newPassword || '',
        currentToken: extractSessionToken(req),
      });

      if (!result.ok) {
        sendJson(res, result.statusCode, { ok: false, error: result.error });
        return true;
      }

      try {
        const state = backendStorage.loadState();
        const roleMap = getAuthorizedEmpresaRoles(state, sessionUser.correo);
        const targetEmpId = Array.from(roleMap.keys())[0];
        if (targetEmpId) {
          backendStorage.saveState({
            ...state,
            bitacora: [
              {
                id: `bit-pwd-${Date.now()}`,
                empresa_id: targetEmpId,
                usuario: sessionUser.nombre,
                rol: roleMap.get(targetEmpId) || sessionUser.rol,
                modulo: 'Acceso y Seguridad',
                accion: 'Cambio de contraseña',
                detalle: `Contraseña actualizada correctamente para ${sessionUser.correo}.`,
                fecha: new Date().toISOString(),
              },
              ...state.bitacora,
            ],
          });
        }
      } catch {
        // ignore
      }

      sendJson(res, 200, { ok: true });
      return true;
    }

    // 2. GET /api/state — Estado fiscal estrictamente filtrado por empresas y rol del usuario
    if (method === 'GET' && pathname === '/api/state') {
      const fullState = backendStorage.loadState();
      const scopedState = filterStateForUser(fullState, sessionUser);
      const rawStats = backendStorage.getStorageStats();
      sendJson(res, 200, {
        ok: true,
        state: scopedState,
        storage: {
          driver: rawStats.driver,
          dbPath: 'almacenamiento-servidor',
          fileSizeBytes: rawStats.fileSizeBytes,
          lastModified: rawStats.lastModified,
          totalCfdis: scopedState.cfdis.length,
          totalEmpresas: scopedState.empresas.length,
        },
      });
      return true;
    }

    // 3. PUT /api/state — Fusión aislada por empresa + RBAC estricto + bitácora append-only
    if (method === 'PUT' && pathname === '/api/state') {
      const raw = await readRequestBody(req, MAX_BATCH_BODY_BYTES);
      const body = safeJsonParse<{ state?: FiscalDatabaseState }>(raw);
      if (!body?.state || !Array.isArray(body.state.empresas)) {
        sendJson(res, 400, { ok: false, error: 'Estructura de estado fiscal inválida.' });
        return true;
      }

      const currentState = backendStorage.loadState();
      const merged = mergeScopedStateUpdate(currentState, body.state, sessionUser);
      if (!merged.ok) {
        sendJson(res, merged.statusCode, { ok: false, error: merged.error });
        return true;
      }

      const saved = backendStorage.saveState(merged.nextState);
      sendJson(res, 200, { ok: true, state: filterStateForUser(saved, sessionUser) });
      return true;
    }

    // 4. POST /api/reset — Limpiar base fiscal (únicamente propietario global)
    if (method === 'POST' && pathname === '/api/reset') {
      const currentState = backendStorage.loadState();
      const roleMap = getAuthorizedEmpresaRoles(currentState, sessionUser.correo);
      const isGlobalOwner =
        sessionUser.rol === 'propietario' &&
        (currentState.empresas.length === 0 ||
          currentState.empresas.every((e) => roleMap.get(e.id) === 'propietario'));

      if (!isGlobalOwner) {
        sendJson(res, 403, {
          ok: false,
          error:
            'Acceso denegado: solo el propietario general de todas las empresas puede restaurar la base fiscal.',
        });
        return true;
      }

      clearEfirmaVault();
      const resetFull = backendStorage.resetState();
      sendJson(res, 200, { ok: true, state: filterStateForUser(resetFull, sessionUser) });
      return true;
    }

    // 4b. POST /api/empresa/clear-cfdis — Vaciar comprobantes de UNA empresa (solo su propietario)
    if (method === 'POST' && pathname === '/api/empresa/clear-cfdis') {
      const raw = await readRequestBody(req);
      const body = safeJsonParse<{ empresaId?: string }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, ['propietario']);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      const target = access.empresaId;
      const removedUuids = new Set(state.cfdis.filter((c) => c.empresa_id === target).map((c) => c.uuid));
      const nowIso = new Date().toISOString();
      const nextState = {
        ...state,
        cfdis: state.cfdis.filter((c) => c.empresa_id !== target),
        conceptos: state.conceptos.filter((con) => !removedUuids.has(con.uuid)),
        relaciones: state.relaciones.filter((r) => r.empresa_id !== target),
        pagos: state.pagos.filter((pg) => pg.empresa_id !== target),
        ajustes: state.ajustes.filter((a) => a.empresa_id !== target),
        descargas: state.descargas.filter((d) => d.empresa_id !== target),
        bitacora: [
          {
            id: `bit-clear-${Date.now()}`,
            empresa_id: target,
            usuario: sessionUser.nombre,
            rol: 'propietario' as const,
            modulo: 'Sincronización',
            accion: 'Limpieza de comprobantes',
            detalle: `Se eliminaron ${removedUuids.size} comprobantes de ${access.empresa.rfc}.`,
            fecha: nowIso,
          },
          ...state.bitacora,
        ],
      };
      const saved = backendStorage.saveState(nextState);
      deleteEmpresaXmls(target);
      sendJson(res, 200, { ok: true, removed: removedUuids.size, state: filterStateForUser(saved, sessionUser) });
      return true;
    }

    // 5. GET /api/efirma/status — Estado de bóveda AES-256-GCM (aislado por empresa, solo propietario)
    if (method === 'GET' && pathname === '/api/efirma/status') {
      const empInput = readRequestedEmpresaId(req, parsedUrl.searchParams.get('empresaId'));
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const efirmaMeta = state.efirmas.find((e) => e.empresa_id === access.empresaId) || null;
      const vaultStatus = getPublicVaultStatus(access.empresaId);
      sendJson(res, 200, {
        ok: true,
        efirma: efirmaMeta,
        vault: vaultStatus,
      });
      return true;
    }

    // 6. POST /api/efirma/upload — Validación criptográfica real X.509 + PKCS#8 (.cer/.key)
    if (method === 'POST' && pathname === '/api/efirma/upload') {
      const raw = await readRequestBody(req, MAX_EFIRMA_BODY_BYTES);
      const body = safeJsonParse<{
        empresaId?: string;
        cerFileName: string;
        cerBase64: string;
        keyFileName: string;
        keyBase64: string;
        password: string;
      }>(raw);

      if (!body || !body.cerFileName || !body.keyFileName || !body.password) {
        sendJson(res, 400, {
          ok: false,
          error: 'Se requieren los archivos .cer, .key y la contraseña de la clave privada.',
        });
        return true;
      }

      const empInput = readRequestedEmpresaId(req, body.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const emp = access.empresa;
      const validation = inspectAndValidateEfirma({
        empresaId: emp.id,
        expectedRfc: emp.rfc,
        cerFileName: body.cerFileName,
        cerBase64: body.cerBase64 || '',
        keyFileName: body.keyFileName,
        keyBase64: body.keyBase64 || '',
        password: body.password,
        usuario: sessionUser.nombre,
      });

      if (!validation.ok) {
        sendJson(res, 422, { ok: false, error: validation.error });
        return true;
      }

      const nowIso = new Date().toISOString();
      const remDays = daysUntil(validation.vigenciaHasta!);
      const estadoEfirma = remDays < 0 ? 'vencida' : remDays <= 30 ? 'por_vencer' : 'activa';
      const existingEfirma = state.efirmas.find((e) => e.empresa_id === emp.id);
      const updatedEfirmas = existingEfirma
        ? state.efirmas.map((e) =>
          e.empresa_id === emp.id
            ? {
              ...e,
              numero_serie: validation.numeroSerie!,
              rfc_certificado: validation.rfcCertificado!,
              vigencia_desde: validation.vigenciaDesde!,
              vigencia_hasta: validation.vigenciaHasta!,
              estado: estadoEfirma as 'activa' | 'por_vencer' | 'vencida',
              actualizada_en: nowIso,
              actualizada_por: sessionUser.nombre,
            }
            : e,
        )
        : [
          ...state.efirmas,
          {
            empresa_id: emp.id,
            numero_serie: validation.numeroSerie!,
            rfc_certificado: validation.rfcCertificado!,
            vigencia_desde: validation.vigenciaDesde!,
            vigencia_hasta: validation.vigenciaHasta!,
            estado: estadoEfirma as 'activa' | 'por_vencer' | 'vencida',
            actualizada_en: nowIso,
            actualizada_por: sessionUser.nombre,
          },
        ];

      const nextState: FiscalDatabaseState = {
        ...state,
        efirmas: updatedEfirmas,
        bitacora: [
          {
            id: `bit-ef-srv-${Date.now()}`,
            empresa_id: emp.id,
            usuario: sessionUser.nombre,
            rol: 'propietario',
            modulo: 'e.firma',
            accion: 'Actualización y validación de e.firma (.cer/.key)',
            detalle: `Serie ${validation.numeroSerie} verificada criptográficamente (par .cer/.key válido) con vigencia hasta ${validation.vigenciaHasta}.`,
            fecha: nowIso,
          },
          ...state.bitacora,
        ],
      };

      const saved = backendStorage.saveState(nextState);
      sendJson(res, 200, {
        ok: true,
        validation,
        vault: getPublicVaultStatus(emp.id),
        state: filterStateForUser(saved, sessionUser),
      });
      return true;
    }

    // 7. POST /api/sat/sync — Sincronización SAT aislada por empresa (propietario/contador)
    if (method === 'POST' && pathname === '/api/sat/sync') {
      const raw = await readRequestBody(req);
      const body = safeJsonParse<{ empresaId?: string }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      // Sin conexión real al Web Service del SAT no se registran descargas ni conteos simulados
      sendJson(res, 501, {
        ok: false,
        error: 'La descarga automática del SAT todavía no está conectada (falta implementar la firma RSA de la e.firma y las llamadas al Web Service). Mientras tanto usa Carga manual de XML/ZIP.',
      });
      return true;
    }

    // 8. GET /api/sat/soap-preview — Sobre SOAP aislado por empresa (propietario/contador)
    if (method === 'GET' && pathname === '/api/sat/soap-preview') {
      const empInput = readRequestedEmpresaId(req, parsedUrl.searchParams.get('empresaId'));
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const soapPreview = buildSatAuthSoapEnvelope(access.empresa.id, access.empresa.rfc);
      sendJson(res, 200, { ok: true, soapPreview });
      return true;
    }

    // 9. POST /api/sat/historical — Descarga histórica aislada por empresa (propietario/contador)
    if (method === 'POST' && pathname === '/api/sat/historical') {
      const raw = await readRequestBody(req);
      const body = safeJsonParse<{ empresaId?: string; years?: number[] }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      // Sin conexión real al Web Service del SAT no se registran solicitudes históricas simuladas
      sendJson(res, 501, {
        ok: false,
        error: 'La descarga automática del SAT todavía no está conectada (falta implementar la firma RSA de la e.firma y las llamadas al Web Service). Mientras tanto usa Carga manual de XML/ZIP.',
      });
      return true;
    }

    // 10. POST /api/sat/import-batch — Importación masiva aislada por empresa
    if (method === 'POST' && pathname === '/api/sat/import-batch') {
      const raw = await readRequestBody(req, MAX_BATCH_BODY_BYTES);
      const body = safeJsonParse<{
        empresaId?: string;
        sourceLabel?: string;
        xmls?: Array<{ name?: string; xml?: string }>;
      }>(raw);

      if (!body?.xmls || !Array.isArray(body.xmls) || body.xmls.length === 0) {
        sendJson(res, 400, { ok: false, error: 'Envía los archivos XML originales (campo xmls).' });
        return true;
      }

      const empInput = readRequestedEmpresaId(req, body.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      // El servidor vuelve a leer cada XML: no se aceptan importes calculados por el navegador
      const existing = new Set(
        state.cfdis.filter((c) => c.empresa_id === access.empresaId).map((c) => c.uuid.toUpperCase()),
      );
      const parsed = parseXmlBatchOnServer(access.empresa, existing, body.xmls);
      for (const it of parsed.items) {
        storeOriginalXml(access.empresaId, it.cfdi.uuid, it.xml);
      }

      const result = importCfdiBatchOnServer(
        state,
        access.empresaId,
        parsed.items.map(({ xml: _xml, ...rest }) => rest),
        sanitizeFileName(body.sourceLabel || 'Carga masiva XML/ZIP').slice(0, 80) || 'Carga masiva XML/ZIP',
        sessionUser.nombre,
        access.rol,
      );
      const saved = backendStorage.saveState(result.nextState);
      sendJson(res, 200, {
        ok: true,
        importedCount: result.importedCount,
        emitidosCount: result.emitidosCount,
        recibidosCount: result.recibidosCount,
        rechazados: parsed.rechazados.slice(0, 200),
        state: filterStateForUser(saved, sessionUser),
      });
      return true;
    }

    // 11a. POST /api/usuarios/cuenta — Alta (o actualización) de una persona con acceso real
    if (method === 'POST' && pathname === '/api/usuarios/cuenta') {
      const raw = await readRequestBody(req);
      const body = safeJsonParse<{ empresaId?: string; nombre?: string; correo?: string; rol?: string }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, ['propietario']);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      const correo = String(body?.correo || '').trim().toLowerCase();
      const rol = String(body?.rol || '') as 'propietario' | 'contador' | 'pagos' | 'consulta';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo) || correo.length > 160) {
        sendJson(res, 400, { ok: false, error: 'Correo inválido.' });
        return true;
      }
      if (!['propietario', 'contador', 'pagos', 'consulta'].includes(rol)) {
        sendJson(res, 400, { ok: false, error: 'Rol inválido.' });
        return true;
      }
      const nombre = String(body?.nombre || correo.split('@')[0]).trim().slice(0, 120);
      const cuenta = upsertCuentaUsuario({ nombre, correo, rol, area: AREA_POR_ROL[rol] });
      const nowIso = new Date().toISOString();
      let next = upsertMembresia(state, {
        empresaId: access.empresaId,
        usuarioId: cuenta.user.id,
        nombre,
        correo,
        rol,
        invitadoPor: sessionUser.nombre,
      });
      next = {
        ...next,
        bitacora: [
          {
            id: `bit-usr-${Date.now()}`,
            empresa_id: access.empresaId,
            usuario: sessionUser.nombre,
            rol: access.rol,
            modulo: 'Usuarios',
            accion: cuenta.creada ? 'Alta de usuario' : 'Actualización de usuario',
            detalle: `${correo} con rol "${rol}".`,
            fecha: nowIso,
          },
          ...next.bitacora,
        ],
      };
      const saved = backendStorage.saveState(next);
      sendJson(res, 200, {
        ok: true,
        creada: cuenta.creada,
        passwordTemporal: cuenta.passwordTemporal,
        state: filterStateForUser(saved, sessionUser),
      });
      return true;
    }

    // 11b. POST /api/usuarios/restablecer — Nueva contraseña temporal para una persona de la empresa
    // 11c. POST /api/usuarios/baja — Quita el acceso a la empresa (y desactiva la cuenta si no tiene otras)
    if (method === 'POST' && (pathname === '/api/usuarios/restablecer' || pathname === '/api/usuarios/baja')) {
      const raw = await readRequestBody(req);
      const body = safeJsonParse<{ empresaId?: string; correo?: string }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, ['propietario']);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      const correo = String(body?.correo || '').trim().toLowerCase();
      const miembro = state.usuarios.find(
        (u) => u.empresa_id === access.empresaId && u.correo.trim().toLowerCase() === correo,
      );
      if (!miembro) {
        sendJson(res, 404, { ok: false, error: 'Esa persona no tiene acceso a esta empresa.' });
        return true;
      }
      if (correo === sessionUser.correo.trim().toLowerCase() && pathname === '/api/usuarios/baja') {
        sendJson(res, 400, { ok: false, error: 'No puedes quitarte el acceso a ti mismo.' });
        return true;
      }
      const nowIso = new Date().toISOString();
      if (pathname === '/api/usuarios/restablecer') {
        const r = restablecerPasswordUsuario(correo);
        if (!r.ok) {
          sendJson(res, 404, { ok: false, error: r.error });
          return true;
        }
        const saved = backendStorage.saveState({
          ...state,
          bitacora: [
            { id: `bit-rst-${Date.now()}`, empresa_id: access.empresaId, usuario: sessionUser.nombre, rol: access.rol, modulo: 'Usuarios', accion: 'Restablecer contraseña', detalle: `Contraseña temporal generada para ${correo}.`, fecha: nowIso },
            ...state.bitacora,
          ],
        });
        sendJson(res, 200, { ok: true, passwordTemporal: r.passwordTemporal, state: filterStateForUser(saved, sessionUser) });
        return true;
      }
      const usuarios = state.usuarios.filter((u) => u !== miembro);
      const otrasEmpresas = usuarios.some((u) => u.correo.trim().toLowerCase() === correo);
      if (!otrasEmpresas) desactivarCuentaUsuario(correo);
      const saved = backendStorage.saveState({
        ...state,
        usuarios,
        bitacora: [
          { id: `bit-baja-${Date.now()}`, empresa_id: access.empresaId, usuario: sessionUser.nombre, rol: access.rol, modulo: 'Usuarios', accion: 'Baja de usuario', detalle: `Se retiró el acceso de ${correo}.`, fecha: nowIso },
          ...state.bitacora,
        ],
      });
      sendJson(res, 200, { ok: true, state: filterStateForUser(saved, sessionUser) });
      return true;
    }

    // 10c. POST /api/sat/estatus — Verifica en el SAT (servicio público) si cada CFDI sigue vigente
    if (method === 'POST' && pathname === '/api/sat/estatus') {
      const raw = await readRequestBody(req);
      const body = safeJsonParse<{ empresaId?: string; uuids?: string[] }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, ['propietario', 'contador']);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      const filtro = Array.isArray(body?.uuids) && body!.uuids.length > 0 ? new Set(body!.uuids.map((u) => String(u).toUpperCase())) : null;
      const MAX_POR_CONSULTA = 300;
      const pendientes = state.cfdis
        .filter(
          (c) =>
            c.empresa_id === access.empresaId &&
            !c.solo_en_sat &&
            (filtro ? filtro.has(c.uuid.toUpperCase()) : c.estatus_sat !== 'cancelado'),
        )
        .sort((a, b) => (a.ultima_verificacion_sat || '').localeCompare(b.ultima_verificacion_sat || ''))
        .slice(0, MAX_POR_CONSULTA);
      if (pendientes.length === 0) {
        sendJson(res, 200, { ok: true, revisados: 0, cambios: [], noEncontrados: 0, errores: 0, restantes: 0, state: filterStateForUser(state, sessionUser) });
        return true;
      }
      const resultados = await consultarEstatusLote(pendientes);
      const nowIso = new Date().toISOString();
      const porUuid = new Map(resultados.map((r) => [r.uuid, r]));
      const cambios: Array<{ uuid: string; folio: string; antes: string; ahora: string }> = [];
      let noEncontrados = 0;
      let errores = 0;
      const fresh = backendStorage.loadState();
      const cfdis = fresh.cfdis.map((c) => {
        const r = c.empresa_id === access.empresaId ? porUuid.get(c.uuid) : undefined;
        if (!r) return c;
        if (!r.ok) {
          errores++;
          return c;
        }
        if (!r.nuevoEstatus) {
          noEncontrados++;
          return { ...c, ultima_verificacion_sat: nowIso };
        }
        if (r.nuevoEstatus !== c.estatus_sat) {
          cambios.push({ uuid: c.uuid, folio: [c.serie, c.folio].filter(Boolean).join('-'), antes: c.estatus_sat, ahora: r.nuevoEstatus });
        }
        return {
          ...c,
          estatus_sat: r.nuevoEstatus,
          fecha_cancelacion:
            r.nuevoEstatus === 'cancelado' ? c.fecha_cancelacion || nowIso.slice(0, 10) : r.nuevoEstatus === 'vigente' ? null : c.fecha_cancelacion,
          ultima_verificacion_sat: nowIso,
        };
      });
      const restantes = state.cfdis.filter(
        (c) => c.empresa_id === access.empresaId && !c.solo_en_sat && c.estatus_sat !== 'cancelado',
      ).length - pendientes.length;
      const saved = backendStorage.saveState({
        ...fresh,
        cfdis,
        bitacora: [
          {
            id: `bit-estatus-${Date.now()}`,
            empresa_id: access.empresaId,
            usuario: sessionUser.nombre,
            rol: access.rol,
            modulo: 'Sincronización',
            accion: 'Verificación de estatus SAT',
            detalle: `Se revisaron ${pendientes.length} CFDI: ${cambios.length} cambio(s), ${noEncontrados} no encontrado(s), ${errores} sin respuesta.`,
            fecha: nowIso,
          },
          ...fresh.bitacora,
        ],
      });
      sendJson(res, 200, {
        ok: true,
        revisados: pendientes.length,
        cambios,
        noEncontrados,
        errores,
        restantes: Math.max(0, restantes),
        state: filterStateForUser(saved, sessionUser),
      });
      return true;
    }

    // 10d. POST /api/sat/lista69b — Actualiza la lista 69-B (descarga del SAT o CSV subido)
    if (method === 'POST' && pathname === '/api/sat/lista69b') {
      const raw = await readRequestBody(req, MAX_BATCH_BODY_BYTES);
      const body = safeJsonParse<{ empresaId?: string; csv?: string }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, ['propietario', 'contador']);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      let lista;
      try {
        const csv = typeof body?.csv === 'string' && body.csv.length > 0 ? body.csv : await descargarLista69b();
        lista = parseLista69b(csv);
      } catch (err) {
        sendJson(res, 502, {
          ok: false,
          error: `No fue posible obtener la lista 69-B: ${(err as Error).message}. Descarga el archivo "Listado completo 69-B" del portal del SAT y súbelo manualmente.`,
        });
        return true;
      }
      if (lista.length < 100) {
        sendJson(res, 422, { ok: false, error: `El archivo solo trae ${lista.length} registros válidos; no parece el listado completo.` });
        return true;
      }
      const fresh = backendStorage.loadState();
      const nowIso = new Date().toISOString();
      const resumen = {
        total: lista.length,
        definitivos: lista.filter((e) => e.situacion === 'Definitivo').length,
        presuntos: lista.filter((e) => e.situacion === 'Presunto').length,
      };
      const saved = backendStorage.saveState({
        ...fresh,
        lista_efos: lista,
        bitacora: [
          {
            id: `bit-69b-${Date.now()}`,
            empresa_id: access.empresaId,
            usuario: sessionUser.nombre,
            rol: access.rol,
            modulo: 'Indicadores',
            accion: 'Actualización lista 69-B',
            detalle: `${resumen.total} contribuyentes (${resumen.definitivos} definitivos, ${resumen.presuntos} presuntos).`,
            fecha: nowIso,
          },
          ...fresh.bitacora,
        ],
      });
      sendJson(res, 200, { ok: true, ...resumen, state: filterStateForUser(saved, sessionUser) });
      return true;
    }

    // 10b. GET /api/cfdi/xml — Descarga del XML ORIGINAL timbrado (con sello SAT)
    if (method === 'GET' && pathname === '/api/cfdi/xml') {
      const empInput = readRequestedEmpresaId(req, parsedUrl.searchParams.get('empresaId'));
      const uuid = String(parsedUrl.searchParams.get('uuid') || '').trim().toUpperCase();
      if (!empInput.ok || !uuid) {
        sendJson(res, 400, { ok: false, error: 'Parámetros inválidos.' });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
        'pagos',
        'consulta',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      const xml = await readOriginalXmlAsync(access.empresaId, uuid);
      if (!xml) {
        sendJson(res, 404, {
          ok: false,
          error: 'No hay XML original guardado para este CFDI. Vuelve a cargarlo desde Sincronización.',
        });
        return true;
      }
      applyBackendSecurityHeaders(res);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${uuid}.xml"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.end(xml);
      return true;
    }

    // 11. GET /api/calculos/fiscal — Cálculos fiscales aislados por empresa (propietario/contador/consulta)
    if (method === 'GET' && pathname === '/api/calculos/fiscal') {
      const empInput = readRequestedEmpresaId(req, parsedUrl.searchParams.get('empresaId'));
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const periodo = (parsedUrl.searchParams.get('periodo') || new Date().toISOString().slice(0, 7)).trim();
      if (!SAFE_PERIODO_RE.test(periodo)) {
        sendJson(res, 400, { ok: false, error: 'Formato de periodo inválido (esperado YYYY-MM).' });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
        'consulta',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const emp = access.empresa;
      const year = periodo.slice(0, 4);

      sendJson(res, 200, {
        ok: true,
        empresa: emp,
        periodo,
        resumenMensual: getResumenMensual(state, emp.id, year),
        cedulaIva: getCedulaIvaPeriodo(state, emp.id, periodo),
        cedulaIsr: getCedulaIsrPeriodo(state, emp.id, periodo),
        visorSat: getVisorSatAuditoria(state, emp, periodo),
        indicadoresFinancieros: getIndicadoresFinancieros(state, emp.id, periodo, 'flujo'),
        indicadoresRiesgo: evaluateIndicadores(state, emp, periodo),
      });
      return true;
    }

    // 12. POST /api/aspel/sync — Sincronización contable Aspel SAE aislada por empresa
    if (method === 'POST' && pathname === '/api/aspel/sync') {
      const raw = await readRequestBody(req);
      const body = safeJsonParse<{ empresaId?: string }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const { nextState, linkedCount } = syncAspelPendingOnServer(
        state,
        access.empresaId,
        sessionUser.nombre,
      );
      const saved = backendStorage.saveState(nextState);
      sendJson(res, 200, {
        ok: true,
        linkedCount,
        state: filterStateForUser(saved, sessionUser),
      });
      return true;
    }

    // 12c. POST /api/control-pagos — Parcialidades, pagos y comprobantes por factura
    //      Edita: propietario y pagos. El historial lo firma el servidor con la sesión.
    if (method === 'POST' && pathname === '/api/control-pagos') {
      const raw = await readRequestBody(req, MAX_PDF_UPLOAD_BODY_BYTES);
      const body = safeJsonParse<{
        empresaId?: string;
        uuid?: string;
        accion?: string;
        plan?: Array<{ porcentaje?: number; monto?: number; fecha_programada?: string }>;
        pago?: { fecha?: string; monto?: number; referencia?: string; cuenta?: string; comentario?: string };
        archivos?: ArchivoEntrante[];
        pagoId?: string;
        motivo?: string;
        uuids?: string[];
        proyecto?: string;
      }>(raw);
      const empInput = readRequestedEmpresaId(req, body?.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, ['propietario', 'pagos']);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      // Asignar proyecto a una o varias facturas
      if (String(body?.accion || '') === 'proyecto') {
        const pedidos = new Set(
          (Array.isArray(body?.uuids) ? body.uuids : [body?.uuid]).map((u) => String(u || '').trim().toUpperCase()),
        );
        const elegidas = state.cfdis.filter((c) => c.empresa_id === access.empresaId && pedidos.has(c.uuid.toUpperCase()));
        const rp = asignarProyecto(state, elegidas, sessionUser.nombre, body?.proyecto);
        if (!rp.ok) {
          sendJson(res, 422, { ok: false, error: rp.error });
          return true;
        }
        const savedP = backendStorage.saveState(rp.state);
        sendJson(res, 200, { ok: true, cambiadas: rp.cambiadas, state: filterStateForUser(savedP, sessionUser) });
        return true;
      }
      const uuid = String(body?.uuid || '').trim().toUpperCase();
      const cfdi = state.cfdis.find((c) => c.empresa_id === access.empresaId && c.uuid.toUpperCase() === uuid);
      if (!cfdi) {
        sendJson(res, 404, { ok: false, error: 'No se encontró esa factura.' });
        return true;
      }
      const maxArchivos = (IS_SERVERLESS ? 3 : 10) * 1024 * 1024;
      const archivos = validarArchivos(body?.archivos, maxArchivos);
      if (!archivos.ok) {
        sendJson(res, 422, { ok: false, error: archivos.error });
        return true;
      }
      const accion = String(body?.accion || '');
      let a: AccionControlPago;
      if (accion === 'plan') a = { accion: 'plan', plan: body?.plan || [] };
      else if (accion === 'pago') a = { accion: 'pago', pago: body?.pago || {}, archivos: archivos.archivos };
      else if (accion === 'comprobantes')
        a = { accion: 'comprobantes', pagoId: String(body?.pagoId || ''), archivos: archivos.archivos };
      else if (accion === 'eliminar_pago')
        a = { accion: 'eliminar_pago', pagoId: String(body?.pagoId || ''), motivo: String(body?.motivo || '') };
      else {
        sendJson(res, 400, { ok: false, error: 'Acción no válida.' });
        return true;
      }
      const r = aplicarAccion(state, cfdi, sessionUser.nombre, a);
      if (!r.ok) {
        sendJson(res, 422, { ok: false, error: r.error });
        return true;
      }
      // Guardar los archivos (local como caché + Supabase)
      if (archivos.archivos.length > 0) {
        if (!fs.existsSync(DOCS_STORAGE_DIR)) fs.mkdirSync(DOCS_STORAGE_DIR, { recursive: true });
        for (const f of archivos.archivos) {
          fs.writeFileSync(path.join(DOCS_STORAGE_DIR, f.meta.id), Buffer.from(f.base64, 'base64'), { mode: 0o600 });
          queueDocPush(f.meta.id, access.empresaId, `comprobante:${f.meta.tipo}`, f.base64);
        }
      }
      const saved = backendStorage.saveState(r.state);
      sendJson(res, 200, { ok: true, state: filterStateForUser(saved, sessionUser) });
      return true;
    }

    // 12d. GET /api/control-pagos/comprobante — Descarga un comprobante de pago de la empresa
    if (method === 'GET' && pathname === '/api/control-pagos/comprobante') {
      const empInput = readRequestedEmpresaId(req, parsedUrl.searchParams.get('empresaId'));
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }
      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
        'pagos',
        'consulta',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }
      const archivoId = String(parsedUrl.searchParams.get('id') || '');
      const meta = /^comp-[0-9a-f]{20}$/.test(archivoId) ? buscarComprobante(state, access.empresaId, archivoId) : null;
      if (!meta) {
        sendJson(res, 404, { ok: false, error: 'Comprobante no encontrado.' });
        return true;
      }
      const archivo = path.join(DOCS_STORAGE_DIR, archivoId);
      if (!fs.existsSync(archivo)) {
        const remoto = await fetchRemoteDoc(archivoId);
        if (remoto) {
          if (!fs.existsSync(DOCS_STORAGE_DIR)) fs.mkdirSync(DOCS_STORAGE_DIR, { recursive: true });
          fs.writeFileSync(archivo, Buffer.from(remoto, 'base64'), { mode: 0o600 });
        }
      }
      if (!fs.existsSync(archivo)) {
        sendJson(res, 404, { ok: false, error: 'El archivo del comprobante no está disponible.' });
        return true;
      }
      const buf = fs.readFileSync(archivo);
      res.statusCode = 200;
      res.setHeader('Content-Type', meta.tipo);
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('Content-Disposition', `inline; filename="${sanitizeFileName(meta.nombre)}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; object-src 'self'; frame-ancestors 'self'");
      res.end(buf);
      return true;
    }

    // 13. POST /api/documentos/upload-pdf — Carga segura de PDF oficial validando firma mágica %PDF-
    if (method === 'POST' && pathname === '/api/documentos/upload-pdf') {
      const raw = await readRequestBody(req, MAX_PDF_UPLOAD_BODY_BYTES);
      const body = safeJsonParse<{
        empresaId?: string;
        tipo?: TipoDocumentoFiscal;
        fileName?: string;
        pdfBase64?: string;
      }>(raw);

      if (!body?.tipo || !VALID_DOC_TIPOS.has(body.tipo) || !body.pdfBase64) {
        sendJson(res, 400, {
          ok: false,
          error: 'Se requiere un tipo de documento válido y el contenido del archivo PDF.',
        });
        return true;
      }

      const cleanName = sanitizeFileName(body.fileName || `${body.tipo}.pdf`);
      if (!cleanName.toLowerCase().endsWith('.pdf')) {
        sendJson(res, 422, {
          ok: false,
          error: 'Únicamente se admiten archivos con extensión .pdf.',
        });
        return true;
      }

      const empInput = readRequestedEmpresaId(req, body.empresaId);
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const pdfBuffer = Buffer.from(body.pdfBase64, 'base64');
      // Vercel acepta máximo 4.5 MB por petición: en la nube el PDF puede pesar hasta 3 MB
      const maxPdfMb = IS_SERVERLESS ? 3 : 12;
      if (pdfBuffer.length < 64 || pdfBuffer.length > maxPdfMb * 1024 * 1024) {
        sendJson(res, 422, {
          ok: false,
          error: `El archivo PDF está vacío o excede el tamaño máximo permitido (${maxPdfMb} MB).`,
        });
        return true;
      }

      // Verificar cabecera mágica real %PDF- (0x25 0x50 0x44 0x46 0x2D) contra HTML/scripts renombrados
      const magicHeader = pdfBuffer.subarray(0, 5).toString('ascii');
      if (magicHeader !== '%PDF-') {
        sendJson(res, 422, {
          ok: false,
          error: 'Archivo rechazado por seguridad: el contenido binario no corresponde a un documento PDF válido (%PDF-).',
        });
        return true;
      }

      if (!fs.existsSync(DOCS_STORAGE_DIR)) {
        fs.mkdirSync(DOCS_STORAGE_DIR, { recursive: true });
      }
      const targetFile = path.join(DOCS_STORAGE_DIR, `${access.empresaId}_${body.tipo}.pdf`);
      const tmpFile = `${targetFile}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpFile, pdfBuffer, { mode: 0o600 });
      fs.renameSync(tmpFile, targetFile);
      queueDocPush(`${access.empresaId}_${body.tipo}`, access.empresaId, body.tipo, pdfBuffer.toString('base64'));

      const pdfUrl = `/api/documentos/pdf?empresaId=${encodeURIComponent(access.empresaId)}&tipo=${encodeURIComponent(body.tipo)}&v=${Date.now()}`;
      sendJson(res, 200, {
        ok: true,
        pdfUrl,
        fileName: cleanName,
      });
      return true;
    }

    // 14. GET /api/documentos/pdf — Entrega same-origin autenticada y aislada de PDFs verificados
    if (method === 'GET' && pathname === '/api/documentos/pdf') {
      const tipo = String(parsedUrl.searchParams.get('tipo') || '').trim() as TipoDocumentoFiscal;
      if (!VALID_DOC_TIPOS.has(tipo)) {
        sendJson(res, 400, { ok: false, error: 'Tipo de documento inválido.' });
        return true;
      }

      const empInput = readRequestedEmpresaId(req, parsedUrl.searchParams.get('empresaId'));
      if (!empInput.ok) {
        sendJson(res, 400, { ok: false, error: empInput.error });
        return true;
      }

      const state = backendStorage.loadState();
      const access = resolveAuthorizedTargetEmpresa(state, sessionUser, empInput.empresaId, [
        'propietario',
        'contador',
        'consulta',
      ]);
      if (!access.ok) {
        sendJson(res, access.statusCode, { ok: false, error: access.error });
        return true;
      }

      const targetFile = path.join(DOCS_STORAGE_DIR, `${access.empresaId}_${tipo}.pdf`);
      if (!fs.existsSync(targetFile)) {
        // No está en esta copia del servidor: se baja de Supabase y se guarda como caché
        const remoto = await fetchRemoteDoc(`${access.empresaId}_${tipo}`);
        if (remoto) {
          if (!fs.existsSync(DOCS_STORAGE_DIR)) fs.mkdirSync(DOCS_STORAGE_DIR, { recursive: true });
          fs.writeFileSync(targetFile, Buffer.from(remoto, 'base64'), { mode: 0o600 });
        }
      }
      if (!fs.existsSync(targetFile)) {
        sendJson(res, 404, { ok: false, error: 'Documento PDF no encontrado en el repositorio.' });
        return true;
      }

      const buf = fs.readFileSync(targetFile);
      if (buf.length < 5 || buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
        sendJson(res, 422, { ok: false, error: 'Archivo PDF inválido.' });
        return true;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; object-src 'self'; frame-ancestors 'self'",
      );
      res.setHeader('Content-Disposition', `inline; filename="${access.empresaId}_${tipo}.pdf"`);
      res.end(buf);
      return true;
    }

    sendJson(res, 404, { ok: false, error: 'Recurso no encontrado.' });
    return true;
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      res.setHeader('Connection', 'close');
      sendJson(res, 413, {
        ok: false,
        error: err.message,
      });
      return true;
    }
    sendJson(res, 500, {
      ok: false,
      error: 'Error interno al procesar la solicitud.',
    });
    return true;
  }
}
