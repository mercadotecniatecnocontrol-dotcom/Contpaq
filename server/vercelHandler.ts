import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApiRequest } from './apiRouter';
import { getAuthenticatedSession } from './auth/authService';
import { flushRemote, remoteReady, syncBeforeRequest } from './storage/supabaseSync';

/**
 * Función única de Vercel. Atiende:
 *  - /api/*                  → el mismo router que usa la PC (server/apiRouter.ts)
 *  - /assets/private-*.js    → pantallas internas, solo con sesión iniciada
 *
 * Diferencias con la PC:
 *  1. Antes de atender, si otra copia del servidor guardó algo en Supabase, se descarga.
 *  2. La respuesta se retiene hasta que todo quedó guardado en Supabase (Vercel congela el
 *     proceso al responder). Si no se pudo guardar, se responde 503 en vez de "listo".
 *  3. Las respuestas JSON grandes se comprimen (límite de Vercel: 4.5 MB por respuesta).
 */

const PRIVATE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'private-assets');
const PRIVATE_ASSET_RE = /^private-[A-Za-z0-9_-]+\.js$/;

let enCurso = 0;

function enviar(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

/** Vercel reescribe /api/x → /api?__path=x y /assets/private-x → /api?__asset=private-x. */
function normalizarUrl(req: IncomingMessage): { asset: string | null } {
  const u = new URL(req.url || '/', 'http://localhost');
  if (u.pathname.startsWith('/assets/private-')) {
    return { asset: u.pathname.slice('/assets/'.length) };
  }
  const asset = u.searchParams.get('__asset');
  if (asset) return { asset };
  const sub = u.searchParams.get('__path');
  if (sub !== null && (u.pathname === '/api' || u.pathname === '/api/')) {
    u.searchParams.delete('__path');
    const qs = u.searchParams.toString();
    req.url = `/api/${sub.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`;
  }
  return { asset: null };
}

async function servirAssetPrivado(req: IncomingMessage, res: ServerResponse, nombre: string): Promise<void> {
  if (!PRIVATE_ASSET_RE.test(nombre)) {
    res.statusCode = 404;
    res.end('Recurso no encontrado');
    return;
  }
  try {
    await remoteReady();
    await syncBeforeRequest(enCurso > 1);
  } catch {
    res.statusCode = 503;
    res.end('Servicio no disponible');
    return;
  }
  if (!getAuthenticatedSession(req).authenticated) {
    res.statusCode = 401;
    res.end('Acceso no autorizado');
    return;
  }
  const archivo = path.join(PRIVATE_DIR, nombre);
  if (!fs.existsSync(archivo)) {
    res.statusCode = 404;
    res.end('Recurso no encontrado');
    return;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.end(fs.readFileSync(archivo));
}

function aceptaGzip(req: IncomingMessage): boolean {
  return /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  enCurso += 1;
  const endOriginal = res.end.bind(res);
  try {
    const { asset } = normalizarUrl(req);
    if (asset) {
      await servirAssetPrivado(req, res, asset);
      return;
    }

    // Retener la respuesta hasta terminar de guardar en Supabase
    let pendiente: { chunk?: string | Buffer } | null = null;
    (res as { end: unknown }).end = (chunk?: string | Buffer) => {
      pendiente = { chunk };
      return res;
    };

    let preparado = true;
    try {
      await remoteReady();
      await syncBeforeRequest(enCurso > 1);
    } catch {
      // remoteReady fallido: el router responde 503 con el motivo. Si falló la sincronización,
      // atender con datos viejos podría pisar cambios de otra copia: se rechaza.
      preparado = false;
    }

    if (!preparado && (await remoteReady().then(() => true, () => false))) {
      enviar(res, 503, { ok: false, error: 'No fue posible leer la base de datos. Intenta de nuevo en unos segundos.' });
    } else {
      const atendido = await handleApiRequest(req, res);
      if (!atendido) enviar(res, 404, { ok: false, error: 'Ruta no encontrada.' });
    }

    const errorGuardado = await flushRemote();
    if (errorGuardado) {
      // eslint-disable-next-line no-console
      console.error(`[Vercel] ${errorGuardado}`);
      enviar(res, 503, {
        ok: false,
        error: 'No se pudo guardar en la base de datos. Recarga la página e intenta de nuevo.',
      });
    }

    (res as { end: unknown }).end = endOriginal;
    let cuerpo = (pendiente as { chunk?: string | Buffer } | null)?.chunk;
    const tipo = String(res.getHeader('Content-Type') || '');
    if (
      cuerpo !== undefined &&
      /json|text\//i.test(tipo) &&
      aceptaGzip(req) &&
      (typeof cuerpo === 'string' ? cuerpo.length : cuerpo.length) > 1024
    ) {
      cuerpo = zlib.gzipSync(typeof cuerpo === 'string' ? Buffer.from(cuerpo, 'utf-8') : cuerpo, { level: 6 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', String(cuerpo.length));
      res.setHeader('Vary', 'Origin, Accept-Encoding');
    }
    endOriginal(cuerpo);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[Vercel] Error no controlado: ${(err as Error).message}`);
    (res as { end: unknown }).end = endOriginal;
    if (!res.headersSent) {
      try {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        endOriginal(JSON.stringify({ ok: false, error: 'Error interno del servidor' }));
      } catch {
        // ignorar
      }
    }
  } finally {
    enCurso -= 1;
  }
}
