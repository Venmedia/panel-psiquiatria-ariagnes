'use strict';
const router = require('express').Router();
const db     = require('../db');
const { enviarMensaje, extraerMsgIdRespuesta } = require('../services/whatsappService');
const { marcarConfirmacionCita } = require('./citas');

async function checkRecordatorios() {
  const nowUtc = new Date();
  const caracasIso = nowUtc.toLocaleString('en-US', { timeZone: 'America/Caracas' });
  const nowCaracas = new Date(caracasIso);
  const day = nowCaracas.getDay();

  if (day === 6) return [];
  const hour = nowCaracas.getHours();
  if (hour < 7 || hour > 17) return [];

  const nextDay = new Date(nowCaracas);
  nextDay.setDate(nextDay.getDate() + 1);
  const fecha = nextDay.getFullYear() + '-' +
    String(nextDay.getMonth() + 1).padStart(2, '0') + '-' +
    String(nextDay.getDate()).padStart(2, '0');

  const citas = db.prepare(`
    SELECT c.id, c.fecha, c.hora, p.nombre, p.apellido, p.telefono,
           t.nombre as tratamiento
    FROM citas c
    JOIN pacientes p ON c.paciente_id = p.id
    LEFT JOIN tratamientos t ON c.tratamiento_id = t.id
    WHERE c.fecha = ? AND c.estado IN ('pendiente', 'confirmada')
  `).all(fecha);

  const docRow = db.prepare(`SELECT nombre FROM doctores WHERE activo = 1 ORDER BY created_at ASC LIMIT 1`).get();
  const doctora = docRow?.nombre || 'Dra. Ariagnes Corona';
  const enviados = [];

  for (const cita of citas) {
    if (!cita.telefono) continue;
    const previoExitoso = db.prepare('SELECT id FROM recordatorios WHERE cita_id = ? AND estado = ?').get(cita.id, 'enviado');
    if (previoExitoso) continue;

    const nombre = `${cita.nombre} ${cita.apellido}`.trim();
    const mensaje = `Hola ${nombre} 👋, le recordamos su consulta psiquiátrica con la *${doctora}* el ${cita.fecha} a las ${cita.hora}${cita.tratamiento ? ` (${cita.tratamiento})` : ''}. Responda *1* o *confirmar* para confirmar su asistencia.`;

    try {
      const sent = await enviarMensaje(cita.telefono, mensaje);
      const msgId = extraerMsgIdRespuesta(sent);
      db.prepare('INSERT INTO recordatorios (cita_id, telefono, mensaje, estado, message_id) VALUES (?, ?, ?, ?, ?)')
        .run(cita.id, cita.telefono, mensaje, 'enviado', msgId || null);
      marcarConfirmacionCita(cita.id, 'enviada', 'recordatorio', { message_id: msgId });
      enviados.push({ cita: cita.id, nombre, telefono: cita.telefono });
    } catch (e) {
      db.prepare('INSERT INTO recordatorios (cita_id, telefono, mensaje, estado) VALUES (?, ?, ?, ?)')
        .run(cita.id, cita.telefono, mensaje, 'error: ' + e.message);
      try {
        db.prepare(`UPDATE citas SET confirmacion_estado=?, confirmacion_fuente=? WHERE id=?`)
          .run('error_envio', 'recordatorio', cita.id);
      } catch(e2) {}
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  return enviados;
}

router.get('/', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  res.json(db.prepare('SELECT * FROM recordatorios ORDER BY created_at DESC LIMIT ?').all(limit));
});

router.post('/check', async (req, res) => {
  try {
    const enviados = await checkRecordatorios();
    res.json({ ok: true, enviados: enviados.length, detalles: enviados });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

let schedulerTimer = null;
function startScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(async () => {
    try { await checkRecordatorios(); } catch (e) {}
  }, 5 * 60 * 1000);
}
startScheduler();

module.exports = router;
module.exports.checkRecordatorios = checkRecordatorios;
module.exports.iniciarScheduler = startScheduler;
