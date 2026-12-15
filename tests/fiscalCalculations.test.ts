/**
 * Pruebas de los cálculos fiscales críticos (IVA en flujo, ISR persona moral, PPD en dólares).
 * Ejecutar con: npm test
 */
import {
  getIsrPeriodo,
  getIvaFlujoPeriodo,
  getPagoProvisionalIsr,
  getPpdPendientesCobro,
} from '../src/services/fiscalCalculations';
import { createEmptyFiscalState } from '../src/services/fiscalRepository';
import type { Cfdi, FiscalDatabaseState } from '../src/types/fiscal';

let fallas = 0;
function igual(nombre: string, real: number, esperado: number): void {
  const ok = Math.abs(real - esperado) < 0.01;
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}: ${real} (esperado ${esperado})`);
}

const base = {
  empresa_id: 'e',
  version: '4.0',
  serie: 'A',
  folio: '1',
  fecha_emision: '',
  fecha_timbrado: '',
  rfc_emisor: '',
  nombre_emisor: '',
  regimen_emisor: '',
  rfc_receptor: '',
  nombre_receptor: '',
  regimen_receptor: '',
  uso_cfdi: 'G03',
  forma_pago: '03',
  moneda: 'MXN',
  tipo_cambio: 1,
  descuento: 0,
  iva_retenido: 0,
  isr_retenido: 0,
  ieps: 0,
  estatus_sat: 'vigente',
  fecha_cancelacion: null,
  xml_path: '',
  origen: 'manual',
};
const cfdi = (o: Record<string, unknown>): Cfdi =>
  ({
    ...base,
    ...o,
    total_mxn: (o.total as number) * ((o.tipo_cambio as number) || 1),
  }) as unknown as Cfdi;

const st: FiscalDatabaseState = createEmptyFiscalState();
st.empresas = [
  {
    id: 'e',
    rfc: 'HTE1107133B3',
    razon_social: 'HEDMA TECNOCONTROL',
    regimen: '601',
    regimen_descripcion: 'General de Ley Personas Morales',
    tipo_persona: 'moral',
    favorita: true,
    ultimo_acceso: '',
    codigo_postal: '',
    coeficiente_utilidad: 0.1,
  },
];
st.cfdis = [
  // Emitido PUE: 100,000 + IVA 16,000; el cliente nos retiene 10,666.67 de IVA
  cfdi({ uuid: 'E1', direccion: 'E', tipo: 'I', metodo_pago: 'PUE', fecha_fiscal: '2026-11-05', subtotal: 100000, total: 105333.33, iva_trasladado: 16000, iva_retenido: 10666.67 }),
  // Flete recibido PUE: 10,000 + IVA 1,600; retenemos 4 % = 400 (por enterar)
  cfdi({ uuid: 'R1', direccion: 'R', tipo: 'I', metodo_pago: 'PUE', fecha_fiscal: '2026-11-06', subtotal: 10000, total: 11200, iva_trasladado: 1600, iva_retenido: 400 }),
  // Emitido PPD en USD: 1,000 USD + 160 USD IVA, TC 18.50 (IVA guardado en MXN: 2,960)
  cfdi({ uuid: 'E2', direccion: 'E', tipo: 'I', metodo_pago: 'PPD', fecha_fiscal: '2026-10-10', subtotal: 1000, total: 1160, moneda: 'USD', tipo_cambio: 18.5, iva_trasladado: 2960 }),
  cfdi({ uuid: 'P1', direccion: 'E', tipo: 'P', metodo_pago: 'PUE', fecha_fiscal: '2026-11-15', subtotal: 0, total: 0, iva_trasladado: 0 }),
];
// REP: se cobra la mitad (importe ya convertido a MXN por el parser)
st.pagos = [
  {
    id: 'pg1',
    empresa_id: 'e',
    uuid_pago: 'P1',
    uuid_documento: 'E2',
    num_parcialidad: 1,
    saldo_anterior: 21460,
    importe_pagado: 10730,
    saldo_insoluto: 10730,
    fecha_pago: '2026-11-15',
    fecha_emision_rep: '2026-11-15',
    forma_pago: '03',
  },
];

const iva = getIvaFlujoPeriodo(st, 'e', '2026-11');
igual('IVA trasladado (PUE + mitad del PPD en USD)', iva.ivaTrasladado, 17480);
igual('IVA acreditable', iva.ivaAcreditable, 1600);
igual('IVA retenido por clientes', iva.ivaRetenido, 10666.67);
igual('IVA retenido a proveedores (por enterar)', iva.ivaRetenidoPorEnterar, 400);
igual('IVA a cargo', iva.ivaACargo, 5213.33);

igual('ISR ingresos devengados octubre (PPD por emisión)', getIsrPeriodo(st, 'e', '2026-10').totalIngresos, 18500);
igual('ISR ingresos devengados noviembre', getIsrPeriodo(st, 'e', '2026-11').totalIngresos, 100000);
const pp = getPagoProvisionalIsr(st, 'e', '2026-11');
igual('Pagos provisionales previos (octubre)', pp.pagosPrevios, 555);
igual('Pago provisional noviembre', pp.pagoProvisional, 3000);

const pend = getPpdPendientesCobro(st, 'e').find((x) => x.cfdi.uuid === 'E2');
igual('Saldo PPD en USD pendiente (MXN)', pend ? pend.pendiente : -1, 10730);

if (fallas > 0) {
  console.error(`\n${fallas} prueba(s) fallaron`);
  (globalThis as unknown as { process: { exit(code: number): void } }).process.exit(1);
}
console.log('\nTodas las pruebas pasaron');
