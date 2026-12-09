/**
 * routes/licencia.routes.js
 * ---------------------------------------------------------------
 *  GET  /api/licencia/estado          → público: aviso / bloqueo del panel
 *  POST /api/licencia/admin/ver       → (clave) estado completo + historial
 *  POST /api/licencia/admin/renovar   → (clave) suma meses al vencimiento
 *  POST /api/licencia/admin/configurar→ (clave) fija fecha / contacto
 *  POST /api/licencia/admin/suspender → (clave) suspende ya mismo
 *
 * Las rutas /admin solo funcionan con LICENCIA_CLAVE (variable de
 * entorno en Render), no con usuarios del panel. Límite de intentos
 * para que nadie la adivine probando.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const lic = require('../utils/licencia');
const realtime = require('../realtime');

const router = express.Router();

router.get('/estado', (req, res) => res.json(lic.estado(db)));

const admin = express.Router();
admin.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera 15 minutos.' },
}));
admin.use((req, res, next) => {
  if (!lic.claveConfigurada()) {
    return res.status(503).json({ error: 'Falta configurar LICENCIA_CLAVE en Render (Environment).' });
  }
  if (!lic.claveValida(req.body && req.body.clave)) {
    return res.status(403).json({ error: 'Clave incorrecta.' });
  }
  next();
});

const responder = res => {
  realtime.broadcast('licencia:changed', {});
  res.json({ ...lic.estado(db), historial: lic.historial(db) });
};

admin.post('/ver', (req, res) => res.json({ ...lic.estado(db), historial: lic.historial(db) }));

admin.post('/renovar', (req, res) => {
  const meses = Number(req.body.meses) || lic.MESES_POR_DEFECTO;
  if (!Number.isInteger(meses) || meses < 1 || meses > 24) {
    return res.status(400).json({ error: 'Meses inválidos (1 a 24).' });
  }
  lic.renovar(db, meses);
  responder(res);
});

admin.post('/configurar', (req, res, next) => {
  try {
    lic.configurar(db, req.body || {});
    responder(res);
  } catch (err) { next(err); }
});

admin.post('/suspender', (req, res) => {
  lic.suspenderAhora(db);
  responder(res);
});

router.use('/admin', admin);

/**
 * Middleware para el resto de la API del panel: si está vencido,
 * corta con 423 (Locked). El sitio público, la salud del servidor y
 * esta misma ruta de licencia siguen funcionando.
 */
function exigirLicencia(req, res, next) {
  const e = lic.estado(db);
  if (e.estado !== 'bloqueado') return next();
  res.status(423).json({
    error: 'Sistema suspendido por mantenimiento. Comuníquese con su ingeniero.',
    bloqueado: true,
    licencia: e,
  });
}

module.exports = { router, exigirLicencia };
