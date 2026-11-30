/**
 * controllers/limpieza.controller.js
 * ---------------------------------------------------------------
 * Jornada de limpieza por QR. El hostal tiene UN código QR (con una
 * clave secreta única guardada en `ajustes`). La señora de limpieza lo
 * escanea con su celular al llegar → marca su ingreso; al irse lo
 * vuelve a escanear → marca su salida, qué habitaciones limpió y si
 * hubo incidentes. Todo queda en UNA sola fila de `staff_logs`, la
 * misma que se ve en "Historial de jornadas" del panel.
 *
 * Si se pierde o filtra el QR, el administrador genera uno nuevo y el
 * anterior deja de funcionar al instante.
 */
const crypto = require('crypto');
const db = require('../db');
const { newId } = require('../utils/ids');
const realtime = require('../realtime');
const { hoy } = require('../utils/fechas');

const CLAVE = 'qr_limpieza_token';
const pad = n => String(n).padStart(2, '0');
const horaAhora = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function tokenActual() {
  const row = db.prepare('SELECT valor FROM ajustes WHERE clave = ?').get(CLAVE);
  if (row && row.valor) return row.valor;
  return regenerarToken();
}
function regenerarToken() {
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare('INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').run(CLAVE, token);
  return token;
}
function tokenValido(t) {
  const actual = Buffer.from(tokenActual());
  const dado = Buffer.from(String(t || ''));
  return dado.length === actual.length && crypto.timingSafeEqual(dado, actual);
}

/** Jornada abierta (ingresó y aún no marcó salida) de hoy o de ayer (turno que cruza la medianoche). */
function jornadaAbierta(empleado) {
  return db.prepare(`
    SELECT * FROM staff_logs
    WHERE via_qr = 1 AND hora_salida IS NULL AND lower(empleado) = lower(?) AND fecha >= ?
    ORDER BY created_at DESC LIMIT 1
  `).get(empleado, hoy(-1)) || null;
}

/* ---------------- Panel (con sesión) ---------------- */

/** GET /api/employees/qr — clave del QR actual (admin y recepción). */
function verQr(req, res) { res.json({ token: tokenActual() }); }

/** POST /api/employees/qr/regenerar — nuevo QR; el anterior deja de servir. */
function nuevoQr(req, res) { res.json({ token: regenerarToken() }); }

/* ---------------- Celular de limpieza (sin sesión, con la clave del QR) ---------------- */

function exigirToken(req, res, next) {
  if (!tokenValido((req.body && req.body.k) || req.query.k)) {
    return res.status(403).json({ error: 'Este código QR ya no es válido. Pide el nuevo a la administración.' });
  }
  next();
}

/** GET /api/limpieza/estado?k=…&empleado=… */
function estado(req, res) {
  const empleado = String(req.query.empleado || '').trim();
  const habitaciones = db.prepare(`SELECT numero, estado FROM rooms ORDER BY CAST(numero AS INTEGER)`).all();
  res.json({
    hora: horaAhora(),
    jornada: empleado ? jornadaAbierta(empleado) : null,
    habitaciones,
  });
}

/** POST /api/limpieza/ingreso { k, empleado } */
function ingreso(req, res) {
  const empleado = String(req.body.empleado).trim();
  const abierta = jornadaAbierta(empleado);
  if (abierta) return res.status(409).json({ error: `Ya marcaste tu ingreso a las ${abierta.hora_ingreso}. Cuando te vayas, marca tu salida.`, jornada: abierta });

  const row = {
    id: newId(), empleado, fecha: hoy(), hora_ingreso: horaAhora(), hora_salida: null,
    habitaciones: 0, notas: null, registrado_por: 'QR (celular)', created_at: new Date().toISOString(),
  };
  db.prepare(`
    INSERT INTO staff_logs (id, empleado, fecha, hora_ingreso, hora_salida, habitaciones, notas, registrado_por, created_at, via_qr)
    VALUES (@id, @empleado, @fecha, @hora_ingreso, @hora_salida, @habitaciones, @notas, @registrado_por, @created_at, 1)
  `).run(row);
  realtime.broadcast('staff:changed', { reason: 'qr-ingreso' });
  res.status(201).json({ jornada: row });
}

/** POST /api/limpieza/salida { k, empleado, habitaciones: ['201','203'], incidentes, liberar } */
function salida(req, res) {
  const empleado = String(req.body.empleado).trim();
  const jornada = jornadaAbierta(empleado);
  if (!jornada) return res.status(409).json({ error: 'No encontramos tu ingreso de hoy. Primero marca tu ingreso.' });

  const existentes = new Set(db.prepare('SELECT numero FROM rooms').all().map(r => r.numero));
  const numeros = [...new Set((req.body.habitaciones || []).map(String))].filter(n => existentes.has(n));
  const incidentes = String(req.body.incidentes || '').trim().slice(0, 300);

  // Una sola línea de reporte: "Hab. 201, 203 · Incidentes: foco quemado en 205"
  const partes = [];
  if (numeros.length) partes.push(`Hab. ${numeros.join(', ')}`);
  partes.push(incidentes ? `Incidentes: ${incidentes}` : 'Sin incidentes');
  const notas = partes.join(' · ').slice(0, 500);

  let liberadas = [];
  db.transaction(() => {
    db.prepare('UPDATE staff_logs SET hora_salida = ?, habitaciones = ?, notas = ? WHERE id = ?')
      .run(horaAhora(), numeros.length, notas, jornada.id);
    // Lo que ella dejó limpio pasa a "libre" en el mapa (solo las que estaban en limpieza).
    if (req.body.liberar && numeros.length) {
      const upd = db.prepare(`UPDATE rooms SET estado = 'libre' WHERE numero = ? AND estado = 'limpieza'`);
      liberadas = numeros.filter(n => upd.run(n).changes > 0);
    }
  })();

  realtime.broadcast('staff:changed', { reason: 'qr-salida' });
  if (liberadas.length) realtime.broadcast('rooms:changed', { reason: 'limpieza-qr' });
  res.json({ ok: true, jornada: db.prepare('SELECT * FROM staff_logs WHERE id = ?').get(jornada.id), liberadas });
}

module.exports = { verQr, nuevoQr, exigirToken, estado, ingreso, salida };
