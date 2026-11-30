const db = require('../db');

/**
 * GET /api/guests?buscar=texto
 * Búsqueda por número de documento, nombres o apellidos — lo que un
 * recepcionista realmente usa: "¿este huésped ya se hospedó antes?"
 */
function list(req, res) {
  const buscar = (req.query.buscar || '').trim();
  let rows;
  if (buscar) {
    const like = `%${buscar}%`;
    rows = db.prepare(`
      SELECT * FROM guests
      WHERE numero_documento LIKE ? OR nombres LIKE ? OR apellidos LIKE ?
      ORDER BY created_at DESC LIMIT 50
    `).all(like, like, like);
  } else {
    rows = db.prepare('SELECT * FROM guests ORDER BY created_at DESC LIMIT 50').all();
  }
  res.json({ guests: rows });
}

/** GET /api/guests/:id/history — ficha completa: datos + historial de estancias. */
function history(req, res) {
  const guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(req.params.id);
  if (!guest) return res.status(404).json({ error: 'Huésped no encontrado.' });

  const stays = db.prepare(`
    SELECT s.*, r.numero AS room_numero
    FROM stays s JOIN rooms r ON r.id = s.room_id
    WHERE s.guest_id = ?
    ORDER BY s.checkin_date DESC
  `).all(guest.id);

  res.json({ guest, stays });
}

/**
 * GET /api/guests/dni/:numero — consulta el DNI en RENIEC (a través de
 * Decolecta) para autocompletar nombres y apellidos en el check-in.
 * El token se guarda SOLO en el servidor (variable DNI_API_TOKEN): el
 * navegador nunca lo ve. Si no está configurado, responde 503 y el
 * panel sigue funcionando como antes (datos escritos a mano).
 */
async function consultarDni(req, res) {
  const numero = String(req.params.numero || '');
  if (!/^\d{8}$/.test(numero)) return res.status(400).json({ error: 'El DNI debe tener exactamente 8 dígitos.' });
  const token = process.env.DNI_API_TOKEN;
  if (!token) return res.status(503).json({ error: 'La consulta de DNI no está activada (falta DNI_API_TOKEN en el servidor).' });

  try {
    const r = await fetch(`https://api.decolecta.com/v1/reniec/dni?numero=${numero}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) {
      return res.status(502).json({ error: 'El token de la consulta de DNI no es válido o se acabaron las consultas del plan.' });
    }
    if (!r.ok || !d.first_name) {
      return res.status(404).json({ error: 'RENIEC no devolvió datos para ese DNI. Revisa el número o escribe los datos a mano.' });
    }
    res.json({
      numero_documento: d.document_number || numero,
      nombres: String(d.first_name).trim(),
      apellidos: [d.first_last_name, d.second_last_name].filter(Boolean).join(' ').trim(),
      fuente: 'RENIEC',
    });
  } catch (e) {
    res.status(504).json({ error: 'No se pudo consultar RENIEC ahora (sin respuesta). Intenta de nuevo o escribe los datos a mano.' });
  }
}

module.exports = { list, history, consultarDni };
