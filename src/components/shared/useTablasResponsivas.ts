import { useEffect } from 'react';

/**
 * Tablas legibles en celular sin tocar cada pantalla: a toda tabla dentro de <main> que tenga
 * encabezados se le agrega la clase `tabla-cards` y a cada celda el nombre de su columna
 * (data-label). El CSS (index.css) la muestra como tarjetas en pantallas chicas.
 * Una tabla puede excluirse con el atributo data-no-cards.
 */
export function useTablasResponsivas(): void {
  useEffect(() => {
    let pendiente = 0;
    const etiquetar = () => {
      pendiente = 0;
      document.querySelectorAll<HTMLTableElement>('main table:not([data-no-cards])').forEach((tabla) => {
        const ths = tabla.tHead?.rows[0]?.cells;
        if (!ths || ths.length < 2) return;
        const nombres = Array.from(ths).map((th) => (th.textContent || '').trim());
        tabla.classList.add('tabla-cards');
        Array.from(tabla.tBodies).forEach((tb) =>
          Array.from(tb.rows).forEach((tr) => {
            let col = 0;
            Array.from(tr.cells).forEach((td) => {
              const etiqueta = td.colSpan > 1 ? '' : nombres[col] || '';
              if (td.getAttribute('data-label') !== etiqueta) td.setAttribute('data-label', etiqueta);
              col += td.colSpan || 1;
            });
          }),
        );
      });
    };
    const programar = () => {
      if (!pendiente) pendiente = requestAnimationFrame(etiquetar);
    };
    programar();
    const obs = new MutationObserver(programar);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => {
      obs.disconnect();
      if (pendiente) cancelAnimationFrame(pendiente);
    };
  }, []);
}
