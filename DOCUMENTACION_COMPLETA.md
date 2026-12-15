# Documentación Técnica y Funcional Completa — Módulo Fiscal SAT (Portal Operativo Tecnocontrol)

> **Propósito de este documento:** Referencia exhaustiva, autónoma y actualizada al **24 de noviembre de 2026**, diseñada para entregar contexto completo a un ingeniero o asistente de IA (Claude) sobre cada archivo, pantalla, componente, endpoint, fórmula fiscal, motor local de IA, flujo de seguridad, decisión de negocio y deuda técnica conocida del repositorio `c:\Users\Usuario\Desktop\contpaq`.

---

## 1. Visión General y Stack Tecnológico

**Portal Operativo Tecnocontrol — Módulo Fiscal SAT** es una aplicación web full-stack (SPA en React + API REST embebida en Node.js) orientada al control fiscal mexicano (SAT CFDI 3.3 / 4.0, IVA en flujo, ISR, Conciliación Visor SAT, indicadores de riesgo Art. 69-B / REP, bóveda de e.firma FIEL, expediente de documentos oficiales, vinculación con **Aspel SAE** y asistente conversacional fiscal 100% local sin llamadas a APIs externas de LLM).

### 1.1 Stack exacto (`package.json`)

| Capa | Tecnología / Paquete | Versión | Uso principal |
| :--- | :--- | :--- | :--- |
| **UI / SPA** | `react`, `react-dom` | `^19.1.0` | Interfaz reactiva con `React.StrictMode` y carga diferida (`React.lazy`) del shell autenticado |
| **Lenguaje** | `typescript` | `~5.8.3` | Tipado estricto (`strict: true`) sobre `src/`, `server/` y `vite.config.ts` |
| **Bundler / Servidor LAN** | `vite`, `@vitejs/plugin-react` | `^6.3.5`, `^4.5.0` | Compilación con code-splitting público/privado y servidor de producción LAN (`vite preview`) que monta la API Node |
| **Estilos** | `tailwindcss`, `@tailwindcss/vite` | `^4.1.7` | Tailwind CSS v4 + animaciones personalizadas y reglas `@media print` en `src/index.css` |
| **Gráficas** | `recharts` | `^2.15.3` | Gráficas de barras/áreas/líneas en Dashboard, Indicadores, Consumo y Asistente |
| **Iconografía** | `lucide-react` | `^0.511.0` | Iconos SVG en toda la interfaz |
| **Hojas de cálculo** | `xlsx` (tarball oficial SheetJS CDN) | `0.20.3` | Exportación `.xlsx` sanitizada y lectura de Excel/CSV en el analizador de documentos |
| **Archivos ZIP / Office** | `jszip` | `^3.10.2` | Extracción de XMLs en lote, lectura de `.docx`/`.pptx` y generación de paquetes `.zip` |
| **Extracción PDF** | `pdfjs-dist` | `^6.5.438` | Lectura de texto de PDFs en cliente vía worker local (`pdf.worker.min.mjs`) |
| **Backend API** | Node.js nativo (`node:http`, `node:crypto`, `node:fs`) | Nativo | API REST en `/api/*`, autenticación PBKDF2-SHA512, bóveda AES-256-GCM y almacenamiento JSON atómico |

### 1.2 Scripts de ejecución (`package.json`)

- `npm run dev`: Levanta Vite en `http://127.0.0.1:3000` con middleware de backend `/api/*` y firewall de rutas de desarrollo.
- `npm run build`: Ejecuta `tsc -b && vite build`, generando `dist/` con chunks separados en públicos (`app-*.js`, `c-*.js`) y privados (`private-*.js`).
- `npm run preview` / `npm run start:lan`: Compila y levanta `vite preview --host 0.0.0.0 --port 3000` (despliegue real actual en la red local `http://localhost:3000/` y `http://192.168.0.178:3000/`).
- `npm run server`: Compila `server/index.ts` con `esbuild` a `server/.dist/index.cjs` y levanta solo la API REST en `http://127.0.0.1:4000` (standalone, sin servir frontend estático).

---

## 2. Mapa Completo del Repositorio (66 archivos fuente · 32,985 líneas)

> No incluye `node_modules/`, `dist/`, `.git/`, `package-lock.json`, `tsconfig.tsbuildinfo` ni los JSON generados en `server/data/`.

### 2.1 Raíz, configuración e infraestructura

| Archivo | Líneas | Responsabilidad |
| :--- | ---: | :--- |
| `package.json` | 33 | Dependencias y scripts `dev`, `server`, `build`, `preview`, `start:lan` |
| `tsconfig.json` | 21 | Configuración TypeScript única (`ES2022`, `DOM`, `strict: true`, incluye `src`, `server`, `vite.config.ts`) |
| `vite.config.ts` | 321 | Plugin `tecnocontrolBackendApi` (monta `/api/*` y firewall estático dev/preview), `injectProductionCsp`, gate 401 para `/assets/private-*`, `manualChunks` (`v1`–`v4`) |
| `index.html` | 22 | Documento raíz HTML (`lang="es"`), favicon `./logotecno.png`, carga fuentes `Inter` y `JetBrains Mono` |
| `public/_headers` | 9 | Cabeceras de seguridad para hosting estático (HSTS, CSP, XFO, COOP/CORP) |
| `public/logotecno.png` | binario | Logotipo oficial Tecnocontrol (surtidor/control industrial) |
| `public/pdf.worker.min.mjs` | 1.27 MB | Worker local de respaldo para `pdfjs-dist` |
| `.gitignore` | 13 | Excluye `node_modules`, `dist`, `server/.dist`, `server/data/*` (salvo `.gitkeep`), `**/.vault_master.key`, `*.key`, `*.cer`, `*.pem`, `.env*` |
| `.github/workflows/deploy-pages.yml` | 51 | Workflow heredado para publicar `dist/` en GitHub Pages (ver sección 13: incompatible con `/api/*`) |
| `supabase/security_hardening.sql` | 142 | Script SQL de referencia para futura migración a PostgreSQL/Supabase (RLS en 15 tablas, funciones `SECURITY DEFINER`, bitácora inmutable, RPC de IVA) |
| `README.md` | 48 | Documentación breve inicial del proyecto |

### 2.2 Backend (`server/` — 10 archivos · 3,051 líneas)

| Archivo | Líneas | Responsabilidad |
| :--- | ---: | :--- |
| `server/index.ts` | 30 | Servidor HTTP standalone opcional en puerto `4000` (delega a `handleApiRequest`) |
| `server/apiRouter.ts` | 848 | Router REST principal `/api/*` (16 endpoints), CORS dinámico LAN, anti-CSRF por `Origin`, rate-limit, cuerpo máximo 18 MB |
| `server/auth/authService.ts` | 480 | Usuarios (`auth_users.json`), sesiones (`sessions.json`), bloqueos (`lockouts.json`), PBKDF2-SHA512 120k, `timingSafeEqual`, cookie HttpOnly `tc_fiscal_session` |
| `server/crypto/efirmaVault.ts` | 494 | Bóveda cifrada `vault.enc.json` (AES-256-GCM + PBKDF2-SHA512 100k), llave maestra fuera del repo, validación criptográfica real X.509 + PKCS#8 + reto SHA-256 `.cer` ↔ `.key` |
| `server/security/tenantAccess.ts` | 397 | Aislamiento multi-empresa y RBAC por empresa: `getAuthorizedEmpresaRoles`, `resolveAuthorizedTargetEmpresa`, `filterStateForUser`, `mergeScopedStateUpdate` (bitácora append-only) |
| `server/security/apiFirewall.ts` | 91 | Cabeceras HTTP de API, rate-limit en memoria (180 req/min/IP), inspección WAF (`detectSecurityThreat`) y helpers heredados |
| `server/storage/fileDatabase.ts` | 188 | Adaptador `NodeFileStorageAdapter` sobre `server/data/fiscal_db.json`, normalización de perfil titular (`C.P. Nayra Mendoza`) y semilla temporal filtrada para **Hedma Tecno Control** |
| `server/sat/satWebService.ts` | 341 | Generación de vista previa SOAP 1.1 WS-Security, jobs de sincronización/histórico SAT (actualmente locales/stub) e importación masiva en lote `importCfdiBatchOnServer` |
| `server/contable/aspelSaeConnector.ts` | 33 | Conector Aspel SAE en espera de credenciales reales Firebird/SQL Server (registra consulta en bitácora sin fabricar pólizas) |
| `server/node-shims.d.ts` | 257 | Declaraciones ambientales mínimas de tipos Node (`http`, `fs`, `os`, `path`, `crypto`, `events`, `Buffer`, `process`) |

### 2.3 Frontend — Núcleo, Estado, Tipos y Datos (`src/`)

| Archivo | Líneas | Responsabilidad |
| :--- | ---: | :--- |
| `src/main.tsx` | 14 | Punto de entrada: ejecuta `initRuntimeSecurity()`, monta `<FiscalProvider><App /></FiscalProvider>` en `<StrictMode>` |
| `src/App.tsx` | 77 | Gate de autenticación (`authLoading` → `LoginPage` → `dataLoading` → pantalla de reintento si `!backendOnline` → `React.lazy(() => import('./AuthenticatedShell'))`) |
| `src/AuthenticatedShell.tsx` | 104 | Layout autenticado: `Sidebar`, `TopBar`, `<main>` con switch de las 16 rutas, `CfdiDetailModal`, `PdfRepresentationModal`, `FloatingAssistant` y toast flotante |
| `src/index.css` | 505 | Tailwind v4, fuentes, paleta, 21 clases de animación/microinteracción, scrollbar y bloque `@media print` completo |
| `src/types/fiscal.ts` | 401 | Contrato completo de tipos de las 15 entidades fiscales (`FiscalDatabaseState`, `Cfdi`, `CfdiPago`, `Empresa`, `FiscalRoute`, etc.) |
| `src/context/FiscalContext.tsx` | 1,652 | Estado global de la app, sesión, navegación hash `#fiscal/<ruta>`, presets entre vistas, mutaciones CRUD, asistente en sesión y sincronización remota |
| `src/data/mockSeed.ts` | 2,419 | Generador determinístico de datos ficticios (consumido únicamente en backend por `fileDatabase.ts`, filtrado a `emp-hedma`; no se empaqueta en el frontend) |
| `src/vite-env.d.ts` | 2 | Tipos de cliente Vite (`vite/client`) |

### 2.4 Frontend — Componentes de Layout y Compartidos (`src/components/` — 11 archivos · 2,079 líneas)

| Archivo | Líneas | Responsabilidad |
| :--- | ---: | :--- |
| `src/components/layout/Sidebar.tsx` | 228 | Menú lateral fijo (desktop `w-64`) y drawer móvil con 5 grupos / 16 rutas filtradas por rol + punto pulsante de cancelaciones |
| `src/components/layout/TopBar.tsx` | 477 | Barra superior sticky: selector rápido de empresa, botón "Explicar esta página", toggle "Ocultar montos", campana de notificaciones + preferencias, y menú de perfil (solo Cerrar sesión) |
| `src/components/layout/FloatingAssistant.tsx` | 304 | Burbuja/panel flotante del Asistente Tecno accesible desde cualquier pantalla, con adjunto de archivos y expansión a pantalla completa |
| `src/components/shared/CfdiDetailModal.tsx` | 467 | Drawer lateral derecho de detalle completo de un CFDI: cabecera, emisor/receptor, importes, conceptos, relaciones, pagos REP, nómina, Carta Porte, vínculo Aspel SAE, descarga XML y vista PDF |
| `src/components/shared/PdfRepresentationModal.tsx` | 208 | Modal de representación impresa de CFDI con botones de descarga XML e impresión/PDF limpia |
| `src/components/shared/AssistantMessageView.tsx` | 349 | Renderizador enriquecido de respuestas del asistente (texto formateado, tablas exportables a Excel, gráficas Recharts, tarjetas de indicadores IA aprobables y botones de navegación) |
| `src/components/shared/ColumnConfigMenu.tsx` | 102 | Menú popover para mostrar/ocultar columnas de tablas (`CfdisPage`, `IvaPage`, `IsrPage`) |
| `src/components/shared/Money.tsx` | 75 | Formateador animado de moneda con soporte global para `ocultarMontos` (`•••••`) |
| `src/components/shared/AnimatedNumber.tsx` | 41 | Animación suave `requestAnimationFrame` para contadores numéricos |
| `src/components/shared/StatusBadge.tsx` | 74 | Insignias visuales reutilizables (`success`, `warning`, `danger`, `info`, `neutral`) + helper `estatusSatBadge` |
| `src/components/shared/RoleGuard.tsx` | 48 | Barrera visual por rol (`allowedRoles`) con pantalla de acceso restringido y botón de retorno |

### 2.5 Frontend — Páginas (`src/pages/` — 16 archivos · 10,270 líneas)

| Archivo | Líneas | Ruta (`#fiscal/...`) | Módulo |
| :--- | ---: | :--- | :--- |
| `src/pages/LoginPage.tsx` | 282 | *(sin sesión)* | Inicio de sesión corporativo con "Mantener sesión 7 días" |
| `src/pages/DashboardPage.tsx` | 729 | `#fiscal/dashboard` | Panorama ejecutivo: KPIs, gráfica anual, Opinión SAT, cancelaciones y Aspel SAE |
| `src/pages/AsistentePage.tsx` | 704 | `#fiscal/asistente` | Asistente Tecno a pantalla completa, carga multi-archivo, historial local y mapa de guías |
| `src/pages/SincronizacionPage.tsx` | 760 | `#fiscal/sincronizacion` | Carga masiva XML/ZIP (drag & drop), descarga SAT manual e histórica, bitácora de descargas |
| `src/pages/CfdisPage.tsx` | 1,170 | `#fiscal/emitidos` y `#fiscal/recibidos` | Gestor de CFDIs Emitidos y Recibidos (5 KPIs, filtros avanzados, 17 columnas, efecto fiscal, descarga masiva) |
| `src/pages/IvaPage.tsx` | 911 | `#fiscal/iva` | Cédula IVA mensual (4 acordeones), tabla de flujo PUE/PPD, exclusión manual con motivo y Excel |
| `src/pages/IsrPage.tsx` | 884 | `#fiscal/isr` | Cédula ISR (Anterior/Periodo/Acumulado, 3 acordeones), deducciones, exclusiones automáticas y Excel |
| `src/pages/VisorSatPage.tsx` | 813 | `#fiscal/visor` | Conciliación SAT vs Portal, comparativa Ingresos/IVA, 4 alertas lado a lado y descarga de faltantes |
| `src/pages/IndicadoresPage.tsx` | 1,364 | `#fiscal/indicadores` | Indicadores financieros (Flujo/Facturado, Top 5, Antigüedad CxC/CxP) + 13 reglas SAT + constructor de reglas IA |
| `src/pages/DocumentosPage.tsx` | 452 | `#fiscal/documentos` | Expediente de Datos Fiscales (CSF, Opinión SAT 32-D, Opinión IMSS), vista previa e impresión en 1 hoja |
| `src/pages/VinculacionesPage.tsx` | 400 | `#fiscal/vinculaciones` | Vinculaciones CFDI ↔ pólizas Aspel SAE y estado del agente SAE |
| `src/pages/ContablePage.tsx` | 210 | `#fiscal/contable` | ADD y bitácora de sincronizaciones contables Aspel SAE |
| `src/pages/ConsumoPage.tsx` | 253 | `#fiscal/consumo` | Monitoreo de uso: CFDIs, consultas IA, almacenamiento MB y gráfica histórica por ejercicio |
| `src/pages/EmpresasPage.tsx` | 577 | `#fiscal/empresas` | Administración de empresas (RFC, régimen, CP), favoritas, Vista Tarjetas y Vista Lista |
| `src/pages/EfirmaPage.tsx` | 419 | `#fiscal/efirma` | Resguardo y validación de e.firma (`.cer`/`.key`/contraseña), vigencias y alertas 30/15/5 días |
| `src/pages/UsuariosPage.tsx` | 330 | `#fiscal/usuarios` | Usuarios por empresa, invitaciones, roles y bitácora de auditoría |

### 2.6 Frontend — Servicios y Utilidades (`src/services/` y `src/utils/` — 13 archivos · 11,337 líneas)

| Archivo | Líneas | Responsabilidad |
| :--- | ---: | :--- |
| `src/services/fiscalCalculations.ts` | 1,915 | Motor de cálculo fiscal: IVA flujo, Cédula IVA, ISR flujo, Cédula ISR, Resumen Mensual, Conciliación SAT, Visor SAT, Indicadores Financieros, 13 reglas predefinidas + personalizadas, PPD pendientes y efecto por fila |
| `src/services/fiscalRepository.ts` | 543 | Cliente HTTP hacia `/api/*` (auth, state, health, efirma upload/status, SAT sync/historical/soap/import-batch, Aspel sync) |
| `src/services/nluEngine.ts` | 751 | Motor NLU en español mexicano: normalización, jerga/abreviaturas, corrección fonética y Damerau-Levenshtein, detección de 39 temas, meses, años y filtro fuera de tema |
| `src/services/assistantEngine.ts` | 1,673 | Orquestador del Asistente Tecno: memoria conversacional, firewall de entrada, resolución de los 39 temas, búsqueda por UUID/folio/RFC/fuzzy, constructor de indicadores en lenguaje natural y sugerencias contextuales |
| `src/services/pageGuideEngine.ts` | 1,225 | Catálogo exhaustivo de las 16 pantallas (`PAGE_GUIDE_CATALOG`) + detector de preguntas "explícame esta página" + inyección de telemetría en vivo |
| `src/services/documentAnalyzer.ts` | 2,720 | Analizador universal de documentos (XML CFDI, ZIP, PDF, XLSX/XLS, CSV, DOCX, PPTX, Metadatos SAT `~`, JSON, TXT), clasificación fiscal, conciliación automática contra el portal y Q&A sobre archivos adjuntos |
| `src/services/documentComprehension.ts` | 1,132 | Comprensión estructurada de texto y hojas de cálculo: segmentación, extracción DOCX/PPTX, métricas/entidades/fechas, recuperación de pasajes relevantes y agregación Group-By de tablas |
| `src/services/pdfExtractor.ts` | 99 | Extracción de texto por página con `pdfjs-dist`, detección de PDF escaneado y reconstrucción de líneas por coordenadas Y/X |
| `src/utils/xmlParser.ts` | 436 | Parser DOM de CFDI 3.3 y 4.0 (Emisor, Receptor, TimbreFiscalDigital, Impuestos, Pagos 2.0/1.0, Nómina 1.2, Carta Porte 2.0–3.1, Conceptos y CfdiRelacionados) |
| `src/utils/zipProcessor.ts` | 243 | Extracción segura de `.xml` y `.zip` (límites 25 MB / 50 MB / 500 archivos, anti-Zip-Slip), procesamiento por lotes de 40 sin bloquear UI y detección automática de RFC sugerido |
| `src/utils/security.ts` | 270 | Anti-SQLi/XSS/Path Traversal (`detectSecurityThreat`), sanitizadores de texto/RFC/email/URL/archivo, anti-Formula Injection Excel (`sanitizeExcelCell`), anti-XXE (`assertSafeXml`), `safeJsonParse` anti-Prototype Pollution y `stripSensitiveSecrets` |
| `src/utils/format.ts` | 186 | Formateo de moneda MXN/USD/EUR, números, fechas cortas/largas, `shortUuid`, años disponibles, `daysUntil` y catálogos SAT oficiales (`CATALOGO_REGIMEN`, `CATALOGO_FORMA_PAGO`, `CATALOGO_USO_CFDI`, `CATALOGO_TIPO_CFDI`, `CATALOGO_TIPO_RELACION`, `CATALOGO_ROLES`) |
| `src/utils/exportExcel.ts` | 101 | Exportación a `.xlsx` sanitizada, reconstrucción XML individual (`downloadSingleCfdiXml`) y descarga masiva `.zip` (`downloadMultipleCfdisBundle`) |
| `src/utils/runtimeProtection.ts` | 89 | Anti-clickjacking en cliente, aviso anti Self-XSS en consola, bloqueo de atajos `F12`/`Ctrl+Shift+I/J/C`/`Ctrl+U` (clic derecho habilitado normalmente) |

---

## 3. Arquitectura de Arranque, Seguridad HTTP y Build (`vite.config.ts`)

### 3.1 Modelo de despliegue real
- La aplicación **no es una SPA puramente estática**: el servidor Node que corre dentro de `vite preview --host 0.0.0.0 --port 3000` (o `vite` en desarrollo) atiende simultáneamente:
  1. Todos los endpoints **`/api/*`** mediante `handleApiRequest` (`server/apiRouter.ts`).
  2. La entrega filtrada de archivos estáticos compilados desde `dist/`.

### 3.2 Aislamiento de bundles privados y Firewall de estáticos (`vite.config.ts`)
- **Code-splitting público vs privado (`rollupOptions.output`):**
  - Entrada pública: `assets/app-[hash].js` (`src/main.tsx`, `App.tsx`, `LoginPage.tsx`, `FiscalContext.tsx`, `fiscalRepository.ts`).
  - Librerías de terceros divididas en chunks `v1` (`recharts`/`d3`), `v2` (`xlsx`), `v3` (`pdfjs-dist`) y `v4` (`lucide-react`) → emitidas como `assets/c-[hash].js`.
  - Todo módulo que pertenezca a `AuthenticatedShell.tsx`, `src/pages/*` (excepto `LoginPage.tsx`), `src/services/*` (excepto `fiscalRepository.ts`) o `src/components/*` se empaca bajo el prefijo **`assets/private-[hash].js`**.
- **Gate HTTP 401 en `preview` (`vite.config.ts:196-202`):**
  - Cualquier solicitud a `/assets/private-*` valida `getAuthenticatedSession(req)`. Sin cookie válida responde **`401 Acceso no autorizado`** con `Cache-Control: private, no-store`.
  - Allowlist estricta: solo permite `/`, `/index.html`, `/logotecno.png`, `/pdf.worker.min.mjs` y `/assets/[a-zA-Z0-9._-]+.(js|mjs|css|woff2?|png|svg|ico)`. Bloquea explícitamente `/server`, `/src`, `/dist`, `/@fs`, `/@vite`, `/node_modules`, `/supabase`, `/.`, `/_headers`, `*.map`, caracteres nulos, `\` y `..` (con decodificación doble).
- **Content-Security-Policy (CSP) en producción (`vite.config.ts:8-21`):**
  - `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` (inyectada por HTTP header y por `<meta>` en `dist/index.html`).
- **Cabeceras de seguridad en documentos:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none`.

---

## 4. Backend Node.js — API REST, Autenticación, Bóveda y Persistencia

### 4.1 Inventario completo de endpoints (`/api/*` en `server/apiRouter.ts`)

Todos los endpoints aplican:
- Rate-limit en memoria: **180 req/min por IP** (`req.socket.remoteAddress`).
- Límite de tamaño de cuerpo: **18 MB** (`MAX_BODY_BYTES`).
- CORS dinámico para orígenes locales/LAN (`localhost`, `127.0.0.1`, `192.168.*`, `10.*`, `172.16-31.*`) con `Access-Control-Allow-Credentials: true`.
- Verificación anti-CSRF por `Origin` en `POST`/`PUT`/`DELETE`/`PATCH`.
- Cabeceras `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate`.

| # | Método y Ruta | Auth | Roles permitidos | Propósito y comportamiento |
| :-: | :--- | :---: | :--- | :--- |
| 1 | `GET /api/health` | Opcional | Público (mínimo) / Sesión (detallado) | Sin sesión devuelve `{ ok: true, status: 'online' }`. Con sesión devuelve estadísticas de almacenamiento y estado público de bóveda FIEL (solo si el rol en la empresa es `propietario`). |
| 2 | `GET /api/auth/me` | No | Todos | Valida la cookie `tc_fiscal_session` o header `Bearer` y devuelve `{ authenticated, user, expiresAt }`. |
| 3 | `POST /api/auth/login` | No | Todos | Verifica WAF en correo, bloqueos en `lockouts.json`, valida PBKDF2-SHA512 con mitigación de timing attacks, emite cookie `HttpOnly; SameSite=Lax` (8h o 7d si `rememberMe`) y registra evento en `bitacora`. |
| 4 | `POST /api/auth/logout` | Opcional | Todos | Revoca el token en `sessions.json`, limpia cookie (`Max-Age=0`) y registra cierre de sesión en `bitacora`. |
| 5 | `POST /api/auth/change-password` | Sí | Cualquier autenticado | Valida contraseña actual y requisitos (≥8 chars, letras + número, distinta a actual), actualiza hash en `auth_users.json` y revoca otras sesiones del mismo usuario. *(Nota: el botón en `TopBar` fue retirado de la UI por solicitud del usuario, aunque el endpoint sigue activo en backend.)* |
| 6 | `GET /api/state` | Sí | Todos | Carga `fiscal_db.json` y lo filtra estrictamente con `filterStateForUser(fullState, sessionUser)` según empresas asignadas y rol en cada empresa. |
| 7 | `PUT /api/state` | Sí | `propietario`, `contador`, `pagos` | Fusiona cambios de forma aislada con `mergeScopedStateUpdate` (jamás toca empresas ajenas, protege `usuarios`/`efirmas`, impide borrar `bitacora`) y devuelve el estado filtrado guardado. |
| 8 | `POST /api/reset` | Sí | Solo `propietario` global | Restaura `fiscal_db.json` ejecutando `createCleanInitialState()`. Exige ser propietario de todas las empresas existentes. |
| 9 | `GET /api/efirma/status` | Sí | `propietario` | Devuelve metadatos de `state.efirmas` y estado público de bóveda (`configuredInVault`, SHA-256 truncados, vigencia) de la empresa autorizada. |
| 10 | `POST /api/efirma/upload` | Sí | `propietario` | Recibe `{ empresaId, cerFileName, cerBase64, keyFileName, keyBase64, password }`. Ejecuta validación criptográfica real en `efirmaVault.ts`, guarda cifrado en `vault.enc.json`, actualiza metadatos en `state.efirmas` y escribe `bitacora`. |
| 11 | `POST /api/sat/sync` | Sí | `propietario`, `contador` | Ejecuta `executeSatSyncJobOnServer`: arma sobre SOAP local, actualiza `fecha_corte_sat`, agrega registro `DescargaSat` y bitácora *(actualmente stub local, no hace petición HTTP real al SAT)*. |
| 12 | `GET /api/sat/soap-preview` | Sí | `propietario`, `contador` | Devuelve vista previa del sobre SOAP 1.1 de autenticación SAT WS Descarga Masiva v1.5. |
| 13 | `POST /api/sat/historical` | Sí | `propietario`, `contador` | Recibe `{ empresaId, years }` (enteros `2015..2030`) y registra solicitudes históricas por ejercicio *(actualmente stub local)*. |
| 14 | `POST /api/sat/import-batch` | Sí | `propietario`, `contador`, `pagos` | Recibe `{ empresaId, sourceLabel, items }` y realiza upsert en lote en backend (`importCfdiBatchOnServer`). *(Actualmente el cliente `FiscalContext.importManualCfdis` aún usa `PUT /api/state` en lugar de este endpoint.)* |
| 15 | `GET /api/calculos/fiscal` | Sí | `propietario`, `contador`, `consulta` | Ejecuta en servidor `getResumenMensual`, `getCedulaIvaPeriodo`, `getCedulaIsrPeriodo`, `getVisorSatAuditoria`, `getIndicadoresFinancieros` y `evaluateIndicadores` para `periodo` (`YYYY-MM`). *(Actualmente el frontend calcula en cliente.)* |
| 16 | `POST /api/aspel/sync` | Sí | `propietario`, `contador` | Ejecuta `syncAspelPendingOnServer` (registra consulta en bitácora y devuelve `linkedCount: 0` en espera de credenciales Firebird/SQL Server reales). |

### 4.2 Autenticación, sesiones y bloqueos (`server/auth/authService.ts`)
- **Archivos en `server/data/` (ignorados por Git):**
  - `auth_users.json`: cuentas con `passwordHash` (PBKDF2-SHA512, 120,000 iteraciones, 64 bytes) y `passwordSalt` (16 bytes aleatorios).
  - `sessions.json`: almacena únicamente `SHA-256(token)` (32 bytes aleatorios en hex entregados al navegador vía cookie `tc_fiscal_session`).
  - `lockouts.json`: bloqueos persistidos por IP+correo (5 intentos → 5 min) y por cuenta (8 intentos → 10 min).
- **Usuario titular inicial:** `contabilidad@tecnocontrol.com.mx` (`C.P. Nayra Mendoza`, `id: 'usr-nayra-mendoza'`, `rol: 'propietario'`). En el primer arranque sin `auth_users.json`, toma `FISCAL_ADMIN_PASSWORD` (si ≥ 10 chars) o genera una contraseña aleatoria criptográficamente segura mostrada en consola (sin contraseñas fijas en el código).
- **Mitigación de enumeración:** Si el usuario no existe, ejecuta igualmente PBKDF2 contra `DUMMY_HASH`/`DUMMY_SALT` y compara con `crypto.timingSafeEqual`.

### 4.3 Bóveda criptográfica de e.firma (`server/crypto/efirmaVault.ts`)
- **Llave maestra externa al repositorio:** Lee `TECNOCONTROL_VAULT_MASTER_KEY` (≥ 32 chars) o genera/lee `.vault_master.key` en `%LOCALAPPDATA%\TecnocontrolFiscal\` (Windows) / `~/.tecnocontrol-fiscal/` (Linux/macOS), con fallback a `os.tmpdir()`.
- **Validación criptográfica real (6 pasos):**
  1. Verifica extensiones `.cer`/`.key`, tamaño mínimo ≥ 128 bytes y contraseña ≥ 4 chars.
  2. Parsea certificado real `new crypto.X509Certificate(cerBuffer)` (DER o PEM, sin fallbacks simulados).
  3. Rechaza CSD por texto en `subject`/nombre de archivo y valida `digitalSignature` en `keyUsage`.
  4. Valida fechas reales `validFrom` / `validTo` contra `Date.now()` y convierte el serial hexadecimal SAT de 40 hex chars a número de serie ASCII de 20 dígitos.
  5. Extrae RFC del certificado y exige coincidencia exacta con `expectedRfc` de la empresa activa.
  6. Rechaza llaves `.key` sin cifrar, descifra la llave PKCS#8 (DER o PEM) con la contraseña, y prueba correspondencia matemática `.key ↔ .cer` mediante triple verificación: `x509.checkPrivateKey(privateKey)` + igualdad `timingSafeEqual` de llaves públicas SPKI + firma y verificación SHA-256 de un reto aleatorio de 32 bytes.
- **Almacenamiento cifrado:** Cifra `{ cerBase64, keyBase64, password, storedAt }` con **AES-256-GCM** (IV de 12 bytes, authTag de 16 bytes) usando clave derivada por registro mediante **PBKDF2-SHA512 (100,000 iteraciones, salt de 16 bytes)** y guarda en `server/data/vault.enc.json` (`mode: 0o600`). En `fiscal_db.json` jamás se guardan bytes de `.cer`, `.key` ni contraseñas (`stripSensitiveSecrets`).

### 4.4 Persistencia y estado actual de datos (`server/storage/fileDatabase.ts`)
- Persiste en `server/data/fiscal_db.json` mediante escritura temporal + `fs.renameSync` con caché en memoria (`this.cache`).
- Ejecuta `normalizeSingleNayraProfile` (filtra `LEGACY_DEMO_USER_EMAILS` y garantiza que `contabilidad@tecnocontrol.com.mx` sea `C.P. Nayra Mendoza` con rol `propietario`) y `stripSensitiveSecrets` antes de escribir.
- **Datos actuales (carga temporal de muestra solicitada por el usuario):** `createCleanInitialState()` toma `createInitialSeed()` de `src/data/mockSeed.ts` y lo filtra **exclusivamente a `emp-hedma`** (`Hedma Tecno Control`, RFC temporal `HTE140318KQ9`, C.P. `76125`, Régimen `601`, único usuario `C.P. Nayra Mendoza`, 82 CFDIs Ene–Nov 2026, 15 pagos REP, 33 conceptos, 2 relaciones, 1 e.firma, 3 documentos oficiales, 7 descargas SAT, 5 notificaciones, 1 configuración Aspel SAE 9.0, 2 registros EFOS 69-B y consumo 2022–2026). Cuando se entreguen datos reales, bastará reemplazar `createCleanInitialState()` por un estado en blanco y reiniciar el servidor.

---

## 5. Modelo de Datos (`src/types/fiscal.ts`)

El estado raíz `FiscalDatabaseState` espeja 1:1 las **15 tablas** previstas para el esquema `fiscal` en Supabase:

| Colección en `FiscalDatabaseState` | Tipo TypeScript | Campos principales y propósito |
| :--- | :--- | :--- |
| `empresas` | `Empresa[]` | `id`, `rfc`, `razon_social`, `regimen`, `regimen_descripcion`, `tipo_persona` (`moral`\|`fisica`), `favorita`, `ultimo_acceso`, `codigo_postal` |
| `usuarios` | `UsuarioEmpresa[]` | `id`, `usuario_id`, `empresa_id`, `nombre`, `correo`, `rol`, `invitado_por`, `invitado_en`, `aceptado_en` (`null` = invitación pendiente) |
| `efirmas` | `Efirma[]` | Solo metadatos: `empresa_id`, `numero_serie`, `rfc_certificado`, `vigencia_desde`, `vigencia_hasta`, `estado` (`activa`\|`por_vencer`\|`vencida`\|`no_cargada`), `actualizada_en`, `actualizada_por` |
| `descargas` | `DescargaSat[]` | Bitácora de solicitudes SAT/cargas masivas: `periodo`, `tipo` (`emitidos`\|`recibidos`\|`ambos`), `formato` (`xml`\|`metadata`), `fecha_ini/fin`, `id_solicitud_sat`, `estado`, conteos y `error` |
| `cfdis` | `Cfdi[]` | Comprobantes SAT: `uuid`, `empresa_id`, `direccion` (`E`\|`R`), `tipo` (`I`\|`E`\|`P`\|`N`\|`T`), `version` (`4.0`\|`3.3`), `serie`, `folio`, fechas (`fecha_emision`, `fecha_timbrado`, `fecha_fiscal`), emisor/receptor + regímenes, `uso_cfdi`, `metodo_pago` (`PUE`\|`PPD`\|`''`), `forma_pago`, `moneda` (`MXN`\|`USD`\|`EUR`), `tipo_cambio`, `subtotal`, `descuento`, `total`, `total_mxn`, impuestos (`iva_trasladado`, `iva_retenido`, `isr_retenido`, `ieps` almacenados en MXN), `estatus_sat`, `origen`, campos Aspel SAE (`estatus_contable`, `poliza_aspel`, `fecha_poliza`, `cuenta_contable`), banderas Visor (`solo_en_sat`, `solo_en_portal`) y sub-objetos opcionales `nomina_info` / `carta_porte_info` |
| `relaciones` | `CfdiRelacion[]` | `uuid`, `uuid_relacionado`, `tipo_relacion` (`01`, `03`, `04`, `07`, etc.) |
| `pagos` | `CfdiPago[]` | Complementos REP: `uuid_pago`, `uuid_documento`, `num_parcialidad`, `saldo_anterior`, `importe_pagado`, `saldo_insoluto`, `fecha_pago`, `fecha_emision_rep`, `forma_pago` |
| `conceptos` | `CfdiConcepto[]` | Partidas por `uuid`: `clave_prod_serv`, `descripcion`, `cantidad`, `unidad`, `valor_unitario`, `importe`, `objeto_imp` (`01`\|`02`\|`03`) |
| `ajustes` | `ImpuestoAjuste[]` | Exclusiones/inclusiones manuales en IVA o ISR: `empresa_id`, `uuid`, `impuesto` (`iva`\|`isr`), `periodo`, `incluido`, `motivo`, `usuario`, `fecha` |
| `totales_sat` | `TotalSat[]` | Reservado para totales agregados SAT (actualmente la conciliación se calcula dinámicamente desde `cfdis` con banderas `solo_en_sat`/`solo_en_portal`) |
| `documentos` | `DocumentoFiscal[]` | `constancia`, `opinion_sat`, `opinion_imss`: `sentido` (`positiva`\|`negativa`\|`vigente`), `folio_documento`, `fecha_consulta`, `archivo_path`, `archivo_nombre`, `blob_url?`, `notas?` |
| `indicadores_custom` | `IndicadorDefinicion[]` | Reglas personalizadas por empresa o `global` con `filtros: ReglaFiltroPersonalizado[]`, `aplica_emitidos/recibidos`, `severidad` y `creado_con_ia` |
| `grupos_indicadores` | `string[]` | Categorías para agrupar indicadores |
| `notificaciones` | `NotificacionFiscal[]` | 6 tipos (`cancelacion_proceso`, `cfdi_cancelado`, `descarga_error`, `indicador_incidencia`, `opinion_negativa`, `efirma_vencimiento`), `leida`, `uuid?`, `ruta_destino` |
| `bitacora` | `BitacoraEvento[]` | Auditoría append-only: `usuario`, `rol`, `accion`, `modulo`, `detalle`, `fecha` |
| `contable_logs` | `SincronizacionContable[]` | Historial ADD / sincronizaciones con `sistema: 'Aspel SAE'` |
| `aspel_configs` | `ConfiguracionAspel[]` | Configuración de servidor/BD Firebird/versión Aspel SAE por empresa |
| `consumos` | `ConsumoEmpresa[]` | Métricas de CFDIs históricos, consultas IA, MB almacenamiento y `desglose_anual` |
| `lista_efos` | `ListaEfosEntry[]` | Padrón Art. 69-B (`rfc`, `razon_social`, `situacion`: `Presunto`\|`Definitivo`\|`Desvirtuado`, `fecha_publicacion`) |
| `fecha_corte_sat` | `string` | Último corte de sincronización SAT (`ISO`) |

---

## 6. Estado Global (`FiscalContext.tsx`) y Cliente API (`fiscalRepository.ts`)

### 6.1 Ciclo de vida y navegación
1. Al montar `FiscalProvider`, consulta `GET /api/auth/me` (`authLoading = true`).
2. Si no hay sesión, `App.tsx` muestra `LoginPage.tsx` (sin cargar los chunks privados).
3. Al autenticar (`login`), dispara `useEffect([authUser])` que llama en paralelo a `GET /api/state` y `GET /api/health`, selecciona la empresa preferida desde `localStorage` (`tecnocontrol_fiscal_active_empresa`) o la primera disponible, y carga perezosamente `AuthenticatedShell`.
4. **Ruteo por hash URL (`#fiscal/<ruta>`):** Sincronizado bidireccionalmente con `window.location.hash` (`hashchange`), guardando `previousRoute` para contexto del asistente. Soporta pasar `RouteFilterPreset` (`periodo`, `tipo`, `estatus`, `search`, `soloConAlertas`, `uuids`, `tituloFiltro`) entre pantallas (por ejemplo, de Dashboard o Indicadores directo a CFDIs filtrados).
5. **Control de inactividad:** Temporizador cliente de 30 minutos escuchando `mousemove`, `mousedown`, `keydown`, `scroll`, `click` que ejecuta `logout('Sesión cerrada automáticamente por inactividad...')`.
6. **Claves de `localStorage` usadas por la app:**
   - `tecnocontrol_fiscal_active_empresa` (empresa activa)
   - `tecnocontrol_fiscal_ocultar_montos` (modo privacidad `•••••`)
   - `tecnocontrol_fiscal_notif_prefs` (preferencias de 6 tipos de notificación)
   - `tecnocontrol_cols_cfdis` (columnas visibles en `CfdisPage`)
   - `tecnocontrol_cols_iva` (columnas visibles en `IvaPage`)
   - `tecnocontrol_assistant_history_v1` (historial de sesiones de `AsistentePage`)

### 6.2 Acciones principales expuestas por `useFiscal()`
- **Sesión:** `login`, `logout`, `changePassword`, `reloadRemoteState`, `clearAuthNotice`.
- **Navegación y modales globales:** `navigate(route, preset?)`, `clearRoutePreset`, `openCfdiDetail(uuid)`, `closeCfdiDetail`, `openCfdiPdf(uuid)`, `closeCfdiPdf`, `toggleOcultarMontos`, `showToast`.
- **Empresas y configuración:** `selectEmpresa`, `toggleFavorita`, `addEmpresa`, `updateEmpresa`, `clearEmpresaCfdis`, `uploadEfirmaToServerVault`, `inviteUsuario`, `changeUsuarioRol`, `acceptInvitation`, `removeUsuario`.
- **SAT y CFDIs:** `triggerSyncNow`, `retrySyncRow`, `triggerHistoricalSync`, `importManualCfdis`, `downloadMissingFromSat`, `fetchSatSoapEnvelopePreview`.
- **Impuestos, documentos, indicadores y Aspel:** `setImpuestoAjuste`, `updateDocumentoFiscal`, `addCustomIndicator`, `deleteCustomIndicator`, `addIndicatorGroup`, `toggleAspelConnection`, `syncAspelNow`, `assignPolizaAspel`.
- **Asistente y notificaciones:** `sendAssistantMessage`, `explainCurrentPageWithAssistant`, `removeAttachedDoc`, `clearAttachedDocs`, `clearAssistantMessages`, `incrementAiQueries`, `updateNotifPrefs`, `markNotificationRead`, `markAllNotificationsRead`.

---

## 7. Matriz de Permisos por Rol (RBAC)

El sistema contempla 4 roles (`RolEmpresa`): **`propietario`**, **`contador`**, **`consulta`** (solo lectura) y **`pagos`** (acceso restringido a cobranza/comprobantes).

| Ruta (`FiscalRoute`) | `propietario` | `contador` | `consulta` | `pagos` | Notas de permisos |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `dashboard` | Sí | Sí | Sí | No | Solo lectura en `consulta` |
| `asistente` | Sí | Sí | Sí | Sí | Disponible para todos |
| `sincronizacion` | Sí (R/W) | Sí (R/W) | Sí (solo lectura) | Sí (lote XML) | En backend `/api/sat/sync` e `/historical` exigen `propietario`/`contador` |
| `emitidos` / `recibidos` | Sí | Sí | Sí | Sí | Descarga Excel/ZIP/XML y vista PDF |
| `iva` / `isr` | Sí (R/W) | Sí (R/W) | Sí (solo lectura) | No | Exclusiones deshabilitadas para `consulta` |
| `visor` | Sí (R/W) | Sí (R/W) | Sí (solo lectura) | No | Descarga de faltantes deshabilitada para `consulta` |
| `indicadores` | Sí (R/W) | Sí (R/W) | Sí (solo lectura) | No | Creación/borrado de reglas solo `propietario`/`contador` |
| `documentos` | Sí (R/W) | Sí (R/W) | Sí (solo lectura) | No | Carga/reemplazo bloqueado para `consulta` |
| `vinculaciones` / `contable` | Sí (R/W) | Sí (R/W) | Sí (solo lectura) | No | Gestión Aspel SAE solo `propietario`/`contador` |
| `consumo` | Sí | Sí | Sí | No | Informativo |
| `empresas` | Sí (crear/editar) | Sí (ver/editar) | Sí (solo lectura) | Sí (ver) | Creación de nuevas empresas solo `propietario` |
| `efirma` | Sí (R/W) | No | No | No | Exclusivo `propietario` (UI y API `/api/efirma/*`) |
| `usuarios` | Sí (R/W) | Sí (UI)* | No | No | *Backend `tenantAccess.ts:292` solo persiste cambios de `usuarios` hechos por `propietario` |


---

## 8. Shell, Layout y Componentes Compartidos (11 componentes)

### 8.1 Layout principal (`App.tsx`, `AuthenticatedShell.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `FloatingAssistant.tsx`)
- **`App.tsx`:** Maneja 4 estados de carga: (1) `authLoading` (spinner con logo), (2) `!authUser` (`LoginPage`), (3) `dataLoading` (spinner cargando portal), (4) `!backendOnline` (pantalla de reconexión con botones `Reintentar` y `Cerrar sesión`), y finalmente carga `AuthenticatedShell` vía `React.lazy` + `<Suspense>`.
- **`AuthenticatedShell.tsx`:** Envuelve `<Sidebar />`, contenedor derecho con `lg:pl-64 print:pl-0` (oculto con `no-print` si `pdfCfdiUuid` está abierto), `<TopBar />`, `<main>` con `key={`${activeRoute}-${activeEmpresa.id}`}` y `.animate-page-enter`, además de los portales globales `<CfdiDetailModal />`, `<PdfRepresentationModal />`, `<FloatingAssistant />` y el toast flotante inferior (`z-[70]`, `no-print`).
- **`Sidebar.tsx`:**
  - Encabezado con `./logotecno.png` + `"Módulo Fiscal SAT"` (clic vuelve a `dashboard` o `emitidos` en rol `pagos`).
  - 5 grupos de navegación (`Panorama`, `Comprobantes SAT`, `Impuestos`, `Control y cumplimiento`, `Configuración`) con las 16 rutas filtradas por `canAccessRoute(currentUser.rol, route)`.
  - Indicador rojo pulsante (`animate-radar-ping`) en `CFDIs emitidos` y `CFDIs recibidos` cuando existen CFDIs `en_cancelacion`.
  - Pie con indicador verde de estado (`Portal Tecnocontrol`). Responsive: fijo `w-64` en `lg+`, drawer deslizable (`animate-drawer-left`) en móvil.
- **`TopBar.tsx`:**
  - Barra `sticky top-0 z-20 no-print` de `h-16`.
  - **Izquierda:** Botón hamburguesa móvil, logotipo móvil y **selector desplegable de empresa** (lista empresas ordenadas con favoritas primero, muestra razón social, RFC y botón estrella `toggleFavorita`, más acceso directo a `Administrar empresas`).
  - **Derecha:**
    1. **Botón `"¿Qué es esto?"` / `"Explicar esta página"`:** Invoca `explainCurrentPageWithAssistant(activeRoute)` abriendo el asistente flotante con la guía completa y cifras en vivo de la vista actual.
    2. **Botón `"Ocultar montos"` (`Eye` / `EyeOff`):** Activa/desactiva globalmente el modo privacidad (`•••••` en todos los componentes `<Money />` y gráficas).
    3. **Campana de notificaciones (`Bell`):** Badge numérico de no leídas; popover con pestañas (`Todas`, `No leídas`, `Leídas`), botón `Marcar todas como leídas`, engrane de **Preferencias** (6 interruptores por `TipoNotificacion`), y clic en cada notificación que la marca leída, navega a `ruta_destino` y abre `CfdiDetailModal` si trae `uuid`.
    4. **Menú de perfil (`NM` / `currentUser.nombre` / `area`):** Popover con nombre, correo, insignia de rol y botón **`Cerrar sesión`** *(el botón y modal de "Cambiar contraseña" fueron retirados explícitamente de la UI)*.
- **`FloatingAssistant.tsx`:**
  - Oculto cuando ya estás en `#fiscal/asistente`.
  - Botón flotante inferior derecho (`Asistente Tecno` con efecto pulso); al abrirse despliega un chat de `w-[390px]` (`max-h-[78vh]`) con encabezado de marca, botón expandir a `#fiscal/asistente`, botón limpiar chat, saludo personalizado, 4 chips de sugerencias contextuales (`getContextualSuggestions`), soporte para adjuntar múltiples archivos (PDF, XML, ZIP, Excel, CSV, DOCX, PPTX, TXT, JSON), visualización de archivos adjuntos con borrado individual y renderizado compacto vía `<AssistantMessageView compact />`.

### 8.2 Componentes compartidos (`src/components/shared/`)
- **`CfdiDetailModal.tsx`:** Drawer lateral derecho (`max-w-2xl`, `no-print`) activado por `selectedCfdiUuid`. Muestra:
  - Cabecera: dirección (`Emitido`/`Recibido`), tipo, estatus SAT (`estatusSatBadge`), versión (`4.0`/`3.3`), serie-folio y botón copiar UUID completo.
  - Botones de acción: **`Ver representación impresa (PDF)`** (`openCfdiPdf`) y **`Descargar XML`** (`downloadSingleCfdiXml`).
  - Tarjetas de Emisor y Receptor (razón social, RFC, régimen fiscal, uso CFDI) y Condiciones fiscales (método/forma de pago, moneda, T.C., fecha de emisión, timbrado y cancelación).
  - Desglose financiero: Subtotal, Descuento, IVA Trasladado, IVA Retenido, ISR Retenido y Total MXN.
  - Tabla de **Conceptos** (clave SAT, descripción, cantidad, unidad, P.U., importe, objeto de impuesto).
  - Secciones condicionales: **Complemento de Nómina 1.2** (tipo, fechas, días, percepciones, deducciones, otros pagos, CURP, puesto, departamento), **Complemento Carta Porte** (versión, internacional, distancia, mercancías, peso, origen/destino), **CFDIs Relacionados** (clickable para saltar al UUID relacionado), **Pagos REP aplicados** (parcialidad, fecha pago, forma, importe, saldo insoluto) y **Vinculación Aspel SAE** (póliza, fecha, cuenta contable).
- **`PdfRepresentationModal.tsx`:** Modal (`z-[60]`) de vista previa de factura/comprobante estilo hoja blanca Tecnocontrol con logo, datos fiscales de emisor/receptor, UUID, tabla de conceptos y bloque de totales. Incluye botones `XML` y `Imprimir / Guardar PDF` (con clases `print:*` para imprimir a página completa sin cortar ni mostrar el fondo).
- **`AssistantMessageView.tsx`:** Renderiza respuestas del asistente soportando:
  - Texto con negritas (`**...**`), listas y formato multilínea.
  - **Tablas interactivas** con botón `Exportar Excel` (`exportToExcel`) y en modo compacto recorte a 5 filas.
  - **Gráficas Recharts** (`bar` / `line` / `area`) adaptadas a `ocultarMontos`.
  - **Tarjeta de Indicador IA sugerido** con chips de reglas y botón `Aprobar y guardar indicador` (`addCustomIndicator`).
  - **Botones de acción/navegación** (`navigate(route, preset)`) y **chips de preguntas sugeridas de seguimiento**.
- **`Money.tsx` y `AnimatedNumber.tsx`:** Renderizan montos/contadores con transición `requestAnimationFrame` de 460 ms (`tabular-nums`). `Money` respeta globalmente `ocultarMontos` mostrando `•••••` con tooltip `"Monto oculto por privacidad"`.
- **`ColumnConfigMenu.tsx`:** Selector desplegable con checkboxes para personalizar columnas visibles + botón `Restablecer`.
- **`StatusBadge.tsx`:** Insignia tipada (`success`, `warning`, `danger`, `info`, `neutral`) con punto opcional y helper `estatusSatBadge` (`vigente` verde, `en_cancelacion` ámbar, `cancelado` rojo).
- **`RoleGuard.tsx`:** Verifica `allowedRoles.includes(currentUser.rol)`; si no aplica, muestra tarjeta de acceso restringido con botón para volver a la ruta inicial permitida.

---

## 9. Recorrido Detallado de las 17 Pantallas (Login + 16 Rutas)

### 9.0 `LoginPage.tsx` (Sin sesión)
- Layout en 2 columnas: panel izquierdo corporativo azul marino Tecnocontrol (identidad, beneficios de control SAT/IVA/ISR/e.firma/Aspel SAE) y panel derecho con formulario de acceso (`Correo electrónico`, `Contraseña` con botón mostrar/ocultar ojo, checkbox `Mantener sesión iniciada (7 días)` activo por defecto, banner de aviso de sesión expirada `authNotice` o error de credenciales/bloqueo 429).

### 9.1 `#fiscal/dashboard` — `DashboardPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta`.
- **Controles superiores:** Selector de ejercicio (`Ejercicio YYYY`), selector de mes (`YYYY-MM`), botón de recarga y acceso a `Empresas` / `Sincronización` / `Consumo`.
- **4 Tarjetas KPI principales (todas clickables con `navigate` + `RouteFilterPreset`):**
  1. **Ingresos netos del mes** (ingresos facturados menos descuentos/NC, clic va a `#fiscal/emitidos`).
  2. **Gastos del mes** (compras recibidas, clic va a `#fiscal/recibidos`).
  3. **ISR estimado (flujo)** (ingresos cobrados vs deducciones autorizadas, clic va a `#fiscal/isr`).
  4. **IVA a cargo / a favor** (trasladado − acreditable − retenido, clic va a `#fiscal/iva`).
- **Gráfica comparativa mensual (Recharts `BarChart`):** Serie de 12 meses (`Ene`–`Dic`) comparando Ingresos vs Gastos del ejercicio seleccionado; al hacer clic en un mes o en `"Ver desglose"` abre el **Modal de Desglose de Ingresos/Gastos** con tabla de CFDIs del periodo y botón `CfdiDetailModal`.
- **Paneles de control operativo:**
  - **Opinión de Cumplimiento SAT (32-D):** Tarjeta semáforo (verde positiva, roja negativa, neutra sin archivo) con folio, fecha y clic hacia `#fiscal/documentos`.
  - **Alertas de cancelación:** Conteo separado de emitidos y recibidos `en_cancelacion` con clic directo hacia `#fiscal/emitidos` / `#fiscal/recibidos` filtrados por `{ estatus: 'en_cancelacion' }`.
  - **Estado Aspel SAE:** Estatus del conector, última sincronización, CFDIs con póliza vs pendientes y botón hacia `#fiscal/vinculaciones`.

### 9.2 `#fiscal/asistente` — `AsistentePage.tsx`
- **Roles:** Todos (`propietario`, `contador`, `consulta`, `pagos`).
- **Secciones:**
  - Banner superior de estado de Opinión SAT y barra de herramientas: botón **`Historial de chats`** (guarda/recupera sesiones en `localStorage`), botón **`Mapa de guías`** (lista clicable de las 16 pantallas para pedir explicación instantánea), y botón **`Limpiar chat`**.
  - **Zona de arrastrar y soltar (drag & drop)** global en toda la pantalla para subir archivos (`.pdf`, `.xml`, `.zip`, `.xlsx`, `.xls`, `.csv`, `.docx`, `.pptx`, `.txt`, `.json`).
  - **Chips de inicio rápido:** Preguntas sugeridas fiscales y operativas cuando el chat está vacío.
  - **Conversación en tiempo real:** Burbujas del usuario (con etiquetas de archivos adjuntos) y respuestas del asistente vía `<AssistantMessageView />`, con indicador animado `"Analizando..."` y barra inferior sticky con adjuntar múltiples archivos + textarea con `Enter` para enviar (`Shift+Enter` salto de línea).

### 9.3 `#fiscal/sincronizacion` — `SincronizacionPage.tsx`
- **Roles:** Todos (`consulta` solo lectura).
- **Funciones:**
  - Banner de aviso si la empresa aún no tiene CFDIs o RFC.
  - **Botones de acción superior:**
    1. **`Subir XML / ZIP`:** Abre el **Modal de Carga Masiva**, con zona drag & drop, barra de progreso por bloques de 40 XMLs, resumen de importados (Emitidos, Recibidos, REP, Nómina, Carta Porte, duplicados, errores y `rfc_mismatch`). Si detecta un RFC recurrente distinto al activo, ofrece el botón **`Crear empresa e importar`** para alta + importación automática.
    2. **`Actualizar SAT`:** Dispara `triggerSyncNow()` (`POST /api/sat/sync`).
    3. **`Descarga histórica`:** Abre modal para elegir años (`2021`–`2026`) y dispara `POST /api/sat/historical`.
    4. **`Exportar bitácora Excel`:** Exporta el historial de descargas a `.xlsx`.
  - **Tabla de bitácora de descargas SAT:** Periodo, tipo, formato (`XML`/`Metadata`), rango de fechas, emitidos, recibidos, ID solicitud SAT, estado (`Completada`, `Procesando`, `Error`) y botón `Reintentar`.

### 9.4 `#fiscal/emitidos` y `#fiscal/recibidos` — `CfdisPage.tsx`
- **Roles:** Todos. Recibe prop `direccion: 'E' | 'R'`.
- **5 Tarjetas KPI por tipo de CFDI** (Ingreso `I`, Egreso `E`, Pago `P`, Nómina `N`, Traslado `T`): muestran conteo activo y monto del periodo; clic filtra la tabla por ese tipo.
- **Filtros:** Rango de fechas (`Desde` / `Hasta`), atajos rápidos (`Oct`, `Nov`, `Este año`, `Histórico`), selectores de `Ejercicio`, `Tipo`, `Método` (`PUE`/`PPD`), `Estatus SAT`, `Moneda`, búsqueda libre (UUID, serie-folio, RFC, razón social, conceptos), checkbox `Solo con alertas fiscales` y pill de filtro activo cuando viene de `routePreset` (`uuids` desde Indicadores).
- **Barra de herramientas:** `ColumnConfigMenu` (**17 columnas configurables**, persistidas en `tecnocontrol_cols_cfdis`), selección múltiple con checkboxes, **`Descargar ZIP (N)`** (`downloadMultipleCfdisBundle`), **`Exportar Excel`** (`exportToExcel`) y ordenamiento por columna.
- **Tabla de CFDIs:** Cada fila muestra `getCfdiRowTaxAndAlerts` (insignia clickable de **Efecto en impuestos** + badges de alertas), `CfdiDetailModal` (`Eye`), `PdfRepresentationModal` (`FileText`) y descarga XML individual.
- **Modal de Efecto Fiscal:** Detalla cómo impacta ese CFDI en IVA e ISR, lista todas sus validaciones/alertas y ofrece accesos directos a `Ver en Cédula IVA` y `Ver en Cédula ISR`.

### 9.5 `#fiscal/iva` — `IvaPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta` (solo lectura).
- **Controles:** Selectores de `Ejercicio` y `Mes` (`YYYY-MM`), botón **`Exportar Cédula IVA`** y **`Exportar detalle`**.
- **4 Tarjetas KPI:** `IVA Trasladado (cobrado)`, `IVA Acreditable (pagado)`, `IVA Retenido`, y `IVA a cargo / a favor`.
- **Cédula IVA Mensual (4 acordeones expandibles):**
  1. *IVA Trasladado (Ingresos cobrados)*: Actos 16%, 8%, 0%, Exentos, No Objeto, IVA cobrado 16%/8%/Total, devoluciones/NC, retenciones sufridas y Total IVA trasladado.
  2. *IVA Acreditable (Gastos pagados)*: Actos pagados 16%, 8%, 0%, Exentos, No Objeto, IVA pagado 16%/8%/Total, devoluciones compras y Total IVA acreditable.
  3. *Determinación de Pago Definitivo*: Trasladado − Acreditable − Retenido acreditable = IVA a cargo / a favor.
  4. *IVA Retenido a terceros por enterar al SAT*.
- **Tabla detallada de flujo IVA:** Pestañas `Trasladado (Emitidos)` y `Acreditable (Recibidos)`, búsqueda, `ColumnConfigMenu` (persistido en `tecnocontrol_cols_iva`), proporción de cobro/pago PPD (`%`), botón `Eye` y **switch incluir/excluir** por fila. Desactivar un CFDI abre el **Modal de Motivo de Exclusión** (mínimo 4 caracteres), guardando en `db.ajustes` y registrando en `bitacora`.

### 9.6 `#fiscal/isr` — `IsrPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta` (solo lectura).
- **Controles:** Selectores de `Ejercicio` y `Mes`, botón **`Exportar Cédula ISR`** y **`Exportar detalle`**.
- **4 Tarjetas KPI:** `Ingresos cobrados (periodo)`, `Ingresos acumulados (ejercicio)`, `Deducciones autorizadas (con nómina)` y `Base utilidad estimada`.
- **Cédula ISR (3 acordeones con columnas `Meses Anteriores` / `Periodo` / `Acumulado`):**
  1. *Ingresos Nominales*: Ingresos brutos, disminución (descuentos + NC), ingresos netos e ingresos cobrados en flujo.
  2. *Deducciones Autorizadas*: Gastos deducibles, devoluciones/descuentos compras, sueldos y salarios (nómina) y total deducciones.
  3. *Retenciones de ISR por Enterar*: Sueldos y salarios, Asimilados, Servicios profesionales (612), Arrendamiento, RESICO (626), Otras retenciones y Total por enterar.
- **Tabla detallada ISR:** Pestañas `Ingresos` y `Deducciones`, búsqueda, `ColumnConfigMenu`, etiquetas de exclusión automática (Cancelado, Uso `S01`, Proveedor 69-B Definitivo), switch incluir/excluir con **Modal de Motivo** y acceso a `CfdiDetailModal`.

### 9.7 `#fiscal/visor` — `VisorSatPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta` (solo lectura).
- **Encabezado y corte SAT:** Muestra `db.fecha_corte_sat`, botón `Exportar Conciliación Excel` y checkbox `Solo hasta fecha de corte SAT` (activo por defecto).
- **Filtros:** Ejercicio, Mes (incluyendo opción `Todo YYYY`), rango `Desde`/`Hasta`, atajos `Oct`/`Nov`, Dirección (`Todos`/`Emitidos`/`Recibidos`), Método (`PUE`/`PPD`) y Régimen.
- **Bloques superiores de auditoría (`getVisorSatAuditoria`):**
  - Estado de pre-determinación / fecha límite día 17 del mes siguiente.
  - **Comparativa de Ingresos Nominales** (Pagos provisionales SAT vs Visor facturas SAT vs Portal + discrepancia y botón `Explorar discrepancias`).
  - **Comparativa de IVA** (Trasladado y Acreditable SAT vs Portal + acceso a `#fiscal/iva`).
  - **4 Alertas Fiscales Lado a Lado (Emitidos vs Recibidos):** `FORMA_99`, `PUE_FIN_MES`, `EFOS_69B`, `PAGOS_OTRO_MES` (con conteo, subtotal, IVA y total).
- **Conciliación de Comprobantes (`getConciliacionSat`):** 3 tarjetas resumen (`Ingresos`, `Egresos`, `Pagos REP`) comparando SAT vs Portal + botón **`Descargar faltantes del SAT (N)`** (`downloadMissingFromSat`) cuando existen registros `solo_en_sat`, y tabla detallada filtrable por pestañas (`Todos`, `Coinciden`, `Solo en SAT`, `Solo en Portal`).

### 9.8 `#fiscal/indicadores` — `IndicadoresPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta` (solo lectura).
- **Controles:** Selectores de `Ejercicio`, `Mes`, `Criterio` (`Flujo de efectivo` vs `Facturado`), selector `Moneda` (`MXN`/`USD`), botón `Revalidar`, `Exportar Excel`, **`Nuevo grupo`** y **`Crear indicador`**.
- **Sección 1 — Indicadores Financieros (`getIndicadoresFinancieros`):**
  - 3 Tarjetas con variación `% vs mes anterior`: **Ventas** (brutas, descuentos, netas), **Compras** (brutas, descuentos, netas) y **Nómina** (empleados, percepciones, deducciones, otros pagos, sueldos netos).
  - Gráfica anual comparativa Recharts (`Ventas netas` vs `Compras netas` de `Ene`–`Dic`).
  - **Top 5 Clientes** y **Top 5 Proveedores** (facturado, cobrado/pagado en flujo y saldo pendiente).
  - **Antigüedad de saldos CxC y CxP** con pestañas `Todos` / `Mes` en cubetas `1–30`, `31–60`, `61–90` y `> 90 días`.
- **Sección 2 — Indicadores Fiscales de Riesgo (`evaluateIndicadores`):**
  - Filtros por grupo (`Complementos de pago`, `Riesgo fiscal (69-B)`, `Deducciones y formas de pago`, `Integridad CFDI`, `Control cambiario`, etc.) y búsqueda.
  - Cuadrícula de tarjetas con los **13 indicadores predefinidos SAT** + todos los **indicadores personalizados** (muestra severidad, conteo del periodo y acumulado del ejercicio, borrado para personalizados).
  - **3 Modales:**
    1. *Modal de CFDIs con incidencia:* Lista los comprobantes afectados, permite abrir `CfdiDetailModal`, exportar Excel o saltar a `#fiscal/emitidos`/`#fiscal/recibidos` con esos UUIDs.
    2. *Modal Constructor de Indicadores:* Permite describir una regla en lenguaje natural y pulsar **`Generar con IA`** (`parseNaturalLanguageToIndicator`), o armar manualmente nombre, grupo, severidad, dirección (`Emitidos`/`Recibidos`) y múltiples filtros (`campo`, `operador`, `valor`).
    3. *Modal Nuevo Grupo:* Añade categorías a `db.grupos_indicadores`.

### 9.9 `#fiscal/documentos` — `DocumentosPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta` (solo lectura).
- **Layout 2 columnas:**
  - **Izquierda (4 cols):** Selector de los 3 documentos oficiales: **Constancia de Situación Fiscal (CSF)**, **Opinión de Cumplimiento SAT (32-D)** y **Opinión de Cumplimiento IMSS**, con fecha de consulta e insignia de sentido (`Vigente`, `Positiva`, `Negativa`, `Sin archivo`).
  - **Derecha (8 cols):** Barra con nombre/folio/fecha y botones `Reemplazar` e **`Imprimir`**, seguida del visor (`<iframe>` si se cargó PDF real o representación oficial estilizada con logotipo Tecnocontrol, contribuyente, RFC, régimen, folio, dictamen y C.P.).
  - **Impresión limpia recién corregida:** Al imprimir oculta todo el chrome, encabezado, recordatorio, lista izquierda y barra de botones (`no-print`), dejando únicamente la hoja oficial centrada en 1 sola página con colores exactos y `break-inside: avoid` (si hay `blob_url` de PDF real, lo abre en pestaña nueva para impresión directa).
  - **Modal de carga mensual:** Tipo, sentido, folio, archivo `.pdf` y notas; si se carga Opinión SAT/IMSS negativa genera notificación automática de alerta.

### 9.10 `#fiscal/vinculaciones` — `VinculacionesPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta` (solo lectura).
- **Contenido:** Tarjeta de estatus de conexión **Aspel SAE** (servidor, BD Firebird, versión, última sincronización, botones `Reintentar` / `Sincronizar ahora`), 3 KPIs (`Total CFDIs`, `Con póliza SAE`, `Pendientes`), filtros por dirección/estatus/búsqueda, exportación Excel y tabla con póliza, fecha, cuenta contable y botón `Vincular` (`assignPolizaAspel`).

### 9.11 `#fiscal/contable` — `ContablePage.tsx`
- **Roles:** `propietario`, `contador`, `consulta` (solo lectura).
- **Contenido:** Panel de diagnóstico del agente **Aspel SAE** (solo Aspel SAE, sin COI), botones de sincronización y exportación Excel, y tabla de bitácora ADD (`contable_logs`: GUID, fecha, rango, dirección, total sincronizados, estatus y sistema `Aspel SAE`).

### 9.12 `#fiscal/consumo` — `ConsumoPage.tsx`
- **Roles:** `propietario`, `contador`, `consulta`.
- **Contenido:** 3 tarjetas KPI animadas (`CFDIs procesados`, `Consultas Asistente Tecno`, `Almacenamiento en MB`), gráfica de barras Recharts del desglose histórico anual (`desglose_anual`), tabla resumen por empresa y exportación a Excel.

### 9.13 `#fiscal/empresas` — `EmpresasPage.tsx`
- **Roles:** Todos (`propietario` puede crear/editar, `contador` editar, `consulta`/`pagos` solo ver).
- **Contenido:** Búsqueda, filtro `Solo favoritas`, alternador **Vista Tarjetas / Vista Lista**, exportación Excel, botón `Nueva empresa` (solo `propietario`), tarjetas con estado de e.firma (`daysUntil`), estrella favorita, botón `Editar` y botón `Seleccionar` (cambia empresa activa y navega a Dashboard/Emitidos).
- **Modal Alta/Edición:** Razón social, RFC (12 o 13 chars sanitizados), Tipo de persona (`Moral`/`Física`), Régimen fiscal SAT (`CATALOGO_REGIMEN`) y Código Postal.

### 9.14 `#fiscal/efirma` — `EfirmaPage.tsx`
- **Roles:** **Exclusivo `propietario`**.
- **Contenido:**
  - Tarjeta principal del certificado FIEL: estatus (`Activa`, `Por vencer`, `Vencida`, `No cargada`), RFC del certificado, número de serie SAT (20 dígitos), vigencia desde/hasta, cuenta regresiva en días con barra de progreso y alertas escalonadas a 30 / 15 / 5 días.
  - Tarjeta de estado de **Bóveda Criptográfica AES-256-GCM** (muestra algoritmo, KDF `PBKDF2-SHA512-100000`, huellas SHA-256 truncadas y fecha de última actualización).
  - **Modal de carga/renovación:** Inputs para archivo `.cer`, archivo `.key` y contraseña de clave privada; envía vía `POST /api/efirma/upload` (conversión Base64 en cliente, validación X.509 + PKCS#8 en servidor).

### 9.15 `#fiscal/usuarios` — `UsuariosPage.tsx`
- **Roles:** `propietario`, `contador`.
- **Contenido:**
  - Tabla de usuarios vinculados a la empresa activa: nombre, correo, selector de rol (`Propietario`, `Contador`, `Consulta`, `Pagos`), estatus (`Activo` / `Invitación pendiente`), botón `Activar acceso` (para pendientes), botón `Revocar`, exportación Excel y botón **`Invitar usuario`** (modal con nombre, correo y rol).
  - **Bitácora de auditoría:** Tabla cronológica de eventos (`bitacora`: fecha, usuario, rol, módulo, acción y detalle).

---

## 10. Motores de Cálculo Fiscal y Utilidades

### 10.1 Motor de cálculo (`src/services/fiscalCalculations.ts`)
- **`getIvaFlujoPeriodo(state, empresaId, periodo)`:**
  - Filtra CFDIs `vigente`, tipos `I` y `E` (`sign = tipo === 'E' ? -1 : 1`), `iva_trasladado > 0 || iva_retenido > 0`.
  - `PUE`: entra al 100% en el mes de `fecha_fiscal`.
  - `PPD`: entra proporcionalmente en el mes de `p.fecha_pago` de cada REP vigente (`ratio = min(1, p.importe_pagado / c.total)`).
  - Respeta inclusiones/exclusiones manuales de `state.ajustes` (`impuesto: 'iva'`).
  - Fórmula actual: `ivaACargo = ivaTrasladado - ivaAcreditable - ivaRetenido` *(ver nota de bug C-01 en Sección 13)*.
- **`getCedulaIvaPeriodo(state, empresaId, periodo)`:** Desglosa actos 16%, 8%, 0%, devoluciones, retenciones y pago definitivo.
- **`getIsrPeriodo(state, empresaId, periodo)`:**
  - Ingresos: emitidos `vigente` `I`/`E` en flujo (`PUE` emisión + `PPD` cobros REP vigentes).
  - Deducciones: recibidos `I`/`E` (`PUE` emisión + `PPD` pago REP), marcando `excluido_automatico` si `estatus_sat === 'cancelado'`, `uso_cfdi === 'S01'` o emisor en `lista_efos` con `situacion === 'Definitivo'`.
- **`getCedulaIsrPeriodo(state, empresaId, periodo)`:** Recorre meses de `01` hasta `periodo` calculando triples `{ anterior, periodo, acumulado }` para ingresos nominales, ingresos en flujo, gastos, devoluciones y nómina (`tipo === 'N'`), más retenciones de ISR por enterar del mes (sueldos `N`, RESICO `626`, servicios profesionales `612`, otras).
- **`getResumenMensual(state, empresaId, year)`:** Genera 12 filas (`Ene`–`Dic`) combinando facturado + `getIvaFlujoPeriodo` + `getIsrPeriodo`.
- **`getConciliacionSat` y `getVisorSatAuditoria`:** Concilia banderas `solo_en_sat`/`solo_en_portal` por tipo `I`/`E`/`P` y calcula comparativas de ingresos, IVA y 4 alertas lado a lado (`FORMA_99`, `PUE_FIN_MES`, `EFOS_69B`, `PAGOS_OTRO_MES`).
- **`getIndicadoresFinancieros(state, empresaId, periodo, criterio)`:** Calcula Ventas, Compras y Nómina (MoM `%`), serie anual de 12 meses, Top 5 Clientes/Proveedores y Antigüedad CxC/CxP (`<=30`, `31-60`, `61-90`, `>90`).
- **`evaluateIndicadores(state, empresa, periodo)`:** Evalúa los **13 indicadores predefinidos SAT** (`SUST_AMBOS_VIGENTES`, `PAGO_MAYOR_INGRESO`, `PAGO_FUERA_PERIODO`, `PARCIALIDAD_REPETIDA`, `REGIMEN_DISTINTO`, `RELACIONADO_EFOS`, `EFOS_DEFINITIVO`, `REP_SIN_INGRESO`, `REP_INGRESO_CANCELADO`, `PUE_CON_REP`, `PUE_FORMA_99`, `PUE_NO_BANCARIZADO`, `USO_CFDI_S01`) + todas las reglas dinámicas `indicadores_custom` (`eq`, `neq`, `gt`, `gte`, `lt`, `contains`), entregando UUIDs y conteos del periodo y del ejercicio.
- **`getPpdPendientesCobro` y `getCfdiRowTaxAndAlerts`:** Determinan cartera PPD abierta y el badge de efecto fiscal/alertas para cada fila en `CfdisPage`.

### 10.2 Parsers, exportación y seguridad cliente (`src/utils/`)
- **`xmlParser.ts`:** Protegido con `assertSafeXml` (anti-XXE: bloquea `<!DOCTYPE`, `<!ENTITY`, `SYSTEM`, `PUBLIC`, tamaño > 15 MB). Usa `DOMParser` nativo buscando por `localName` (agnóstico a prefijos `cfdi:`, `pago20:`, `nomina12:`, `cartaporte31:`). Convierte impuestos (`iva_trasladado`, `iva_retenido`, `isr_retenido`, `ieps`) y `pagos.importe_pagado` a MXN, valida coincidencia de RFC contra la empresa activa y deduplica por UUID.
- **`zipProcessor.ts`:** Descomprime `.zip` con `JSZip`, verifica `isSafeZipEntryPath` (anti-Zip-Slip), tope 25 MB/archivo, 50 MB descomprimidos y 500 XMLs, procesa en lotes de 40 cediendo el hilo (`setTimeout(0)`) y calcula `suggestedRfc` si hay mismatches.
- **`exportExcel.ts`:** Sanitiza cada celda con `sanitizeExcelCell` (previene Formula Injection `=`, `+`, `-`, `@` manteniendo negativos numéricos), autoajusta anchos de columna y genera `.xlsx` vía SheetJS `0.20.3`. También construye XML/ZIP de descarga.
- **`security.ts`:** Centraliza `detectSecurityThreat` (WAF regex anti-SQLi/XSS/Traversal), `sanitizeTextInput` (elimina nulos, controles ASCII y caracteres BiDi Trojan Source), `sanitizeRfcInput`, `sanitizeEmailInput`, `sanitizeFileName`, `sanitizeSafeUrl`, `validateFileUpload`, `safeJsonParse` (filtra `__proto__`, `constructor`, `prototype`) y `stripSensitiveSecrets`.

---

## 11. Motores de IA Local, NLU, Guías y Análisis de Documentos

> Toda la inteligencia conversacional y documental corre **100% localmente en el navegador** sin depender de OpenAI/Gemini/Anthropic ni enviar documentos fiscales a la nube.

1. **`nluEngine.ts` (751 líneas):**
   - Limpia acentos/signos, expande jerga y abreviaturas mexicanas (`CHAT_SHORTHAND`: `xq`, `pa`, `checar`, `exel`, `subo`, etc.), aplica corrección ortográfica con llave fonética española (`spanishPhoneticKey`) + distancia **Damerau-Levenshtein**, detecta metas lógicas (`locate`, `how_to`, `analyze_data`, `explain_rule`, `diagnose`), clasifica en **39 temas semánticos (`SemanticTopic`)**, extrae meses/años y rechaza preguntas fuera del dominio fiscal (`isOffTopic`).
2. **`assistantEngine.ts` (1,673 líneas):**
   - Orden de resolución: (1) Firewall de entrada (`detectSecurityThreat` → bloquea y registra en `bitacora`), (2) Archivos recién adjuntados (`buildBatchDocumentUploadReport`), (3) Preguntas sobre archivos adjuntos en sesión (`answerQuestionAboutDocuments`), (4) Guías de página (`detectPageExplanationIntent`), (5) Búsqueda directa por UUID / Serie-Folio / RFC, (6) Resolución de los 39 temas fiscales con tablas/gráficas/acciones, (7) Constructor de indicadores por lenguaje natural (`parseNaturalLanguageToIndicator`), (8) Búsqueda difusa sobre CFDIs/conceptos. Mantiene `ConversationMemory` (`lastPeriodo`, `lastTopic`, `lastCfdiUuid`, `lastDocId`).
3. **`pageGuideEngine.ts` (1,225 líneas):**
   - Catálogo `PAGE_GUIDE_CATALOG` con fichas detalladas de las 16 pantallas (propósito, secciones, rutas conectadas, consejos y preguntas frecuentes) enriquecidas en tiempo real con cifras de la empresa activa (`buildLivePageTelemetry`).
4. **`documentAnalyzer.ts` (2,720 líneas) + `documentComprehension.ts` (1,132 líneas) + `pdfExtractor.ts` (99 líneas):**
   - Soporta 10 formatos: **XML CFDI**, **ZIP masivo**, **PDF** (vía `pdfjs-dist` con detección de escaneado), **Excel (`.xlsx`/`.xls`)**, **CSV**, **Word (`.docx`)**, **PowerPoint (`.pptx`)**, **Metadatos SAT (`.txt` delimitado por `~`)**, **JSON** y **TXT**.
   - Clasifica automáticamente documentos fiscales mexicanos (Constancia CSF, Opinión 32-D, Opinión IMSS, Declaración SAT, Factura PDF, Estado de Cuenta Bancario, Balanza/Estado Financiero, Contrato, Cotización, Nómina).
   - Concilia automáticamente UUIDs, RFCs (alertas Art. 69-B) y montos contra los CFDIs y PPD pendientes del portal (`reconcileWithPortal`).
   - Permite preguntas posteriores sobre los archivos cargados (`answerQuestionAboutDocuments`: resúmenes, secciones, métricas, fechas límite, top registros, agrupaciones Group-By, comparación entre archivos y búsqueda de pasajes).

---

## 12. Sistema Visual, Animaciones e Impresión (`src/index.css`)

- **Identidad Tecnocontrol:** Primario azul corporativo `#0e4b85` (`blue-600`/`blue-700`), acento rojo `#c9362b` (`rose-600`), superficies `slate-50`/`white`, bordes `slate-200`, tipografías `Inter` (UI) y `JetBrains Mono` (`.font-mono-code` para RFCs, UUIDs, folios y pólizas) con `tabular-nums` para alineación numérica.
- **Animaciones y microinteracciones:** `.animate-page-enter`, `.animate-fade-up`, `.animate-modal-backdrop`, `.animate-modal-pop`, `.animate-drawer-right`, `.animate-drawer-left`, `.animate-popover`, `.animate-toast`, `.animate-radar-ping`, `.stagger-grid`, `.stagger-rows`, `.card-interactive`, `.panel-surface`, `.btn-tactile`, con soporte `@media (prefers-reduced-motion: reduce)`.
- **Impresión (`@media print`):** Configurada con `@page { size: auto; margin: 12mm; }`, `.no-print`, preservación de colores exactos (`print-color-adjust: exact`), `overflow: visible`, anulación de `transform`/animaciones y `.print-avoid-break`.

---

## 13. Estado Operativo Actual, Reglas de Negocio y Deuda Técnica Conocida

> Esta sección es crítica para que Claude no revierta decisiones del cliente ni ignore bugs ya diagnosticados en auditorías previas.

### 13.0 Correcciones aplicadas el 9-dic-2026 (revisión de código)

1. **Arranque limpio:** `createCleanInitialState` ya no carga los 82 CFDIs ficticios. Empresa real: **HEDMA TECNOCONTROL**, RFC **HTE1107133B3**, titular **Nayra Gutiérrez Alvarado**. `normalizeSingleNayraProfile` ya no renombra ni borra usuarios.
2. **Sin simulaciones:** `/api/sat/sync` y `/api/sat/historical` responden 501 con el motivo (no registran descargas ni conteos falsos). El sobre SOAP ya no lleva una firma falsa. "Descargar faltantes" del Visor ya no marca CFDIs como descargados. "Vincular" en Vinculaciones pide la póliza y la cuenta reales (ya no genera números al azar).
3. **XML original:** el servidor vuelve a leer cada XML (`server/sat/xmlImport.ts`, con `@xmldom/xmldom`), guarda el original en `server/data/xml/<empresa>/<UUID>.xml` y lo entrega en `GET /api/cfdi/xml`. Las descargas de XML/ZIP usan ese original; ya no se reconstruye.
4. **Integridad:** `PUT /api/state` ya no puede crear, borrar ni cambiar importes de CFDIs, conceptos, relaciones, pagos REP ni descargas; solo los campos contables de Aspel. La carga entra por `POST /api/sat/import-batch` (propietario/contador; Pagos ya no puede cargar) y la limpieza por `POST /api/empresa/clear-cfdis` (propietario).
5. **IVA:** IVA a cargo = trasladado − IVA retenido por clientes − acreditable. El IVA retenido a proveedores se muestra aparte como "por enterar" (`ivaRetenidoPorEnterar`). Proporción PPD comparada en MXN (corrige facturas en USD/EUR); saldos PPD ignoran REPs cancelados.
6. **ISR persona moral:** ingresos devengados por fecha de emisión (PUE y PPD). Nuevo pago provisional = ingresos nominales acumulados × coeficiente de utilidad × 30 % − pagos previos (`getPagoProvisionalIsr`; coeficiente capturable en la página de ISR, campo `coeficiente_utilidad` de la empresa). Deducciones PPD cuentan todas las parcialidades del mes y no se pueden re-incluir CFDIs cancelados, S01 o 69-B definitivos.
7. **Fechas:** `daysUntil` usa la fecha de hoy y las páginas abren en el mes actual (antes fijo en 19-nov-2026 / oct-2026).
8. **Pruebas:** `npm test` ejecuta `tests/fiscalCalculations.test.ts`.
9. **Publicación:** el workflow de GitHub Pages quedó manual (Pages no ejecuta `/api`).

Pendientes que requieren decisión o credenciales: alojamiento del servidor (Supabase o servidor propio), tablas `CREATE TABLE` en Supabase, firma RSA-SHA1 y llamadas reales al Web Service del SAT, conector Aspel SAE, limpieza del historial de Git (`.vault_master.key`, `fiscal_db.json`).

### 13.1 Decisiones vigentes del usuario (respetar estrictamente)
1. **Empresa única:** La única empresa registrada debe ser **HEDMA TECNOCONTROL** (`emp-hedma`, RFC HTE1107133B3). No volver a agregar las antiguas empresas de prueba (`TSI` / `IAN`).
2. **Solo Aspel SAE:** La integración contable es exclusivamente con **Aspel SAE**. Jamás mencionar ni reactivar Aspel COI.
3. **Aspecto listo para entrega:** No mostrar leyendas de `"beta"`, `"demo"` ni `"simulado"` en la interfaz.
4. **Sin datos de muestra:** desde el 9-dic-2026 la base arranca vacía con la empresa real (ver 13.0).
5. **UI específica solicitada:**
   - **Sin botón "Cambiar contraseña"** en el menú de perfil de `TopBar.tsx` (eliminado el 24-nov-2026).
   - **Clic derecho habilitado** en toda la página (`contextmenu` desbloqueado en `runtimeProtection.ts` el 24-nov-2026).
   - **Impresión limpia** en `DocumentosPage.tsx` y `PdfRepresentationModal.tsx` (corregida el 24-nov-2026).

### 13.2 Hallazgos críticos y altos conocidos (pendientes de corrección — ver auditoría completa)

Antes de pasar a producción con datos reales de Hedma Tecno Control, los puntos prioritarios pendientes son:

1. **Exactitud fiscal SAT (`src/services/fiscalCalculations.ts` y `src/utils/xmlParser.ts`):**
   - **IVA retenido (LIVA Art. 1-A / 5-D):** `getIvaFlujoPeriodo` (`L338-345`) suma `iva_retenido` de `trasladadoRows` y `acreditableRows` y resta todo del `ivaACargo`, restando indebidamente el IVA retenido a proveedores (que es un impuesto por enterar, no acreditable).
   - **PPD e impuestos en USD/EUR:** `xmlParser.ts` convierte `importe_pagado` e impuestos a MXN, pero `fiscalCalculations.ts` (`L311`, `L412`, `L442`, `L736`, `L913`) divide/compara contra `c.total` en moneda extranjera (~20× desfase), y `CfdisPage`/`CfdiDetailModal`/`PdfRepresentationModal` etiquetan impuestos en MXN con `moneda={c.moneda}`. Además, `Math.min(1, ...)` acota REPs individualmente (no acumulativamente) y usa TC de emisión en vez del TC de fecha de pago.
   - **Deducciones ISR PPD y REPs cancelados:** `getIsrPeriodo` (`L436-445`) usa `.find()` (pierde 2.ª+ parcialidades del mes) y no filtra REPs cancelados (misma omisión en `getPpdPendientesCobro`, `buildTop5`, `buildAging` y varias reglas de `evaluateIndicadores`). `ajustes` puede re-incluir CFDIs cancelados o 69-B definitivos (`IsrPage.tsx:754`).
   - **Cédula IVA y Nómina/IEPS:** `getCedulaIvaPeriodo` deja `Exento`/`No Objeto` en `0`, usa heurística `>= 0.12` (rompe tasas mixtas) y calcula tasa 0% por devengado; `getIvaFlujoPeriodo` omite `c.ieps` en base IVA (LIVA Art. 12); Nómina se agrupa por `fecha_emision` en lugar de `nomina_info.fecha_pago` y `getIsrPeriodo` omite nómina mientras `getCedulaIsrPeriodo` la suma.
   - **Visor SAT con BD vacía y `CfdisPage` "Todos los años":** Cuando `fecha_corte_sat === ""`, `c.fecha_fiscal > ""` oculta el 100% de CFDIs en `VisorSatPage`; en `CfdisPage`, elegir `"Histórico"`/`"Todos los años"` fija `yearPrefix = '2027'` poniendo en `$0.00` las 5 tarjetas KPI.
   - **Fechas fijas 2026:** `daysUntil` (`format.ts:181`) fija `referenceDate = '2026-11-19'` y múltiples páginas abren por defecto en `2026-10` / `2026-11`.
2. **Seguridad, concurrencia y estabilidad de backend (`server/`):**
   - **Validación X.509 FIEL Persona Moral (`efirmaVault.ts`):** `extractRfcFromCertificate` puede tomar el RFC del representante legal en lugar del de la empresa (o fallar con `Ñ`/`&`), y la detección de CSD no revisa `OU=` / `keyUsage` completo; además el fallback de llave maestra a `os.tmpdir()` es riesgoso.
   - **Concurrencia y pérdida de datos (`fileDatabase.ts` / `authService.ts` / `FiscalContext.tsx`):** Todos los JSON usan `.tmp` fijo sin mutex y un error de lectura transitorio en `loadState`/`loadUsers` sobrescribe el archivo entero; en cliente, `updateDb` invoca `PUT /api/state` fire-and-forget dentro del updater de `setDb` (sin manejo de `401`/`403`/`500` y con doble escritura en `StrictMode`).
   - **Hardening HTTP/RBAC:** CORS permite toda la red RFC1918 con credenciales (`apiRouter.ts:102-115`); `/api/auth/login` no limita longitud de contraseña ni body antes de `pbkdf2Sync`; `decodeURIComponent` en `extractSessionToken` (`authService.ts:230`) carece de `try/catch`; `tenantAccess.ts:282` verifica `ownerIds.size > 0` global en vez de por empresa; `normalizeSingleNayraProfile` (`fileDatabase.ts:9-16`) borra silenciosamente 4 correos `@tecnocontrol.com.mx` si se invitan; invitaciones en `UsuariosPage` no crean cuenta en `auth_users.json`; e historial Git conserva `.vault_master.key` / `fiscal_db.json` en commits previos (`5230865` / `68dd87c`).
   - **Conectores reales pendientes:** `server/sat/satWebService.ts` (firma RSA-SHA1 XMLDSig real + llamadas HTTPS SOAP al SAT) y `server/contable/aspelSaeConnector.ts` (conexión real Firebird/SQL Server a Aspel SAE) están en modo stub/en espera de credenciales.
3. **UI, documentos e IA (`src/`):**
   - **Modales atrapados por CSS:** `.animate-page-enter` (`index.css:66-76`) mantiene `transform: translateY(0) scale(1)` permanente (`animation-fill-mode: both`), atrapando los 14 modales `fixed inset-0` dentro de `<main>` (al hacer scroll se abren fuera de pantalla y detrás del Sidebar).
   - **Crash en chat IA:** La palabra española **`"constructor"`** (o `#fiscal/constructor`) dispara `TypeError` por lookup de prototipo en `CHAT_SHORTHAND` / `PAGE_GUIDE_CATALOG`, y al no tener `try/finally` en `FiscalContext.sendAssistantMessage`, congela el spinner `assistantThinking`.
   - **`DocumentosPage.tsx` PDFs reales:** Guarda `blob:` efímero en `fiscal_db.json` (se pierde al recargar), `PRODUCTION_CSP` bloquea `<iframe src="blob:...">` y falta validar cabecera `%PDF-` / subir a backend.
   - **Analizador Excel/CSV/Texto:** Fechas nativas de Excel (`Fecha Pago`/`Fecha Cobro`) se suman como pesos MXN sin `cellDates: true`; `extractMonetaryAmounts` trunca montos sin coma (`$50000.00` → `500`); `parseNaturalLanguageToIndicator` trunca montos con coma (`$50,000` → `50`); `basicNormalize` deja `.` final rechazando `"Quiero ver el IVA."`; y `zipProcessor`/DOCX/PPTX deben validar tamaño descomprimido vía stream.
   - **3 advertencias menores de `tsc --noUnusedLocals --noUnusedParameters`:** `AlertTriangle` (`VisorSatPage.tsx:3`), `CfdiRelacion` (`fiscalCalculations.ts:4`) y parámetro `empresa` (`fiscalCalculations.ts:1798`).
