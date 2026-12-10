/**
 * routes/limpieza.routes.js
 * ---------------------------------------------------------------
 * API que usa el celular de la señora de limpieza al escanear el QR.
 * No pide usuario ni contraseña: la "llave" es la clave secreta que
 * va dentro del QR (ver limpieza.controller.js). Con límite de uso.
 */
const express = require('express');
const { body } = require('express-validator');
const rateLimit = require('express-rate-limit');
const validate = require('../middleware/validate');
const ctrl = require('../controllers/limpieza.controller');

const router = express.Router();

router.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera unos minutos.' },
}));
router.use(ctrl.exigirToken);

const nombre = body('empleado').trim().notEmpty().withMessage('Escribe tu nombre.')
  .isLength({ max: 60 }).withMessage('Nombre demasiado largo (máx. 60 caracteres).');

router.get('/estado', ctrl.estado);
router.post('/ingreso', [
  nombre,
  body('rol').optional().isIn(ctrl.ROLES).withMessage('Elige tu puesto: limpieza, recepción o cocina.'),
], validate, ctrl.ingreso);
router.post('/salida', [
  nombre,
  body('habitaciones').optional().isArray({ max: 100 }).withMessage('Lista de habitaciones inválida.'),
  body('habitaciones.*').isString().isLength({ max: 10 }),
  body('incidentes').optional({ values: 'falsy' }).isString().isLength({ max: 300 }).withMessage('Máximo 300 caracteres.'),
], validate, ctrl.salida);

module.exports = router;
