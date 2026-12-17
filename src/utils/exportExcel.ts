import type { Cfdi, CfdiConcepto } from '../types/fiscal';
import { sanitizeExcelCell, sanitizeFileName } from './security';

// La librería de Excel (y la de ZIP) se descargan solo al exportar, no al abrir el portal
export function exportToExcel<T extends Record<string, unknown>>(
  rows: T[],
  fileName: string,
  sheetName = 'Datos',
): void {
  void import('xlsx')
    .then((XLSX) => escribirExcel(XLSX, rows, fileName, sheetName))
    .catch(() => {
      window.alert('No se pudo generar el archivo de Excel. Revisa tu conexión e intenta de nuevo.');
    });
}

function escribirExcel(
  XLSX: typeof import('xlsx'),
  rows: Record<string, unknown>[],
  fileName: string,
  sheetName: string,
): void {
  const rawRows: Record<string, unknown>[] =
    rows.length > 0 ? rows : [{ Aviso: 'Sin registros con los filtros actuales' }];
  // Neutralizar Excel / CSV Formula Injection (=, +, -, @, |) tanto en encabezados como en valores
  const safeRows: Record<string, unknown>[] = rawRows.map((row) => {
    const cleanRow: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      const safeKey = String(sanitizeExcelCell(k));
      cleanRow[safeKey] = sanitizeExcelCell(v);
    }
    return cleanRow;
  });
  const worksheet = XLSX.utils.json_to_sheet(safeRows);

  const keys = Object.keys(safeRows[0]);
  worksheet['!cols'] = keys.map((k) => {
    const maxLen = Math.max(
      k.length,
      ...safeRows.slice(0, 100).map((r) => String(r[k] ?? '').length),
    );
    return { wch: Math.min(Math.max(maxLen + 3, 12), 45) };
  });

  const safeSheetName =
    sheetName
      .replace(/[:\\/?*[\]]/g, '_')
      .trim()
      .slice(0, 31) || 'Datos';

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName);
  const safeBase = sanitizeFileName(fileName);
  const cleanName = safeBase.endsWith('.xlsx') ? safeBase : `${safeBase}.xlsx`;
  XLSX.writeFile(workbook, cleanName);
}

export function buildCfdiXmlString(cfdi: Cfdi, conceptos: CfdiConcepto[]): string {
  const escapeXml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const conceptosXml =
    conceptos.length > 0
      ? conceptos
          .map(
            (c) => `    <cfdi:Concepto ClaveProdServ="${escapeXml(c.clave_prod_serv)}" Cantidad="${c.cantidad}" ClaveUnidad="${escapeXml(c.unidad)}" Descripcion="${escapeXml(c.descripcion)}" ValorUnitario="${c.valor_unitario.toFixed(2)}" Importe="${c.importe.toFixed(2)}" ObjetoImp="${c.objeto_imp}" />`,
          )
          .join('\n')
      : `    <cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicios administrativos y de ingeniería" ValorUnitario="${cfdi.subtotal.toFixed(2)}" Importe="${cfdi.subtotal.toFixed(2)}" ObjetoImp="02" />`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="${cfdi.version}" Serie="${escapeXml(cfdi.serie)}" Folio="${escapeXml(cfdi.folio)}" Fecha="${cfdi.fecha_emision}" FormaPago="${cfdi.forma_pago}" SubTotal="${cfdi.subtotal.toFixed(2)}" Descuento="${cfdi.descuento.toFixed(2)}" Moneda="${cfdi.moneda}" TipoCambio="${cfdi.tipo_cambio}" Total="${cfdi.total.toFixed(2)}" TipoDeComprobante="${cfdi.tipo}" MetodoPago="${cfdi.metodo_pago}">
  <cfdi:Emisor Rfc="${escapeXml(cfdi.rfc_emisor)}" Nombre="${escapeXml(cfdi.nombre_emisor)}" RegimenFiscal="${escapeXml(cfdi.regimen_emisor)}" />
  <cfdi:Receptor Rfc="${escapeXml(cfdi.rfc_receptor)}" Nombre="${escapeXml(cfdi.nombre_receptor)}" RegimenFiscalReceptor="${escapeXml(cfdi.regimen_receptor)}" UsoCFDI="${escapeXml(cfdi.uso_cfdi)}" />
  <cfdi:Conceptos>
${conceptosXml}
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="${cfdi.iva_trasladado.toFixed(2)}" TotalImpuestosRetenidos="${(cfdi.iva_retenido + cfdi.isr_retenido).toFixed(2)}" />
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="${cfdi.uuid}" FechaTimbrado="${cfdi.fecha_timbrado}" />
  </cfdi:Complemento>
</cfdi:Comprobante>`;
}

/** Obtiene del servidor el XML ORIGINAL timbrado (con sello del SAT). Nunca se reconstruye. */
async function fetchOriginalXml(cfdi: Cfdi): Promise<string | null> {
  try {
    const res = await fetch(
      `/api/cfdi/xml?empresaId=${encodeURIComponent(cfdi.empresa_id)}&uuid=${encodeURIComponent(cfdi.uuid)}`,
      { credentials: 'same-origin' },
    );
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export function downloadSingleCfdiXml(cfdi: Cfdi, _conceptos?: CfdiConcepto[]): void {
  void fetchOriginalXml(cfdi).then((xml) => {
    if (!xml) {
      window.alert(
        'No hay XML original guardado para este CFDI. Vuelve a cargarlo en Sincronización › Carga manual.',
      );
      return;
    }
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeFileName(`${cfdi.uuid}.xml`);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

// Genera un .zip con el XML ORIGINAL de cada CFDI (<UUID>.xml); omite los que no tienen original guardado
export async function downloadMultipleCfdisBundle(
  cfdis: Cfdi[],
  _allConceptos: CfdiConcepto[],
  bundleName: string,
): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const faltantes: string[] = [];
  for (const c of cfdis) {
    const xml = await fetchOriginalXml(c);
    if (!xml) {
      faltantes.push(c.uuid);
      continue;
    }
    const folder = c.direccion === 'E' ? 'emitidos' : 'recibidos';
    zip.file(`${folder}/${sanitizeFileName(`${c.uuid}.xml`)}`, xml);
  }
  if (faltantes.length > 0) {
    zip.file('SIN_XML_ORIGINAL.txt', `CFDI sin XML original guardado (vuelve a cargarlos):\n${faltantes.join('\n')}\n`);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeBundle = sanitizeFileName(bundleName);
  a.download = safeBundle.endsWith('.zip') ? safeBundle : `${safeBundle}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
