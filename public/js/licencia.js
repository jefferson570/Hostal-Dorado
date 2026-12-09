/**
 * licencia.js — página oculta /licencia (solo el ingeniero).
 * Con la clave LICENCIA_CLAVE se renueva, se fija la fecha o se suspende.
 */
(function () {
  const $ = s => document.querySelector(s);
  const KEY = 'dorado_lic_clave';
  let clave = '';
  try { clave = localStorage.getItem(KEY) || ''; } catch (_) { /* */ }

  async function llamar(ruta, extra = {}) {
    const r = await fetch('/api/licencia/admin/' + ruta, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clave, ...extra }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Error inesperado.');
    return d;
  }
  const msg = (t, ok) => { const m = $('#msg'); m.textContent = t; m.className = 'msg ' + (ok ? 'bien' : 'err'); };
  const fmt = iso => new Date(iso).toLocaleString('es-PE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Lima' });

  function pintar(d) {
    const e = $('#estado');
    if (!d.activo) {
      e.className = 'estado off';
      e.textContent = 'Sin fecha de vencimiento: el control está apagado. Pon una fecha en Ajustes.';
    } else {
      const dias = Math.floor(d.restante_ms / 86400000);
      const textos = {
        ok: `🟢 Activo — vence el ${fmt(d.corte)} (faltan ${dias} días)`,
        aviso: `🟡 En aviso — se corta el ${fmt(d.corte)}`,
        bloqueado: `🔴 SUSPENDIDO desde el ${fmt(d.corte)}`,
      };
      e.className = 'estado ' + d.estado;
      e.textContent = textos[d.estado];
    }
    $('#vence').value = d.vence || '';
    $('#contacto').value = d.contacto && d.contacto !== 'su ingeniero' ? d.contacto : '';
    $('#whatsapp').value = d.whatsapp || '';
    const h = $('#hist'); h.textContent = '';
    (d.historial || []).forEach(x => {
      const li = document.createElement('li');
      li.textContent = `${new Date(x.fecha).toLocaleString('es-PE', { timeZone: 'America/Lima' })} — ${x.detalle}`;
      h.appendChild(li);
    });
    if (!h.children.length) h.innerHTML = '<li>Sin movimientos aún.</li>';
  }

  async function entrar() {
    try {
      const d = await llamar('ver');
      $('#sec-login').classList.add('oculto');
      $('#panel').classList.remove('oculto');
      pintar(d);
    } catch (err) {
      const m = $('#msg-login'); m.textContent = err.message; m.className = 'msg err';
      try { localStorage.removeItem(KEY); } catch (_) { /* */ }
    }
  }

  $('#f-login').addEventListener('submit', e => {
    e.preventDefault();
    clave = $('#clave').value;
    if ($('#recordar').checked) { try { localStorage.setItem(KEY, clave); } catch (_) { /* */ } }
    entrar();
  });

  $('#b-renovar').addEventListener('click', async () => {
    const meses = Number($('#meses').value);
    if (!confirm(`¿Confirmas que ya te pagó y renuevas ${meses} mes(es)?`)) return;
    try { const d = await llamar('renovar', { meses }); pintar(d); msg('Renovado. El panel del hostal se desbloquea solo en unos segundos.', true); }
    catch (err) { msg(err.message); }
  });

  $('#f-config').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const d = await llamar('configurar', { vence: $('#vence').value, contacto: $('#contacto').value, whatsapp: $('#whatsapp').value });
      pintar(d); msg('Ajustes guardados.', true);
    } catch (err) { msg(err.message); }
  });

  $('#b-suspender').addEventListener('click', async () => {
    if (!confirm('¿Suspender el sistema del hostal AHORA?')) return;
    try { const d = await llamar('suspender'); pintar(d); msg('Sistema suspendido.', true); }
    catch (err) { msg(err.message); }
  });

  $('#b-salir').addEventListener('click', () => {
    try { localStorage.removeItem(KEY); } catch (_) { /* */ }
    location.reload();
  });

  if (clave) entrar();
})();
