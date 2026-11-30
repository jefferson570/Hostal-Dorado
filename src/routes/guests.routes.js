const express = require('express');
const { requireAuth } = require('../middleware/auth');
const ctrl = require('../controllers/guests.controller');

const router = express.Router();
router.use(requireAuth);

router.get('/', ctrl.list);
router.get('/:id/history', ctrl.history);

// Consulta a RENIEC con límite propio: cada consulta puede costar en el plan del proveedor.
const rateLimit = require('express-rate-limit');
router.get('/dni/:numero',
  rateLimit({ windowMs: 60 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Demasiadas consultas de DNI en una hora. Espera un momento.' } }),
  ctrl.consultarDni);

module.exports = router;
