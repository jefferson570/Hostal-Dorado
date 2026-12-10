const db = require('../db');
const { newId } = require('../utils/ids');
const { ventana, ahora } = require('../utils/ventana');
const realtime = require('../realtime');
const sheets = require('../backup/googleSheets');

const nowISO = () => new Date().toISOString();
const { hoy: today } = require('../utils/fechas');
const { r2, normalizarPagos, metodoResumen, registrarPagos } = require('../utils/pagos');
const { emitir } = require('../utils/comprobantes');

const dmy = iso => String(iso).split('-').reverse().join('/'); // 2026-09-22 → 22/09/2026

/** GET /api/rooms — mapa de habitaciones con el huésped activo (si tiene). */
function list(req, res) {
  const rooms = db.prepare(`
    SELECT
      r.*,
      s.id            AS stay_id,
      s.checkin_date  AS stay_checkin,
      s.nights        AS stay_nights,
      s.created_at    AS stay_created_at,
      s.pagado        AS stay_pagado,
      s.metodo_pago   AS stay_metodo_pago,
      s.noches_pagadas AS stay_noches_pagadas,
      u.nombre        AS stay_atendido_por,
      g.nombres       AS guest_nombres,
      g.apellidos     AS guest_apellidos,
      g.tipo_documento AS guest_tipo_documento,
      g.numero_documento AS guest_numero_documento
    FROM rooms r
    LEFT JOIN stays s ON s.room_id = r.id AND s.estado = 'activa'
    LEFT JOIN guests g ON g.id = s.guest_id
    LEFT JOIN users u ON u.id = s.created_by
    ORDER BY CAST(r.numero AS INTEGER)
  `).all();

  // Reservas confirmadas con habitación asignada: ventana de 24 h que
  // cubre "ahora" = bloqueo activo; la siguiente con fin > ahora = futura.
  const ahoraISO = ahora();
  const reservas = db.prepare(
    `SELECT id, checkin, hora_ingreso, room_id, nombre FROM reservations
     WHERE estado = 'confirmada' AND room_id IS NOT NULL`
  ).all().map(r => ({ ...r, ...ventana(r.checkin, r.hora_ingreso) }));

  const porRoom = {};
  for (const r of reservas) (porRoom[r.room_id] || (porRoom[r.room_id] = [])).push(r);
  for (const k of Object.keys(porRoom)) porRoom[k].sort((a, b) => a.inicio.localeCompare(b.inicio));

  const listo = rooms.map(r => {
    // El bloqueo solo se reporta en habitaciones 'libre': si el staff
    // cambia el estado (limpieza/mantenimiento) de forma manual, el
    // bloqueo de la reserva deja de contar = liberación manual.
    const cands = r.estado === 'libre' ? porRoom[r.id] || [] : [];
    const reserva = cands.find(c => c.fin > ahoraISO);
    return {
      ...r,
      reserva_inicio: reserva ? reserva.inicio : null,
      reserva_fin: reserva ? reserva.fin : null,
      reserva_nombre: reserva ? reserva.nombre : null,
      reserva_codigo: reserva ? reserva.id.slice(0, 6).toUpperCase() : null,
    };
  });
  res.json({ rooms: listo });
}

/** POST /api/rooms — crear habitación (solo admin). */
function create(req, res) {
  const { numero, tipo, categoria, unidad, bloque_horas, precio } = req.body;
  const room = {
    id: newId(), numero: String(numero).trim(), tipo, categoria: categoria || tipo,
    unidad: unidad === 'hora' ? 'hora' : 'noche',
    bloque_horas: unidad === 'hora' ? (parseInt(bloque_horas, 10) || 3) : null,
    precio: Number(precio), estado: 'libre', created_at: nowISO(),
  };
  try {
    db.prepare(`
      INSERT INTO rooms (id, numero, tipo, categoria, unidad, bloque_horas, precio, estado, created_at)
      VALUES (@id, @numero, @tipo, @categoria, @unidad, @bloque_horas, @precio, @estado, @created_at)
    `).run(room);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: `Ya existe una habitación con el número ${room.numero}.` });
    throw e;
  }
  realtime.broadcast('rooms:changed', { reason: 'create' });
  res.status(201).json({ room });
}

/** PATCH /api/rooms/:id — editar tipo/categoría/precio o forzar un estado (libre/limpieza/mantenimiento). */
function update(req, res) {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!room) return res.status(404).json({ error: 'Habitación no encontrada.' });
  if (room.estado === 'ocupado' && req.body.estado && req.body.estado !== 'ocupado') {
    return res.status(409).json({ error: 'No puedes cambiar el estado de una habitación ocupada: usa check-out primero.' });
  }

  const tipo = req.body.tipo ?? room.tipo;
  const categoria = req.body.categoria ?? room.categoria;
  const precio = req.body.precio != null ? Number(req.body.precio) : room.precio;
  const estado = req.body.estado ?? room.estado;

  db.prepare('UPDATE rooms SET tipo = ?, categoria = ?, precio = ?, estado = ? WHERE id = ?').run(tipo, categoria, precio, estado, room.id);
  realtime.broadcast('rooms:changed', { reason: 'update' });
  res.json({ room: { ...room, tipo, categoria, precio, estado } });
}

/** DELETE /api/rooms/:id — eliminar habitación (solo admin, si no está ocupada). */
function remove(req, res) {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!room) return res.status(404).json({ error: 'Habitación no encontrada.' });
  if (room.estado === 'ocupado') return res.status(409).json({ error: 'No puedes eliminar una habitación ocupada.' });

  // Una habitación con historial (estancias o reservas) no se borra: se
  // perdería el registro de huéspedes que exige la normativa.
  const conHistorial = db.prepare('SELECT 1 FROM stays WHERE room_id = ? UNION SELECT 1 FROM reservations WHERE room_id = ? LIMIT 1').get(room.id, room.id);
  if (conHistorial) {
    return res.status(409).json({ error: `La habitación ${room.numero} tiene historial de huéspedes o reservas y no se puede eliminar. Márcala "en mantenimiento" si ya no está en uso.` });
  }

  db.prepare('DELETE FROM rooms WHERE id = ?').run(room.id);
  realtime.broadcast('rooms:changed', { reason: 'delete' });
  res.json({ ok: true });
}

/**
 * Registra el cobro de una habitación: ingreso en finanzas, pagos (uno o
 * mixto) y, si se pidió, boleta o factura. Se usa al hacer check-in (pago
 * adelantado), al hacer check-out de estancias antiguas sin pagar y para
 * cobrar noches adicionales. Debe llamarse dentro de una transacción.
 */
function cobrarHabitacion({ room, stay, guest, noches, monto, etiqueta, body, user, desde, hasta }) {
  const pagos = normalizarPagos(body, monto); // valida el pago mixto antes de tocar nada
  const esHora = room.unidad === 'hora';
  const unidad = esHora ? `bloque(s) de ${room.bloque_horas || 3} h` : 'noche(s)';
  const finance = {
    id: newId(), fecha: today(),
    concepto: `${etiqueta} habitación ${room.numero} — ${guest.nombres} ${guest.apellidos} (${noches} ${unidad})`.replace(/\s+\(/, ' ('),
    tipo: 'ingreso', monto, metodo: metodoResumen(pagos),
    referencia_estancia_id: stay.id, created_by: user.sub, created_at: nowISO(),
  };
  db.prepare(`
    INSERT INTO finance (id, fecha, concepto, tipo, monto, metodo, referencia_estancia_id, created_by, created_at)
    VALUES (@id, @fecha, @concepto, @tipo, @monto, @metodo, @referencia_estancia_id, @created_by, @created_at)
  `).run(finance);
  registrarPagos(db, finance.id, pagos, finance.created_at);

  let comprobante = null;
  const comp = body.comprobante;
  if (comp && comp.tipo && comp.tipo !== 'ninguno') {
    comprobante = emitir(db, {
      tipo: comp.tipo,
      cliente: comp,
      items: [{
        descripcion: `Hospedaje Hab. ${room.numero} (${room.categoria || room.tipo}) · ${dmy(desde)} al ${dmy(hasta)}`,
        unidad: esHora ? 'BLOQUE' : 'NOCHE',
        cantidad: noches, precio_unitario: stay.price_per_night, importe: monto,
      }],
      total: monto, pagos, recibido: body.recibido, financeId: finance.id, user,
    });
  }
  return { finance, pagos, comprobante };
}

/**
 * POST /api/rooms/:id/checkin
 * Registra al huésped (con sus datos exigidos por la normativa peruana
 * de hospedaje) y abre una "estancia" para la habitación.
 *
 * Si el documento ya existe en la base de datos (un huésped que ya se
 * hospedó antes), reutilizamos su ficha en vez de duplicarla.
 */
function checkin(req, res) {
  // Todo el check-in es UNA transacción: si algo falla, no queda un
  // huésped registrado sin estancia ni una habitación "ocupada" sin nadie.
  const resultado = db.transaction(() => checkinTx(req))();
  if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
  const { room, guest, stay, cobro } = resultado;

  realtime.broadcast('rooms:changed', { reason: 'checkin', room_id: room.id });
  if (cobro) {
    realtime.broadcast('finance:changed', { reason: 'checkin' });
    sheets.appendRow('Finanzas', [cobro.finance.fecha, cobro.finance.concepto, cobro.finance.tipo, cobro.finance.monto, cobro.pagos.map(p => `${p.metodo} ${p.monto.toFixed(2)}`).join(' + '), cobro.finance.created_at]);
  }
  // Respaldo automático: cada huésped que hace check-in queda también
  // como una fila en la hoja de cálculo de Google (si está configurada).
  // No se espera (no "await"): si Google está lento, el check-in no se demora.
  sheets.appendRow('Huéspedes', [
    guest.tipo_documento, guest.numero_documento, guest.nombres, guest.apellidos,
    guest.nacionalidad, guest.procedencia || '', guest.destino || '', guest.telefono || '',
    room.numero, stay.checkin_date, stay.nights, stay.price_per_night, guest.created_at,
  ]);
  res.status(201).json({
    stay, guest,
    total: cobro ? stay.total : null,
    pagos: cobro ? cobro.pagos : [],
    comprobante: cobro ? cobro.comprobante : null,
  });
}

function checkinTx(req) {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!room) return { status: 404, error: 'Habitación no encontrada.' };
  if (room.estado !== 'libre') return { status: 409, error: 'Esta habitación no está libre en este momento.' };

  const {
    tipo_documento, numero_documento, nombres, apellidos,
    nacionalidad, procedencia, destino, telefono, fecha_nacimiento,
    noches, motivo_viaje,
  } = req.body;

  let guest = db.prepare(
    'SELECT * FROM guests WHERE tipo_documento = ? AND numero_documento = ?'
  ).get(tipo_documento, numero_documento);

  if (!guest) {
    guest = {
      id: newId(), tipo_documento, numero_documento, nombres, apellidos,
      nacionalidad, procedencia: procedencia || null, destino: destino || null,
      telefono: telefono || null, fecha_nacimiento: fecha_nacimiento || null,
      created_at: nowISO(),
    };
    db.prepare(`
      INSERT INTO guests (id, tipo_documento, numero_documento, nombres, apellidos, nacionalidad, procedencia, destino, telefono, fecha_nacimiento, created_at)
      VALUES (@id, @tipo_documento, @numero_documento, @nombres, @apellidos, @nacionalidad, @procedencia, @destino, @telefono, @fecha_nacimiento, @created_at)
    `).run(guest);
  } else {
    // El huésped vuelve a hospedarse: refrescamos datos de contacto/procedencia
    // por si cambiaron, sin perder su historial anterior.
    db.prepare(`
      UPDATE guests SET nombres=?, apellidos=?, nacionalidad=?, procedencia=?, destino=?, telefono=?
      WHERE id = ?
    `).run(nombres, apellidos, nacionalidad, procedencia || null, destino || null, telefono || null, guest.id);
  }

  const stay = {
    id: newId(), room_id: room.id, guest_id: guest.id,
    checkin_date: today(), checkout_date: null,
    nights: Math.max(1, parseInt(noches, 10) || 1),
    price_per_night: room.precio, total: null,
    motivo_viaje: motivo_viaje || null,
    estado: 'activa', created_by: req.user.sub, created_at: nowISO(),
  };
  db.prepare(`
    INSERT INTO stays (id, room_id, guest_id, checkin_date, checkout_date, nights, price_per_night, total, motivo_viaje, estado, created_by, created_at)
    VALUES (@id, @room_id, @guest_id, @checkin_date, @checkout_date, @nights, @price_per_night, @total, @motivo_viaje, @estado, @created_by, @created_at)
  `).run(stay);

  db.prepare('UPDATE rooms SET estado = ? WHERE id = ?').run('ocupado', room.id);

  // Pago ADELANTADO: el hostal cobra antes de que el huésped ingrese. Si la
  // petición trae la forma de pago, se cobra aquí mismo (todo en la misma
  // transacción: si el pago falla, no queda check-in a medias).
  let cobro = null;
  const traePago = (Array.isArray(req.body.pagos) && req.body.pagos.length) || req.body.metodo_pago || req.body.metodo;
  if (traePago) {
    const total = r2(stay.nights * stay.price_per_night);
    cobro = cobrarHabitacion({
      room, stay, guest, noches: stay.nights, monto: total, etiqueta: 'Pago adelantado',
      body: req.body, user: req.user, desde: stay.checkin_date, hasta: stay.checkin_date,
    });
    db.prepare('UPDATE stays SET pagado = 1, noches_pagadas = ?, metodo_pago = ?, total = ? WHERE id = ?')
      .run(stay.nights, cobro.finance.metodo, total, stay.id);
    Object.assign(stay, { pagado: 1, noches_pagadas: stay.nights, metodo_pago: cobro.finance.metodo, total });
  }
  return { room, guest, stay, cobro };
}

/**
 * POST /api/rooms/:id/checkout
 * Cierra la estancia activa, calcula el total, lo registra como
 * ingreso en finanzas (con uno o varios métodos de pago) y deja la
 * habitación "en limpieza". Si se pide, emite boleta o factura.
 */
function checkout(req, res) {
  const resultado = db.transaction(() => {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
    if (!room) return { status: 404, error: 'Habitación no encontrada.' };
    if (room.estado !== 'ocupado') return { status: 409, error: 'Esta habitación no tiene una estancia activa.' };

    const stay = db.prepare(`SELECT * FROM stays WHERE room_id = ? AND estado = 'activa'`).get(room.id);
    if (!stay) return { status: 409, error: 'No se encontró la estancia activa de esta habitación.' };

    const prepagada = stay.pagado === 1;
    let nightsFinales = req.body.noches_finales ? Math.max(1, parseInt(req.body.noches_finales, 10) || 1) : stay.nights;
    // Lo ya pagado por adelantado no se devuelve ni se reduce: como mínimo se conservan las noches pagadas.
    if (prepagada) nightsFinales = Math.max(nightsFinales, stay.noches_pagadas);
    const total = r2(nightsFinales * stay.price_per_night);

    const guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(stay.guest_id) || { nombres: 'Huésped', apellidos: '' };

    // Qué falta por cobrar: todo (estancia antigua sin pago adelantado) o
    // solo las noches adicionales (estancia prepagada que se extendió).
    const nochesACobrar = prepagada ? nightsFinales - stay.noches_pagadas : nightsFinales;
    const montoACobrar = r2(nochesACobrar * stay.price_per_night);

    let cobro = null;
    if (nochesACobrar > 0) {
      cobro = cobrarHabitacion({
        room, stay, guest, noches: nochesACobrar, monto: montoACobrar,
        etiqueta: prepagada ? 'Pago adicional' : 'Pago',
        body: req.body, user: req.user, desde: stay.checkin_date, hasta: today(),
      });
    }

    db.prepare(`UPDATE stays SET checkout_date = ?, nights = ?, total = ?, estado = 'finalizada' WHERE id = ?`)
      .run(today(), nightsFinales, total, stay.id);
    db.prepare('UPDATE rooms SET estado = ? WHERE id = ?').run('limpieza', room.id);
    return { room, total, cobro, prepagada };
  })();

  if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
  const { room, total, cobro, prepagada } = resultado;

  realtime.broadcast('rooms:changed', { reason: 'checkout', room_id: room.id });
  if (cobro) {
    realtime.broadcast('finance:changed', { reason: 'checkout' });
    sheets.appendRow('Finanzas', [cobro.finance.fecha, cobro.finance.concepto, cobro.finance.tipo, cobro.finance.monto, cobro.pagos.map(p => `${p.metodo} ${p.monto.toFixed(2)}`).join(' + '), cobro.finance.created_at]);
  }
  res.json({
    total, prepagada,
    cobrado: cobro ? cobro.finance.monto : 0,
    finance: cobro ? cobro.finance : null,
    pagos: cobro ? cobro.pagos : [],
    comprobante: cobro ? cobro.comprobante : null,
  });
}

/**
 * POST /api/rooms/:id/mover — cambia al huésped de habitación.
 * La estancia (y lo que ya pagó) pasa a la habitación destino; la de
 * origen queda "en limpieza" (o libre si nunca llegó a usarse).
 */
function mover(req, res) {
  const r = db.transaction(() => {
    const origen = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
    if (!origen) return { status: 404, error: 'Habitación no encontrada.' };
    const stay = db.prepare(`SELECT * FROM stays WHERE room_id = ? AND estado = 'activa'`).get(origen.id);
    if (origen.estado !== 'ocupado' || !stay) return { status: 409, error: 'Esta habitación no tiene un huésped alojado.' };
    const destino = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.body.destino_id);
    if (!destino) return { status: 404, error: 'Elige la habitación a la que se cambia el huésped.' };
    if (destino.id === origen.id) return { status: 400, error: 'Elige una habitación distinta.' };
    if (destino.estado !== 'libre') return { status: 409, error: `La habitación ${destino.numero} no está libre.` };

    db.prepare('UPDATE stays SET room_id = ? WHERE id = ?').run(destino.id, stay.id);
    db.prepare('UPDATE rooms SET estado = ? WHERE id = ?').run('ocupado', destino.id);
    db.prepare('UPDATE rooms SET estado = ? WHERE id = ?').run(req.body.origen_libre ? 'libre' : 'limpieza', origen.id);
    return { origen, destino };
  })();
  if (r.error) return res.status(r.status).json({ error: r.error });
  realtime.broadcast('rooms:changed', { reason: 'mover' });
  res.json({ ok: true, origen: r.origen.numero, destino: r.destino.numero });
}

/**
 * POST /api/rooms/:id/cancelar — anula la estancia activa (check-in por
 * error, el huésped se arrepintió…). Si ya había pagado y se le devuelve
 * el dinero, se registra un EGRESO "Devolución" en caja con su forma de
 * pago y se anulan los comprobantes de esa estancia.
 */
function cancelar(req, res) {
  const r = db.transaction(() => {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
    if (!room) return { status: 404, error: 'Habitación no encontrada.' };
    const stay = db.prepare(`SELECT * FROM stays WHERE room_id = ? AND estado = 'activa'`).get(room.id);
    if (room.estado !== 'ocupado' || !stay) return { status: 409, error: 'Esta habitación no tiene un huésped alojado.' };
    const guest = db.prepare('SELECT nombres, apellidos FROM guests WHERE id = ?').get(stay.guest_id) || { nombres: 'Huésped', apellidos: '' };
    const motivo = String(req.body.motivo || '').trim().slice(0, 200);

    const cobrado = r2(db.prepare(`SELECT COALESCE(SUM(monto),0) AS s FROM finance WHERE referencia_estancia_id = ? AND tipo = 'ingreso'`).get(stay.id).s);
    let devuelto = 0;
    let devolucion = null;
    if (req.body.devolver && cobrado > 0) {
      devuelto = req.body.monto_devolver != null ? r2(req.body.monto_devolver) : cobrado;
      if (!(devuelto > 0) || devuelto > cobrado) return { status: 400, error: `El monto a devolver debe estar entre S/ 0.01 y S/ ${cobrado.toFixed(2)}.` };
      const pagos = normalizarPagos({ metodo: req.body.metodo_devolucion || 'Efectivo' }, devuelto);
      devolucion = {
        id: newId(), fecha: today(),
        concepto: `Devolución por cancelación habitación ${room.numero} — ${guest.nombres} ${guest.apellidos}`.trim().slice(0, 120),
        tipo: 'egreso', monto: devuelto, metodo: metodoResumen(pagos),
        referencia_estancia_id: stay.id, created_by: req.user.sub, created_at: nowISO(),
      };
      db.prepare(`
        INSERT INTO finance (id, fecha, concepto, tipo, monto, metodo, referencia_estancia_id, created_by, created_at)
        VALUES (@id, @fecha, @concepto, @tipo, @monto, @metodo, @referencia_estancia_id, @created_by, @created_at)
      `).run(devolucion);
      registrarPagos(db, devolucion.id, pagos, devolucion.created_at);
      if (devuelto >= cobrado) {
        db.prepare(`UPDATE comprobantes SET estado = 'anulado', motivo_anulacion = ?
                    WHERE estado = 'emitido' AND finance_id IN (SELECT id FROM finance WHERE referencia_estancia_id = ? AND tipo = 'ingreso')`)
          .run(`Estancia cancelada: ${motivo || 'sin motivo'}`.slice(0, 200), stay.id);
      }
    }

    db.prepare(`UPDATE stays SET estado = 'finalizada', checkout_date = ?, total = ?, cancelada = 1, motivo_cancelacion = ? WHERE id = ?`)
      .run(today(), r2(cobrado - devuelto), motivo || null, stay.id);
    db.prepare('UPDATE rooms SET estado = ? WHERE id = ?').run(req.body.dejar_libre ? 'libre' : 'limpieza', room.id);
    return { room, devuelto, devolucion };
  })();
  if (r.error) return res.status(r.status).json({ error: r.error });
  realtime.broadcast('rooms:changed', { reason: 'cancelar' });
  if (r.devolucion) {
    realtime.broadcast('finance:changed', { reason: 'devolucion' });
    sheets.appendRow('Finanzas', [r.devolucion.fecha, r.devolucion.concepto, 'egreso', r.devolucion.monto, r.devolucion.metodo, r.devolucion.created_at]);
  }
  res.json({ ok: true, devuelto: r.devuelto });
}

/**
 * POST /api/rooms/estado-masivo — pone varias habitaciones en el mismo
 * estado de una vez (p. ej. "201, 203 y 205 ya están libres"). Las
 * ocupadas se saltan: esas solo cambian con check-out.
 */
function estadoMasivo(req, res) {
  const ids = [...new Set(req.body.ids)];
  const estado = req.body.estado;
  const cambiadas = [];
  const saltadas = [];
  db.transaction(() => {
    const get = db.prepare('SELECT id, numero, estado FROM rooms WHERE id = ?');
    const upd = db.prepare('UPDATE rooms SET estado = ? WHERE id = ?');
    for (const id of ids) {
      const room = get.get(id);
      if (!room) continue;
      if (room.estado === 'ocupado') { saltadas.push(room.numero); continue; }
      upd.run(estado, room.id);
      cambiadas.push(room.numero);
    }
  })();
  if (cambiadas.length) realtime.broadcast('rooms:changed', { reason: 'masivo' });
  res.json({ ok: true, cambiadas, saltadas });
}

module.exports = { list, create, update, remove, checkin, checkout, mover, cancelar, estadoMasivo };
