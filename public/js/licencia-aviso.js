/**
 * licencia-aviso.js
 * ---------------------------------------------------------------
 * Aviso de pago del servicio en el panel del personal.
 *  - 2 días antes del corte (8:00 p.m.): ventana de aviso + franja fija.
 *  - Llegada la hora: pantalla de "Sistema suspendido" que no se puede
 *    cerrar. El servidor también rechaza la API (no basta con borrar
 *    este aviso del navegador).
 *  - Al renovar desde /licencia, el panel se desbloquea solo en segundos.
 */
(function () {
  const css = `
  .lic-franja{position:fixed;left:0;right:0;bottom:0;z-index:9000;background:#8A6412;color:#fff;
    font:600 14px/1.35 Inter,system-ui,sans-serif;padding:10px 14px;text-align:center;box-shadow:0 -2px 12px rgba(0,0,0,.25)}
  .lic-franja a{color:#fff;text-decoration:underline}
  .lic-capa{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:20px;
    background:rgba(23,15,10,.78);backdrop-filter:blur(3px)}
  .lic-capa.total{background:#170F0A}
  .lic-caja{max-width:460px;width:100%;max-height:calc(100vh - 40px);overflow:auto;background:#FFFDF8;color:#241B14;border-radius:16px;padding:26px 24px;
    text-align:center;font:15px/1.5 Inter,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.45);border-top:6px solid #C9A227}
  .lic-caja h2{margin:6px 0 10px;font-size:21px}
  .lic-caja .ico{font-size:40px}
  .lic-caja .fecha{display:inline-block;margin:6px 0 12px;padding:6px 12px;border-radius:8px;background:#FAEFD6;color:#8A6412;font-weight:700}
  .lic-caja .bloq .fecha{background:#F8E3E3;color:#B03A3A}
  .lic-btns{display:flex;flex-direction:column;gap:8px;margin-top:16px}
  .lic-btns a,.lic-btns button{display:block;padding:12px;border-radius:10px;border:0;font:700 15px Inter,system-ui,sans-serif;cursor:pointer;text-decoration:none}
  .lic-wa{background:#1F8F4E;color:#fff}
  .lic-sec{background:#F3EBDC;color:#241B14}
  .lic-lista{text-align:left;margin:4px 0 12px;padding:12px 14px;border-radius:10px;background:#F3EBDC;font-size:13.5px;line-height:1.45}
  .lic-lista strong{display:block;margin-bottom:6px;font-size:13px;color:#6A5B4B;text-transform:uppercase;letter-spacing:.04em}
  .lic-lista ol{margin:0;padding-left:20px}
  .lic-lista li{margin:3px 0}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const fechaCorte = e => new Date(e.corte).toLocaleString('es-PE', {
    weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Lima',
  });
  function quedan(ms) {
    const h = Math.ceil(ms / 3600000);
    if (h >= 24) { const d = Math.round(h / 24); return `${d} día${d === 1 ? '' : 's'}`; }
    return `${h} hora${h === 1 ? '' : 's'}`;
  }
  const quedaN = ms => (quedan(ms).startsWith('1 ') ? 'Le queda' : 'Le quedan');
  // Qué incluye el mantenimiento del servicio (se muestra en el aviso y en el bloqueo).
  const TAREAS = [
    'Actualización general del backend y del funcionamiento en red del sistema.',
    'Actualización de cookies, servicios e integración con Google.',
    'Configuración y renovación del hosting (servidor y base de datos).',
    'Respaldo y seguridad de su información.',
  ];
  function lista() {
    const box = el('div', 'lic-lista');
    box.appendChild(el('strong', null, 'El mantenimiento incluye'));
    const ol = el('ol');
    TAREAS.forEach(t => ol.appendChild(el('li', null, t)));
    box.appendChild(ol);
    return box;
  }
  function linkWa(e, texto) {
    if (!e.whatsapp) return null;
    const a = el('a', 'lic-wa', `Escribir a ${e.contacto} por WhatsApp`);
    a.href = `https://wa.me/${e.whatsapp}?text=${encodeURIComponent(texto)}`;
    a.target = '_blank'; a.rel = 'noopener';
    return a;
  }

  let capa = null, franja = null, ultimoEstado = null;
  const quitar = () => { if (capa) { capa.remove(); capa = null; } if (franja) { franja.remove(); franja = null; } };

  function mostrarAviso(e) {
    if (!franja) { franja = el('div', 'lic-franja'); document.body.appendChild(franja); }
    franja.textContent = `⚠️ ${quedaN(e.restante_ms)} ${quedan(e.restante_ms)} para el mantenimiento del sistema (corte: ${fechaCorte(e)}). Comuníquese con ${e.contacto}.`;

    const clave = 'lic_aviso_visto_' + e.vence;
    try { if (sessionStorage.getItem(clave)) return; } catch (_) { /* sin storage */ }
    if (capa) return;
    capa = el('div', 'lic-capa');
    const caja = el('div', 'lic-caja');
    caja.append(
      el('div', 'ico', '🛠️'),
      el('h2', null, `${quedaN(e.restante_ms)} ${quedan(e.restante_ms)}`),
      el('p', null, `Antes de que se bloquee el sistema, póngase en contacto con ${e.contacto}, el ingeniero que realizó el sistema, para hacer el debido mantenimiento y renovación.`),
      el('div', 'fecha', `Corte: ${fechaCorte(e)}`),
      lista(),
    );
    const btns = el('div', 'lic-btns');
    const wa = linkWa(e, 'Hola, le escribo del Hostal El Dorado por el mantenimiento del sistema.');
    if (wa) btns.appendChild(wa);
    const ok = el('button', 'lic-sec', 'Entendido');
    ok.type = 'button';
    ok.onclick = () => { try { sessionStorage.setItem(clave, '1'); } catch (_) { /* */ } capa.remove(); capa = null; };
    btns.appendChild(ok);
    caja.appendChild(btns); capa.appendChild(caja); document.body.appendChild(capa);
  }

  function mostrarBloqueo(e) {
    if (franja) { franja.remove(); franja = null; }
    if (capa && capa.dataset.tipo === 'bloq') return;
    if (capa) capa.remove();
    capa = el('div', 'lic-capa total'); capa.dataset.tipo = 'bloq';
    const caja = el('div', 'lic-caja');
    const cuerpo = el('div', 'bloq');
    cuerpo.append(
      el('div', 'ico', '🔒'),
      el('h2', null, 'Sistema suspendido por mantenimiento'),
      el('p', null, `No puede usar el sistema en este momento porque está pendiente el mantenimiento y renovación del servicio. Comuníquese con ${e.contacto}, el ingeniero que realizó el sistema.`),
      lista(),
      el('p', null, 'Sus datos están guardados y seguros: todo vuelve a funcionar apenas se reactive.'),
    );
    const btns = el('div', 'lic-btns');
    const wa = linkWa(e, 'Hola, le escribo del Hostal El Dorado: el sistema está suspendido, quiero realizar el pago del mantenimiento.');
    if (wa) btns.appendChild(wa);
    const rev = el('button', 'lic-sec', 'Ya pagué — volver a verificar');
    rev.type = 'button';
    rev.onclick = () => revisar(true);
    btns.appendChild(rev);
    caja.append(cuerpo, btns); capa.appendChild(caja); document.body.appendChild(capa);
  }

  function aplicar(e) {
    if (!e) return;
    const antes = ultimoEstado; ultimoEstado = e.estado;
    if (e.estado === 'bloqueado') return mostrarBloqueo(e);
    if (antes === 'bloqueado') { location.reload(); return; } // se reactivó
    if (e.estado === 'aviso') return mostrarAviso(e);
    quitar();
  }

  async function revisar(manual) {
    try {
      const r = await fetch('/api/licencia/estado', { cache: 'no-store' });
      const e = await r.json();
      aplicar(e);
      if (manual && e.estado === 'bloqueado') alert('Aún no se ha reactivado. Si ya pagó, avise a su ingeniero para que lo active.');
    } catch (_) { /* sin conexión: se reintenta luego */ }
  }

  window.mostrarBloqueoLicencia = e => { ultimoEstado = 'bloqueado'; mostrarBloqueo(e || { contacto: 'su ingeniero' }); };

  // Revisa al abrir y luego cada minuto (cada 15 s si está suspendido, para
  // que se desbloquee rápido apenas lo actives).
  const ciclo = () => { revisar(false); setTimeout(ciclo, ultimoEstado === 'bloqueado' ? 15000 : 60000); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ciclo); else ciclo();
})();
