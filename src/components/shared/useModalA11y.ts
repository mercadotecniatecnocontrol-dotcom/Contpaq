import { useEffect } from 'react';

/**
 * Accesibilidad unificada para TODAS las ventanas emergentes del portal, sin tocar cada modal:
 *  - Esc cierra la ventana superior (usa su botón de cerrar o "Cancelar"; si no tiene, el fondo).
 *  - Tab / Shift+Tab se quedan dentro de la ventana abierta.
 *  - Al abrir se marca como diálogo (role="dialog", aria-modal) y recibe el foco;
 *    al cerrar, el foco regresa al botón que la abrió.
 * Detecta las ventanas por la clase común `animate-modal-backdrop`.
 */
const SELECTOR_FONDO = '.animate-modal-backdrop';
const ENFOCABLES =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function contenedorDe(fondo: Element): HTMLElement {
  // Ventanas con el panel dentro del fondo, o cajones (menú móvil) con el panel como hermano
  return (fondo.children.length > 0 ? fondo : fondo.parentElement || fondo) as HTMLElement;
}

function ventanaSuperior(): HTMLElement | null {
  const fondos = Array.from(document.querySelectorAll<HTMLElement>(SELECTOR_FONDO)).filter(
    (el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed',
  );
  return fondos.length ? fondos[fondos.length - 1] : null;
}

function enfocables(cont: HTMLElement): HTMLElement[] {
  return Array.from(cont.querySelectorAll<HTMLElement>(ENFOCABLES)).filter(
    (el) => !el.closest('[aria-hidden="true"]') && (el.offsetWidth > 0 || el.offsetHeight > 0),
  );
}

function botonCerrar(cont: HTMLElement): HTMLElement | null {
  const marcado = cont.querySelector<HTMLElement>('[data-modal-close], button[aria-label*="errar" i], button[title*="errar" i]');
  if (marcado) return marcado;
  const conX = Array.from(cont.querySelectorAll<HTMLElement>('button')).find((b) => b.querySelector('svg.lucide-x'));
  if (conX) return conX;
  return (
    Array.from(cont.querySelectorAll<HTMLElement>('button')).find((b) =>
      /^(cancelar|cerrar)$/i.test((b.textContent || '').trim()),
    ) || null
  );
}

export function useModalA11y(): void {
  useEffect(() => {
    const origen = new WeakMap<Element, Element | null>();

    const alAbrir = (fondo: HTMLElement) => {
      const cont = contenedorDe(fondo);
      const panel = (fondo.children.length > 0 ? (fondo.firstElementChild as HTMLElement) : cont) || cont;
      origen.set(fondo, document.activeElement);
      panel.setAttribute('role', panel.getAttribute('role') || 'dialog');
      panel.setAttribute('aria-modal', 'true');
      const titulo = panel.querySelector('h1, h2, h3');
      if (titulo && !panel.getAttribute('aria-label')) panel.setAttribute('aria-label', (titulo.textContent || '').trim().slice(0, 80));
      requestAnimationFrame(() => {
        if (cont.contains(document.activeElement)) return;
        if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
        panel.focus({ preventScroll: true });
      });
    };

    const alCerrar = (fondo: Element) => {
      const previo = origen.get(fondo);
      if (previo instanceof HTMLElement && previo.isConnected && !ventanaSuperior()) {
        previo.focus({ preventScroll: true });
      }
    };

    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          const fondos = n.matches(SELECTOR_FONDO) ? [n] : Array.from(n.querySelectorAll<HTMLElement>(SELECTOR_FONDO));
          fondos.forEach(alAbrir);
        });
        m.removedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          const fondos = n.matches(SELECTOR_FONDO) ? [n] : Array.from(n.querySelectorAll(SELECTOR_FONDO));
          fondos.forEach(alCerrar);
        });
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const fondo = ventanaSuperior();
      if (!fondo) return;
      const cont = contenedorDe(fondo);

      if (e.key === 'Escape') {
        e.preventDefault();
        const btn = botonCerrar(cont);
        if (btn) btn.click();
        else fondo.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return;
      }

      if (e.key === 'Tab') {
        const lista = enfocables(cont);
        if (lista.length === 0) {
          e.preventDefault();
          return;
        }
        const primero = lista[0];
        const ultimo = lista[lista.length - 1];
        const activo = document.activeElement as HTMLElement | null;
        if (!activo || !cont.contains(activo)) {
          e.preventDefault();
          (e.shiftKey ? ultimo : primero).focus();
        } else if (e.shiftKey && activo === primero) {
          e.preventDefault();
          ultimo.focus();
        } else if (!e.shiftKey && activo === ultimo) {
          e.preventDefault();
          primero.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      obs.disconnect();
      document.removeEventListener('keydown', onKey);
    };
  }, []);
}
