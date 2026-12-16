import fs from 'node:fs';
import { DATA_DIR, IS_SERVERLESS } from '../runtime';
import path from 'node:path';
import type { FiscalDatabaseState, RolEmpresa, UsuarioEmpresa } from '../../src/types/fiscal';
import { upsertCuentaUsuario } from './authService';

/**
 * Cuentas iniciales de HEDMA TECNOCONTROL (definidas por Dirección, dic-2026).
 * Se aplican UNA sola vez por persona: si después un propietario cambia su rol desde
 * Usuarios, no se vuelve a sobrescribir.
 */
export const EMPRESA_HEDMA_ID = 'emp-hedma';
const MARCA = 'Configuración inicial';

export const USUARIOS_INICIALES: Array<{ nombre: string; correo: string; rol: RolEmpresa; area: string }> = [
  { nombre: 'Paloma Pinedo', correo: 'p.pinedo@tecnocontrol.com.mx', rol: 'propietario', area: 'Dirección' },
  { nombre: 'Martín de la O', correo: 'm.delao@tecnocontrol.com.mx', rol: 'propietario', area: 'Dirección' },
  { nombre: 'Cristina Acosta', correo: 'c.acosta@tecnocontrol.com.mx', rol: 'propietario', area: 'Gerencia Administrativa' },
  { nombre: 'Nayra Gutiérrez Alvarado', correo: 'contabilidad@tecnocontrol.com.mx', rol: 'contador', area: 'Contabilidad y Fiscal' },
  { nombre: 'Paola', correo: 'pagos@tecnocontrol.com.mx', rol: 'pagos', area: 'Pagos' },
];

export const AREA_POR_ROL: Record<RolEmpresa, string> = {
  propietario: 'Administración',
  contador: 'Contabilidad y Fiscal',
  pagos: 'Pagos',
  consulta: 'Consulta',
};

export function upsertMembresia(
  state: FiscalDatabaseState,
  datos: { empresaId: string; usuarioId: string; nombre: string; correo: string; rol: RolEmpresa; invitadoPor: string },
): FiscalDatabaseState {
  const correo = datos.correo.trim().toLowerCase();
  const nowIso = new Date().toISOString();
  const existente = state.usuarios.find(
    (u) => u.empresa_id === datos.empresaId && u.correo.trim().toLowerCase() === correo,
  );
  if (existente) {
    return {
      ...state,
      usuarios: state.usuarios.map((u) =>
        u === existente
          ? { ...u, nombre: datos.nombre, rol: datos.rol, usuario_id: datos.usuarioId, aceptado_en: u.aceptado_en || nowIso, invitado_por: datos.invitadoPor }
          : u,
      ),
    };
  }
  const nueva: UsuarioEmpresa = {
    id: `ue-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    usuario_id: datos.usuarioId,
    empresa_id: datos.empresaId,
    nombre: datos.nombre,
    correo,
    rol: datos.rol,
    invitado_por: datos.invitadoPor,
    invitado_en: nowIso,
    aceptado_en: nowIso,
  };
  return { ...state, usuarios: [nueva, ...state.usuarios] };
}

/**
 * Crea las cuentas que falten. Devuelve el estado (posiblemente modificado) y las contraseñas
 * temporales generadas, que también se escriben en server/data/CONTRASENAS_TEMPORALES.txt.
 */
export function aplicarUsuariosIniciales(state: FiscalDatabaseState): {
  state: FiscalDatabaseState;
  cambios: boolean;
  temporales: Array<{ correo: string; password: string }>;
} {
  if (!state.empresas.some((e) => e.id === EMPRESA_HEDMA_ID)) return { state, cambios: false, temporales: [] };
  let next = state;
  let cambios = false;
  const temporales: Array<{ correo: string; password: string }> = [];

  for (const u of USUARIOS_INICIALES) {
    const yaAplicado = next.usuarios.some(
      (m) => m.empresa_id === EMPRESA_HEDMA_ID && m.correo.toLowerCase() === u.correo && m.invitado_por === MARCA,
    );
    if (yaAplicado) continue;
    const r = upsertCuentaUsuario(u);
    if (r.passwordTemporal) temporales.push({ correo: u.correo, password: r.passwordTemporal });
    next = upsertMembresia(next, {
      empresaId: EMPRESA_HEDMA_ID,
      usuarioId: r.user.id,
      nombre: u.nombre,
      correo: u.correo,
      rol: u.rol,
      invitadoPor: MARCA,
    });
    cambios = true;
  }

  // En Vercel no hay disco permanente ni terminal: las contraseñas se generan desde
  // Usuarios › Restablecer contraseña (las ve en pantalla un Propietario).
  if (temporales.length > 0 && !IS_SERVERLESS) {
    const archivo = path.join(DATA_DIR, 'CONTRASENAS_TEMPORALES.txt');
    const lineas = [
      `# ${new Date().toISOString()} — Entregar en persona y BORRAR este archivo después.`,
      ...temporales.map((t) => `${t.correo}\t${t.password}`),
      '',
    ].join('\n');
    try {
      fs.writeFileSync(archivo, (fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf-8') : '') + lineas, {
        encoding: 'utf-8',
        mode: 0o600,
      });
    } catch {
      // si no se puede escribir el archivo, quedan en la terminal
    }
    for (const t of temporales) {
      // eslint-disable-next-line no-console
      console.warn(`[Usuarios] Cuenta creada ${t.correo} — contraseña temporal: ${t.password}`);
    }
  }
  return { state: next, cambios, temporales };
}
