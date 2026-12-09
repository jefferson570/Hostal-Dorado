/**
 * utils/licencia.js
 * ---------------------------------------------------------------
 * Control del pago del servicio (mantenimiento del sistema).
 *
 *  - El sistema "vence" un día a las 8:00 p.m. (hora de Perú).
 *  - Desde 2 días antes (a las 8:00 p.m.) el panel muestra un aviso
 *    para que el cliente se comunique con su ingeniero.
 *  - A la hora del vencimiento el panel queda suspendido: la API del
 *    personal responde 423 y la pantalla muestra el motivo.
 *    NO se borra ningún dato: al renovar, todo vuelve tal cual.
 *  - Solo el ingeniero renueva, desde la página oculta /licencia,
 *    con la clave LICENCIA_CLAVE (variable de entorno de Render).
 *    Ningún usuario del panel (ni el admin del hostal) puede hacerlo.
 *
 * Si LICENCIA_CLAVE no está definida, todo esto queda apagado
 * (útil en desarrollo local).
 */
const crypto = require('crypto');

const HORA_CORTE = 20;                       // 8:00 p.m.
const AVISO_MS = 2 * 24 * 60 * 60 * 1000;     // 2 días antes
const MESES_POR_DEFECTO = 2;                  // pago cada 2 meses

const K = {
  vence: 'licencia_vence',          // 'AAAA-MM-DD'
  contacto: 'licencia_contacto',    // nombre del ingeniero
  whatsapp: 'licencia_whatsapp',    // solo dígitos, con código de país (51...)
  historial: 'licencia_historial',  // JSON: últimas renovaciones
};

const claveConfigurada = () => (process.env.LICENCIA_CLAVE || '').trim();

function claveValida(intento) {
  const real = claveConfigurada();
  if (!real || typeof intento !== 'string') return false;
  const a = crypto.createHash('sha256').update(intento).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

const leer = (db, k) => (db.prepare('SELECT valor FROM ajustes WHERE clave = ?').get(k) || {}).valor || null;
const escribir = (db, k, v) => db.prepare(
  'INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor'
).run(k, v);

const esFecha = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00'));
const aISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Momento exacto del corte: el día de vencimiento a las 8:00 p.m. (TZ del proceso = America/Lima). */
function momentoCorte(venceISO) {
  const [y, m, d] = venceISO.split('-').map(Number);
  return new Date(y, m - 1, d, HORA_CORTE, 0, 0, 0);
}

/** Suma meses respetando fin de mes (31 ene + 1 mes = 28/29 feb). */
function sumarMeses(fechaISO, meses) {
  const [y, m, d] = fechaISO.split('-').map(Number);
  const destino = new Date(y, m - 1 + meses, 1);
  const ultimo = new Date(destino.getFullYear(), destino.getMonth() + 1, 0).getDate();
  destino.setDate(Math.min(d, ultimo));
  return aISO(destino);
}

/** Estado público (lo que ve el panel). No revela nada sensible. */
function estado(db, ahora = new Date()) {
  const base = {
    activo: false, estado: 'ok', vence: null, corte: null, restante_ms: null,
    contacto: leer(db, K.contacto) || 'su ingeniero', whatsapp: leer(db, K.whatsapp) || null,
  };
  const vence = leer(db, K.vence);
  if (!claveConfigurada() || !vence) return base;

  const corte = momentoCorte(vence);
  const restante = corte.getTime() - ahora.getTime();
  let e = 'ok';
  if (restante <= 0) e = 'bloqueado';
  else if (restante <= AVISO_MS) e = 'aviso';
  return { ...base, activo: true, estado: e, vence, corte: corte.toISOString(), restante_ms: Math.max(0, restante) };
}

function historial(db) {
  try { return JSON.parse(leer(db, K.historial) || '[]'); } catch (_) { return []; }
}
function anotar(db, accion, detalle) {
  const h = historial(db);
  h.unshift({ fecha: new Date().toISOString(), accion, detalle });
  escribir(db, K.historial, JSON.stringify(h.slice(0, 30)));
}

/**
 * Renueva N meses. Se cuenta desde la fecha de vencimiento (así el ciclo
 * no se corre si paga 1 día tarde). Si ya está muy atrasado y aun sumando
 * quedaría vencido, se cuenta desde hoy.
 */
function renovar(db, meses = MESES_POR_DEFECTO) {
  const hoy = aISO(new Date());
  const actual = leer(db, K.vence);
  let nueva = sumarMeses(actual || hoy, meses);
  if (momentoCorte(nueva) <= new Date()) nueva = sumarMeses(hoy, meses);
  escribir(db, K.vence, nueva);
  anotar(db, 'renovar', `+${meses} mes(es): ${actual || '—'} → ${nueva}`);
  return nueva;
}

/** Fija a mano la fecha de vencimiento y/o los datos de contacto. */
function configurar(db, { vence, contacto, whatsapp } = {}) {
  if (vence !== undefined && vence !== null && vence !== '') {
    if (!esFecha(vence)) throw Object.assign(new Error('Fecha inválida (usa AAAA-MM-DD).'), { status: 400 });
    const antes = leer(db, K.vence);
    escribir(db, K.vence, vence);
    anotar(db, 'fijar', `${antes || '—'} → ${vence}`);
  }
  if (typeof contacto === 'string') escribir(db, K.contacto, contacto.trim().slice(0, 80));
  if (typeof whatsapp === 'string') escribir(db, K.whatsapp, whatsapp.replace(/\D/g, '').slice(0, 15));
}

/** Suspende ya mismo (por si lo necesitas). */
function suspenderAhora(db) {
  const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
  escribir(db, K.vence, aISO(ayer));
  anotar(db, 'suspender', 'Suspendido manualmente');
}

module.exports = {
  HORA_CORTE, MESES_POR_DEFECTO,
  claveConfigurada, claveValida, estado, renovar, configurar, suspenderAhora, historial, sumarMeses,
};
