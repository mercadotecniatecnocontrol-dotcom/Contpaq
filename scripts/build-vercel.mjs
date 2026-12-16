// Arma la salida para Vercel (Build Output API v3) a partir de dist/ y del servidor.
// Se ejecuta con: npm run build:vercel   (Vercel lo corre solo en cada despliegue)
//
//  .vercel/output/static/                 → index.html, logo, worker y assets públicos
//  .vercel/output/functions/api.func/     → servidor (/api/*) + pantallas internas protegidas
//  .vercel/output/config.json             → rutas y encabezados de seguridad
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, '.vercel', 'output');
const STATIC = path.join(OUT, 'static');
const FUNC = path.join(OUT, 'functions', 'api.func');

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('Falta dist/index.html: corre primero "npm run build".');
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(STATIC, 'assets'), { recursive: true });
fs.mkdirSync(path.join(FUNC, 'private-assets'), { recursive: true });

// 1) Archivos estáticos. Las pantallas internas (private-*.js) NO van aquí: las entrega la
//    función solo a quien tiene sesión, igual que en la PC.
let publicos = 0;
let privados = 0;
for (const f of fs.readdirSync(DIST)) {
  const src = path.join(DIST, f);
  if (f === 'assets' || f === '_headers' || fs.statSync(src).isDirectory()) continue;
  fs.copyFileSync(src, path.join(STATIC, f));
  publicos++;
}
for (const f of fs.readdirSync(path.join(DIST, 'assets'))) {
  const src = path.join(DIST, 'assets', f);
  if (f.endsWith('.map')) continue;
  if (f.startsWith('private-')) {
    fs.copyFileSync(src, path.join(FUNC, 'private-assets', f));
    privados++;
  } else {
    fs.copyFileSync(src, path.join(STATIC, 'assets', f));
    publicos++;
  }
}

// 2) Servidor en un solo archivo
await build({
  entryPoints: [path.join(ROOT, 'server', 'vercelHandler.ts')],
  outfile: path.join(FUNC, 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  legalComments: 'none',
  logLevel: 'warning',
  // Algunas librerías usan require(): se habilita dentro del módulo ESM
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});

fs.writeFileSync(
  path.join(FUNC, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: 'nodejs22.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      maxDuration: 300,
      memory: 1024,
    },
    null,
    2,
  ),
);

// 3) Rutas y encabezados
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const SEGURIDAD = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '0',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': CSP,
};

const config = {
  version: 3,
  routes: [
    // Encabezados para todo lo que NO es /api (el servidor pone los suyos)
    { src: '^/(?!api(?:/|$)).*$', headers: SEGURIDAD, continue: true },
    { src: '^/(?:index\\.html)?$', headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' }, continue: true },
    { src: '^/assets/(?!private-).+$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    // Pantallas internas y API → función
    { src: '^/assets/(private-[A-Za-z0-9_-]+\\.js)$', dest: '/api?__asset=$1' },
    { src: '^/api/(.*)$', dest: '/api?__path=$1' },
    { handle: 'filesystem' },
    { src: '^/.*$', status: 404, dest: '/404.html' },
  ],
};
fs.writeFileSync(path.join(OUT, 'config.json'), JSON.stringify(config, null, 2));
fs.writeFileSync(
  path.join(STATIC, '404.html'),
  '<!doctype html><meta charset="utf-8"><title>No encontrado</title><p style="font-family:sans-serif">Página no encontrada.</p>',
);

console.log(`[Vercel] Listo: ${publicos} archivos públicos, ${privados} pantallas protegidas, función api.`);
