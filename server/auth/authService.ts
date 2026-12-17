import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RolEmpresa } from '../../src/types/fiscal';
import { safeJsonParse } from '../../src/utils/security';
import { queueSecurityPush, type SecurityKey } from '../storage/supabaseSync';
import { resetSecurityCaches } from '../storage/fileDatabase';

import { DATA_DIR } from '../runtime';
const AUTH_USERS_PATH = path.join(DATA_DIR, 'auth_users.json');
const SESSIONS_PATH = path.join(DATA_DIR, 'sessions.json');
const LOCKOUTS_PATH = path.join(DATA_DIR, 'lockouts.json');

export const SESSION_COOKIE_NAME = 'tc_fiscal_session';
const PBKDF2_ITERATIONS = 120_000;
const PBKDF2_KEYLEN = 64;
const SESSION_TTL_SHORT_MS = 8 * 60 * 60 * 1000; // 8 horas
const SESSION_TTL_REMEMBER_MS = 7 * 24 * 60 * 60 * 1000; // 7 días
const MAX_FAILED_ATTEMPTS_IP = 5;
const MAX_FAILED_ATTEMPTS_ACCOUNT = 8;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000; // 5 minutos
const ACCOUNT_LOCKOUT_WINDOW_MS = 10 * 60 * 1000; // 10 minutos
const MAX_PASSWORD_CHARS = 128;
const MAX_SESSIONS_PER_USER = 10;
/** Una sesión sin actividad por más de 10 minutos queda cerrada (aunque se haya marcado "Mantener sesión"). */
export const SESSION_IDLE_MS = 10 * 60 * 1000;
/** Cada cuánto se registra la actividad como máximo (evita escribir en cada petición). */
const SESSION_TOUCH_MS = 60 * 1000;

// Correo titular inicial (la contraseña inicial jamás se hardcodea en código fuente)
export const INITIAL_ADMIN_EMAIL =
  (process.env.FISCAL_ADMIN_EMAIL || 'contabilidad@tecnocontrol.com.mx').trim().toLowerCase();

function resolveBootstrapPassword(): { password: string; wasGenerated: boolean } {
  const fromEnv = String(process.env.FISCAL_ADMIN_PASSWORD || '').trim();
  if (fromEnv.length >= 10) {
    return { password: fromEnv, wasGenerated: false };
  }
  // Generar contraseña aleatoria criptográficamente segura en primer arranque (jamás fija en el repo)
  const randomPwd = `${crypto.randomBytes(12).toString('base64url')}9A!`;
  return { password: randomPwd, wasGenerated: true };
}

// Sal fija para mitigación de timing attacks cuando el usuario no existe
const DUMMY_SALT = 'f4e3d2c1b0a99887766554433221100f';
const DUMMY_HASH = crypto
  .pbkdf2Sync('invalid-dummy-password-check', DUMMY_SALT, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, 'sha512')
  .toString('hex');

export interface PublicAuthUser {
  id: string;
  nombre: string;
  correo: string;
  rol: RolEmpresa;
  area: string;
  ultimoAcceso?: string;
  /** true = contraseña temporal; la interfaz obliga a cambiarla al entrar */
  debeCambiarPassword?: boolean;
}

interface StoredAuthUser extends PublicAuthUser {
  /** true cuando la persona ya asignó su propia contraseña */
  passwordPropia?: boolean;
  /** true cuando ya se le puso la contraseña inicial común (se aplica una sola vez) */
  inicialComunAplicada?: boolean;
  /** Desde cuándo tiene contraseña temporal; vence a las 72 horas si no la cambia */
  temporalDesde?: string;
  passwordHash: string;
  passwordSalt: string;
  activo: boolean;
  creadoEn: string;
  actualizadoEn: string;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
  ip: string;
}

interface FailedLoginBucket {
  attempts: number;
  lockedUntil: number;
  updatedAt: number;
}

function loadLockouts(): Record<string, FailedLoginBucket> {
  ensureDataDir();
  if (!fs.existsSync(LOCKOUTS_PATH)) return {};
  try {
    const raw = fs.readFileSync(LOCKOUTS_PATH, 'utf-8');
    const parsed = safeJsonParse<Record<string, FailedLoginBucket>>(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const active: Record<string, FailedLoginBucket> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v) continue;
      // Si ya cumplió su ventana de bloqueo, liberar el contador para no re-bloquear al primer error
      if (v.lockedUntil > 0 && v.lockedUntil <= now) {
        continue;
      }
      if (v.lockedUntil > now || now - (v.updatedAt || 0) < LOCKOUT_WINDOW_MS) {
        active[k] = v;
      }
    }
    return active;
  } catch {
    return {};
  }
}

function saveLockouts(buckets: Record<string, FailedLoginBucket>): void {
  writeJsonAtomic(LOCKOUTS_PATH, buckets);
}

function createInitialAdminUser(): StoredAuthUser[] {
  const nowIso = new Date().toISOString();
  const { password, wasGenerated } = resolveBootstrapPassword();
  const { hash, salt } = hashPassword(password);
  const seedUsers: StoredAuthUser[] = [
    {
      id: 'usr-nayra-mendoza',
      nombre: 'Nayra Gutiérrez Alvarado',
      correo: INITIAL_ADMIN_EMAIL,
      rol: 'propietario',
      area: 'Contabilidad y Fiscal',
      passwordHash: hash,
      passwordSalt: salt,
      activo: true,
      creadoEn: nowIso,
      actualizadoEn: nowIso,
    },
  ];
  writeJsonAtomic(AUTH_USERS_PATH, seedUsers);
  if (wasGenerated) {
    console.warn(
      `[Seguridad Tecnocontrol] Se generó contraseña inicial única para ${INITIAL_ADMIN_EMAIL}: ${password} — cámbiala en tu primer inicio de sesión o define FISCAL_ADMIN_PASSWORD.`,
    );
  }
  return seedUsers;
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function hashPassword(password: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, 'sha512');
  return { hash: derived.toString('hex'), salt };
}

function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  const derived = crypto.pbkdf2Sync(password, storedSalt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, 'sha512');
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf-8').digest('hex');
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDataDir();
  const uniqueSuffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.${uniqueSuffix}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
  const remoteKey: Record<string, SecurityKey> = {
    [AUTH_USERS_PATH]: 'auth_users',
    [SESSIONS_PATH]: 'sessions',
    [LOCKOUTS_PATH]: 'lockouts',
  };
  if (remoteKey[filePath]) queueSecurityPush(remoteKey[filePath], data);
}

let cachedUsers: StoredAuthUser[] | null = null;
resetSecurityCaches.push(() => {
  cachedUsers = null;
});

function loadUsers(): StoredAuthUser[] {
  ensureDataDir();
  if (!fs.existsSync(AUTH_USERS_PATH)) {
    const seeded = createInitialAdminUser();
    cachedUsers = seeded;
    return seeded;
  }

  try {
    const st = fs.statSync(AUTH_USERS_PATH);
    if (st.size === 0) {
      const seeded = createInitialAdminUser();
      cachedUsers = seeded;
      return seeded;
    }
    const raw = fs.readFileSync(AUTH_USERS_PATH, 'utf-8');
    const parsed = safeJsonParse<StoredAuthUser[]>(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      cachedUsers = parsed;
      return parsed;
    }
    if (cachedUsers && cachedUsers.length > 0) {
      return cachedUsers;
    }
    throw new Error('Archivo auth_users.json inválido.');
  } catch (err) {
    if (cachedUsers && cachedUsers.length > 0) {
      return cachedUsers;
    }
    throw err;
  }
}

function saveUsers(users: StoredAuthUser[]): void {
  writeJsonAtomic(AUTH_USERS_PATH, users);
  cachedUsers = users;
}

function loadSessions(): StoredSession[] {
  ensureDataDir();
  if (!fs.existsSync(SESSIONS_PATH)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(SESSIONS_PATH, 'utf-8');
    const parsed = safeJsonParse<StoredSession[]>(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter((s) => new Date(s.expiresAt).getTime() > now);
  } catch {
    return [];
  }
}

function saveSessions(sessions: StoredSession[]): void {
  const now = Date.now();
  const active = sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
  writeJsonAtomic(SESSIONS_PATH, active);
}

function toPublicUser(u: StoredAuthUser): PublicAuthUser {
  return {
    id: u.id,
    nombre: u.nombre,
    correo: u.correo,
    rol: u.rol,
    area: u.area,
    ultimoAcceso: u.ultimoAcceso,
    debeCambiarPassword: Boolean(u.debeCambiarPassword),
  };
}

// =========================================================================
// ALTA Y ADMINISTRACIÓN DE CUENTAS
// =========================================================================
/** Contraseña temporal legible (sin 0/O/1/l) con letras y números. */
export function generarPasswordTemporal(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const num = '23456789';
  const pick = (set: string, n: number) =>
    Array.from(crypto.randomBytes(n), (b) => set[b % set.length]).join('');
  return `Tc-${pick(abc, 5)}${pick(num, 3)}${pick(abc, 3)}`;
}

/**
 * Crea la cuenta si no existe (con contraseña temporal) o actualiza nombre/rol/área si ya existe.
 * Devuelve la contraseña temporal solo cuando la cuenta es nueva.
 */
/**
 * Contraseña inicial común (variable FISCAL_PASSWORD_INICIAL). Sirve SOLO para el primer acceso:
 * al entrar, la plataforma obliga a asignar una contraseña propia y la común deja de funcionar
 * para esa persona.
 */
const TEMPORAL_VIGENCIA_MS = 72 * 60 * 60 * 1000;

export function passwordInicialComun(): string {
  const p = String(process.env.FISCAL_PASSWORD_INICIAL || '').trim();
  return p.length >= 10 ? p : '';
}

/**
 * A las cuentas indicadas que aún no tienen contraseña propia les pone la contraseña inicial común
 * y las obliga a cambiarla al entrar. Se aplica una sola vez por cuenta. Devuelve cuántas cambió.
 */
export function aplicarPasswordInicialComun(correos: string[]): number {
  const inicial = passwordInicialComun();
  if (!inicial) return 0;
  const objetivo = new Set(correos.map((c) => c.trim().toLowerCase()));
  const users = loadUsers();
  const cambiados: string[] = [];
  const nowIso = new Date().toISOString();
  for (let i = 0; i < users.length; i++) {
    const u = users[i];
    if (!objetivo.has(u.correo.toLowerCase()) || u.passwordPropia || u.inicialComunAplicada) continue;
    const { hash, salt } = hashPassword(inicial);
    users[i] = {
      ...u,
      passwordHash: hash,
      passwordSalt: salt,
      debeCambiarPassword: true,
      inicialComunAplicada: true,
      temporalDesde: nowIso,
      actualizadoEn: nowIso,
    };
    cambiados.push(u.id);
  }
  if (cambiados.length > 0) {
    saveUsers(users);
    saveSessions(loadSessions().filter((s) => !cambiados.includes(s.userId)));
  }
  return cambiados.length;
}

export function upsertCuentaUsuario(payload: {
  nombre: string;
  correo: string;
  rol: RolEmpresa;
  area: string;
}): { creada: boolean; passwordTemporal?: string; user: PublicAuthUser } {
  const correo = String(payload.correo || '').trim().toLowerCase();
  const users = loadUsers();
  const nowIso = new Date().toISOString();
  const idx = users.findIndex((u) => u.correo.toLowerCase() === correo);
  if (idx >= 0) {
    users[idx] = {
      ...users[idx],
      nombre: payload.nombre || users[idx].nombre,
      rol: payload.rol,
      area: payload.area || users[idx].area,
      activo: true,
      actualizadoEn: nowIso,
    };
    saveUsers(users);
    return { creada: false, user: toPublicUser(users[idx]) };
  }
  const comun = passwordInicialComun();
  const passwordTemporal = comun || generarPasswordTemporal();
  const { hash, salt } = hashPassword(passwordTemporal);
  const nuevo: StoredAuthUser = {
    inicialComunAplicada: Boolean(comun),
    temporalDesde: nowIso,
    id: `usr-${crypto.randomBytes(6).toString('hex')}`,
    nombre: payload.nombre || correo,
    correo,
    rol: payload.rol,
    area: payload.area || '',
    passwordHash: hash,
    passwordSalt: salt,
    activo: true,
    creadoEn: nowIso,
    actualizadoEn: nowIso,
    debeCambiarPassword: true,
  };
  saveUsers([...users, nuevo]);
  return { creada: true, passwordTemporal, user: toPublicUser(nuevo) };
}

/** Genera una nueva contraseña temporal y cierra todas las sesiones de esa cuenta. */
export function restablecerPasswordUsuario(correo: string): { ok: boolean; passwordTemporal?: string; error?: string } {
  const correoNorm = String(correo || '').trim().toLowerCase();
  const users = loadUsers();
  const idx = users.findIndex((u) => u.correo.toLowerCase() === correoNorm);
  if (idx < 0) return { ok: false, error: 'Ese correo no tiene cuenta en la plataforma.' };
  const passwordTemporal = generarPasswordTemporal();
  const { hash, salt } = hashPassword(passwordTemporal);
  users[idx] = {
    ...users[idx],
    passwordHash: hash,
    passwordSalt: salt,
    activo: true,
    debeCambiarPassword: true,
    temporalDesde: new Date().toISOString(),
    actualizadoEn: new Date().toISOString(),
  };
  saveUsers(users);
  saveSessions(loadSessions().filter((s) => s.userId !== users[idx].id));
  const lockouts = loadLockouts();
  let cambio = false;
  for (const k of Object.keys(lockouts)) {
    if (k.endsWith(`::${correoNorm}`) || k === `acct::${correoNorm}`) {
      delete lockouts[k];
      cambio = true;
    }
  }
  if (cambio) saveLockouts(lockouts);
  return { ok: true, passwordTemporal };
}

/** Desactiva la cuenta (no se borra, para conservar la bitácora) y cierra sus sesiones. */
export function desactivarCuentaUsuario(correo: string): void {
  const correoNorm = String(correo || '').trim().toLowerCase();
  const users = loadUsers();
  const idx = users.findIndex((u) => u.correo.toLowerCase() === correoNorm);
  if (idx < 0) return;
  users[idx] = { ...users[idx], activo: false, actualizadoEn: new Date().toISOString() };
  saveUsers(users);
  saveSessions(loadSessions().filter((s) => s.userId !== users[idx].id));
}

export function existeCuenta(correo: string): boolean {
  const correoNorm = String(correo || '').trim().toLowerCase();
  return loadUsers().some((u) => u.correo.toLowerCase() === correoNorm);
}

export function extractSessionToken(req: IncomingMessage): string | null {
  // 1. Authorization: Bearer <token>
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 32) return token;
  }

  // 2. Cookie HttpOnly
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string') {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const idx = pair.indexOf('=');
      if (idx < 0) continue;
      const key = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      if (key === SESSION_COOKIE_NAME && val.length >= 32 && val.length <= 256) {
        try {
          return decodeURIComponent(val);
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

function isSecureHttpsRequest(req?: IncomingMessage): boolean {
  if (!req) return false;
  const encryptedSocket = Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return encryptedSocket || forwardedProto === 'https';
}

export function setSessionCookie(
  res: ServerResponse,
  token: string,
  maxAgeSeconds: number,
  req?: IncomingMessage,
): void {
  const secureAttr = isSecureHttpsRequest(req) ? '; Secure' : '';
  const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secureAttr}`;
  res.setHeader('Set-Cookie', cookie);
}

export function clearSessionCookie(res: ServerResponse, req?: IncomingMessage): void {
  const secureAttr = isSecureHttpsRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureAttr}`,
  );
}

export function authenticateCredentials(payload: {
  email: string;
  password: string;
  rememberMe?: boolean;
  clientIp: string;
}): {
  ok: boolean;
  statusCode: number;
  error?: string;
  user?: PublicAuthUser;
  token?: string;
  expiresAt?: string;
  maxAgeSeconds?: number;
} {
  const emailNorm = String(payload.email || '').trim().toLowerCase();
  const password = String(payload.password || '');
  const ipLockKey = `ip::${payload.clientIp}::${emailNorm}`;
  const acctLockKey = `acct::${emailNorm}`;
  const now = Date.now();

  const lockouts = loadLockouts();
  const ipBucket = lockouts[ipLockKey];
  const acctBucket = lockouts[acctLockKey];
  const activeLockUntil = Math.max(ipBucket?.lockedUntil || 0, acctBucket?.lockedUntil || 0);

  if (activeLockUntil > now) {
    const waitMin = Math.ceil((activeLockUntil - now) / 60_000);
    return {
      ok: false,
      statusCode: 429,
      error: `Demasiados intentos fallidos. Por seguridad, intenta nuevamente en ${waitMin} minuto(s).`,
    };
  }

  if (!emailNorm || !password) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Ingresa tu correo electrónico y contraseña.',
    };
  }
  if (emailNorm.length > 160 || password.length > MAX_PASSWORD_CHARS) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Formato o longitud de credenciales no válido.',
    };
  }

  const users = loadUsers();
  const userIdx = users.findIndex((u) => u.correo.toLowerCase() === emailNorm && u.activo);
  const foundUser = userIdx >= 0 ? users[userIdx] : null;

  // Ejecutar PBKDF2 incluso si el usuario no existe para evitar enumeración por tiempo de respuesta
  const passwordValid = foundUser
    ? verifyPassword(password, foundUser.passwordHash, foundUser.passwordSalt)
    : verifyPassword(password, DUMMY_HASH, DUMMY_SALT) && false;

  if (!foundUser || !passwordValid) {
    const nextIpAttempts = (ipBucket?.attempts || 0) + 1;
    const nextAcctAttempts = (acctBucket?.attempts || 0) + 1;

    lockouts[ipLockKey] = {
      attempts: nextIpAttempts,
      lockedUntil: nextIpAttempts >= MAX_FAILED_ATTEMPTS_IP ? now + LOCKOUT_WINDOW_MS : 0,
      updatedAt: now,
    };
    lockouts[acctLockKey] = {
      attempts: nextAcctAttempts,
      lockedUntil:
        nextAcctAttempts >= MAX_FAILED_ATTEMPTS_ACCOUNT ? now + ACCOUNT_LOCKOUT_WINDOW_MS : 0,
      updatedAt: now,
    };
    saveLockouts(lockouts);

    if (
      nextIpAttempts >= MAX_FAILED_ATTEMPTS_IP ||
      nextAcctAttempts >= MAX_FAILED_ATTEMPTS_ACCOUNT
    ) {
      return {
        ok: false,
        statusCode: 429,
        error:
          'Se alcanzó el límite de intentos fallidos. El acceso quedó bloqueado temporalmente por seguridad.',
      };
    }

    return {
      ok: false,
      statusCode: 401,
      error: 'Correo o contraseña incorrectos. Verifica tus credenciales.',
    };
  }

  // Contraseña temporal vencida (72 h sin asignar la propia)
  if (
    foundUser.debeCambiarPassword &&
    foundUser.temporalDesde &&
    now - Date.parse(foundUser.temporalDesde) > TEMPORAL_VIGENCIA_MS
  ) {
    return {
      ok: false,
      statusCode: 401,
      error:
        'Tu contraseña temporal venció (tenías 72 horas para asignar la tuya). Pide a un administrador que la restablezca en Usuarios.',
    };
  }

  // Acceso correcto: limpiar bloqueos de esta cuenta/IP
  if (lockouts[ipLockKey] || lockouts[acctLockKey]) {
    delete lockouts[ipLockKey];
    delete lockouts[acctLockKey];
    saveLockouts(lockouts);
  }

  const nowIso = new Date().toISOString();
  const ttlMs = payload.rememberMe ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SHORT_MS;
  const expiresIso = new Date(now + ttlMs).toISOString();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);

  users[userIdx] = {
    ...foundUser,
    ultimoAcceso: nowIso,
  };
  saveUsers(users);

  const sessions = loadSessions();
  const otherUsersSessions = sessions.filter((s) => s.userId !== foundUser.id);
  const currentUserSessions = sessions
    .filter((s) => s.userId === foundUser.id)
    .slice(-(MAX_SESSIONS_PER_USER - 1));
  saveSessions([
    ...otherUsersSessions,
    ...currentUserSessions,
    {
      tokenHash,
      userId: foundUser.id,
      createdAt: nowIso,
      expiresAt: expiresIso,
      lastSeenAt: nowIso,
      ip: payload.clientIp,
    },
  ]);

  return {
    ok: true,
    statusCode: 200,
    user: toPublicUser(users[userIdx]),
    token: rawToken,
    expiresAt: expiresIso,
    maxAgeSeconds: Math.floor(ttlMs / 1000),
  };
}

export function getAuthenticatedSession(req: IncomingMessage): {
  authenticated: boolean;
  user?: PublicAuthUser;
  expiresAt?: string;
} {
  const token = extractSessionToken(req);
  if (!token) return { authenticated: false };

  const tokenHash = hashSessionToken(token);
  const sessions = loadSessions();
  const session = sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) return { authenticated: false };

  // Cierre por inactividad: más de 10 minutos sin peticiones
  const ahora = Date.now();
  const ultimo = new Date(session.lastSeenAt || 0).getTime() || 0;
  if (ahora - ultimo > SESSION_IDLE_MS) {
    saveSessions(sessions.filter((s) => s.tokenHash !== tokenHash));
    return { authenticated: false };
  }
  if (ahora - ultimo > SESSION_TOUCH_MS) {
    session.lastSeenAt = new Date(ahora).toISOString();
    saveSessions(sessions);
  }

  const users = loadUsers();
  const user = users.find((u) => u.id === session.userId && u.activo);
  if (!user) return { authenticated: false };

  return {
    authenticated: true,
    user: toPublicUser(user),
    expiresAt: session.expiresAt,
  };
}

export function revokeSessionFromRequest(req: IncomingMessage): void {
  const token = extractSessionToken(req);
  if (!token) return;
  const tokenHash = hashSessionToken(token);
  const sessions = loadSessions();
  const next = sessions.filter((s) => s.tokenHash !== tokenHash);
  if (next.length !== sessions.length) {
    saveSessions(next);
  }
}

export function changeUserPassword(payload: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  currentToken?: string | null;
}): { ok: boolean; statusCode: number; error?: string } {
  const currentPassword = String(payload.currentPassword || '');
  const newPassword = String(payload.newPassword || '');
  const lockKey = `pwdchange::${payload.userId}`;
  const now = Date.now();
  const lockouts = loadLockouts();
  const lockBucket = lockouts[lockKey];

  if (lockBucket && lockBucket.lockedUntil > now) {
    const waitMin = Math.ceil((lockBucket.lockedUntil - now) / 60_000);
    return {
      ok: false,
      statusCode: 429,
      error: `Demasiados intentos fallidos. Intenta nuevamente en ${waitMin} minuto(s).`,
    };
  }

  if (
    currentPassword.length > MAX_PASSWORD_CHARS ||
    newPassword.length > MAX_PASSWORD_CHARS
  ) {
    return {
      ok: false,
      statusCode: 400,
      error: `La contraseña no puede exceder ${MAX_PASSWORD_CHARS} caracteres.`,
    };
  }

  if (newPassword.length < 10) {
    return {
      ok: false,
      statusCode: 400,
      error: 'La nueva contraseña debe tener al menos 10 caracteres.',
    };
  }
  if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'La nueva contraseña debe incluir letras y al menos un número.',
    };
  }
  if (newPassword === currentPassword) {
    return {
      ok: false,
      statusCode: 400,
      error: 'La nueva contraseña debe ser diferente a la actual.',
    };
  }
  if (passwordInicialComun() && newPassword === passwordInicialComun()) {
    return {
      ok: false,
      statusCode: 400,
      error: 'No puedes usar la contraseña inicial: asigna una contraseña personal.',
    };
  }

  const users = loadUsers();
  const idx = users.findIndex((u) => u.id === payload.userId && u.activo);
  if (idx < 0) {
    return { ok: false, statusCode: 404, error: 'Usuario no encontrado.' };
  }

  const user = users[idx];
  if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
    const nextAttempts = (lockBucket?.attempts || 0) + 1;
    lockouts[lockKey] = {
      attempts: nextAttempts,
      lockedUntil: nextAttempts >= MAX_FAILED_ATTEMPTS_IP ? now + LOCKOUT_WINDOW_MS : 0,
      updatedAt: now,
    };
    saveLockouts(lockouts);
    return {
      ok: false,
      statusCode: nextAttempts >= MAX_FAILED_ATTEMPTS_IP ? 429 : 401,
      error:
        nextAttempts >= MAX_FAILED_ATTEMPTS_IP
          ? 'Operación bloqueada temporalmente por intentos fallidos.'
          : 'La contraseña actual es incorrecta.',
    };
  }

  if (lockouts[lockKey]) {
    delete lockouts[lockKey];
    saveLockouts(lockouts);
  }

  const { hash, salt } = hashPassword(newPassword);
  users[idx] = {
    ...user,
    passwordHash: hash,
    passwordSalt: salt,
    debeCambiarPassword: false,
    passwordPropia: true,
    temporalDesde: undefined,
    actualizadoEn: new Date().toISOString(),
  };
  saveUsers(users);

  // Cerrar otras sesiones del mismo usuario excepto la actual
  const keepHash = payload.currentToken ? hashSessionToken(payload.currentToken) : null;
  const sessions = loadSessions();
  saveSessions(
    sessions.filter((s) => s.userId !== payload.userId || (keepHash && s.tokenHash === keepHash)),
  );

  return { ok: true, statusCode: 200 };
}
