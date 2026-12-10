/**
 * limpieza.js — asistencia del personal que abre el QR en el celular.
 * Tres puestos: limpieza, recepción y cocina. Primer escaneo del día →
 * marca INGRESO. Segundo escaneo → marca SALIDA (limpieza además marca
 * habitaciones e incidentes; recepción y cocina, novedades del turno).
 * Todo queda en una sola fila del "Historial de jornadas" del panel.
 */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const k = new URLSearchParams(location.search).get('k') || '';
  const KEY_NOMBRE = 'hd_limpieza_nombre';
  const KEY_ROL = 'hd_qr_rol';
  const ROL_TXT = { limpieza: '🧹 Limpieza', recepcion: '🛎️ Recepción', cocina: '🍳 Cocina' };
  let nombre = localStorage.getItem(KEY_NOMBRE) || '';
  let rol = localStorage.getItem(KEY_ROL) || '';
  let rolElegido = rol;
  let seleccion = new Set();

  async function api(path, opts = {}) {
    const res = await fetch('/api/limpieza' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify({ ...opts.body, k }) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const det = data.detalles && data.detalles[0] && data.detalles[0].mensaje;
      throw new Error(det || data.error || 'No se pudo conectar. Revisa tu internet.');
    }
    return data;
  }

  const pasos = ['paso-nombre', 'paso-ingreso', 'paso-salida', 'paso-listo'];
  function mostrar(id) {
    pasos.forEach(p => $('#' + p).classList.toggle('hidden', p !== id));
    document.querySelectorAll('.quien').forEach(el => { el.textContent = nombre; });
    document.querySelectorAll('.puesto-txt').forEach(el => { el.textContent = ROL_TXT[rol] || ''; });
  }
  const error = msg => { $('#error').textContent = msg || ''; };

  const pad = n => String(n).padStart(2, '0');
  function reloj() {
    const d = new Date();
    const t = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    $('#reloj-in').textContent = t; $('#reloj-out').textContent = t;
    const h = d.getHours();
    $('#saludo').textContent = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  }
  setInterval(reloj, 10000); reloj();

  async function cargar() {
    error('');
    if (!k) { error('Este enlace no tiene la clave del QR. Escanea el QR del hostal otra vez.'); return; }
    if (!nombre || !rol) { $('#nombre').value = nombre; marcarRol(rolElegido); mostrar('paso-nombre'); return; }
    try {
      const est = await api('/estado?k=' + encodeURIComponent(k) + '&empleado=' + encodeURIComponent(nombre));
      if (!est.jornada) { mostrar('paso-ingreso'); return; }
      $('#hora-ingreso').textContent = est.jornada.hora_ingreso;
      // El puesto de la jornada abierta manda (por si cambió en este celular).
      if (est.jornada.rol) rol = est.jornada.rol;
      const esLimpieza = rol === 'limpieza';
      $('#bloque-limpieza').classList.toggle('hidden', !esLimpieza);
      $('#chk-liberar').classList.toggle('hidden', !esLimpieza);
      $('#lbl-incidentes').textContent = esLimpieza
        ? '¿Pasó algo o hay algún problema en alguna habitación?'
        : '¿Alguna novedad de tu turno?';
      $('#incidentes').placeholder = esLimpieza
        ? 'Ej. 205: foco quemado. 210: falta papel higiénico. (Déjalo vacío si todo estuvo bien)'
        : (rol === 'cocina' ? 'Ej. Falta gas, se acabó el aceite. (Déjalo vacío si todo estuvo bien)' : 'Ej. Huésped de la 204 pidió toallas extra. (Déjalo vacío si todo estuvo bien)');
      if (esLimpieza) pintarHabitaciones(est.habitaciones);
      mostrar('paso-salida');
    } catch (e) { error(e.message); }
  }

  function pintarHabitaciones(lista) {
    const txt = { libre: 'libre', ocupado: 'ocupada', limpieza: 'por limpiar', mantenimiento: 'manten.' };
    $('#rooms').innerHTML = '';
    lista.forEach(r => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'room' + (r.estado === 'limpieza' ? ' limpieza' : '');
      b.innerHTML = `${r.numero}<small>${txt[r.estado] || r.estado}</small>`;
      b.onclick = () => {
        if (seleccion.has(r.numero)) seleccion.delete(r.numero); else seleccion.add(r.numero);
        b.classList.toggle('sel', seleccion.has(r.numero));
        const n = seleccion.size;
        $('#contador').textContent = `${n} habitaci${n === 1 ? 'ón marcada' : 'ones marcadas'}`;
      };
      $('#rooms').appendChild(b);
    });
  }

  function marcarRol(r) {
    rolElegido = r;
    document.querySelectorAll('#roles .rol').forEach(b => b.classList.toggle('sel', b.dataset.rol === r));
  }
  document.querySelectorAll('#roles .rol').forEach(b => b.onclick = () => marcarRol(b.dataset.rol));

  $('#btn-nombre').onclick = () => {
    const v = $('#nombre').value.trim();
    if (v.length < 2) { error('Escribe tu nombre.'); return; }
    if (!rolElegido) { error('Elige tu puesto: limpieza, recepción o cocina.'); return; }
    nombre = v; rol = rolElegido;
    localStorage.setItem(KEY_NOMBRE, v); localStorage.setItem(KEY_ROL, rol);
    cargar();
  };
  document.querySelectorAll('[data-cambiar]').forEach(b => b.onclick = () => {
    $('#nombre').value = nombre; marcarRol(rol); mostrar('paso-nombre');
  });

  $('#btn-ingreso').onclick = async () => {
    const btn = $('#btn-ingreso'); btn.disabled = true; error('');
    try {
      const { jornada } = await api('/ingreso', { method: 'POST', body: { empleado: nombre, rol } });
      $('#resumen').innerHTML = `<div>Ingreso: <b>${jornada.hora_ingreso}</b></div><div>Cuando termines, vuelve a escanear el QR para marcar tu salida.</div>`;
      mostrar('paso-listo');
    } catch (e) { error(e.message); cargar(); }
    btn.disabled = false;
  };

  $('#btn-salida').onclick = async () => {
    if (rol === 'limpieza' && !seleccion.size && !confirm('No marcaste ninguna habitación. ¿Enviar igual?')) return;
    const btn = $('#btn-salida'); btn.disabled = true; error('');
    try {
      const r = await api('/salida', { method: 'POST', body: {
        empleado: nombre, habitaciones: [...seleccion],
        incidentes: $('#incidentes').value.trim(), liberar: $('#liberar').checked,
      } });
      const j = r.jornada;
      const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      $('#resumen').innerHTML = `
        <div>Ingreso: <b>${esc(j.hora_ingreso)}</b> · Salida: <b>${esc(j.hora_salida)}</b></div>
        ${rol === 'limpieza' ? `<div>Habitaciones limpiadas: <b>${j.habitaciones}</b></div>` : ''}
        <div>${esc(j.notas || '')}</div>
        ${r.liberadas.length ? `<div>Pasaron a libre: ${esc(r.liberadas.join(', '))}</div>` : ''}`;
      mostrar('paso-listo');
    } catch (e) { error(e.message); }
    btn.disabled = false;
  };

  cargar();
})();
