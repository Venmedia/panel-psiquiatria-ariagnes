'use strict';
const router = require('express').Router();
const db     = require('../db');
const {
  crearEventoCalendario,
  modificarEventoCalendario,
  eliminarEventoCalendario,
  crearCarpetaPaciente,
  guardarConstanciaCitaDrive,
  crearOActualizarContactoGoogle
} = require('./google');
const { registrarAuditoria } = require('../services/audit_service');
const { notificarEventoCitaSecretaria } = require('../services/whatsappService');

function notificarCambioCita(evento, citaRow, { origen = 'Panel', detalleExtra = '' } = {}) {
  if (!citaRow) return;
  try {
    const pac = citaRow.paciente_id
      ? db.prepare(`SELECT id, nombre, apellido, cedula, telefono FROM pacientes WHERE id=?`).get(citaRow.paciente_id)
      : {};
    const trat = citaRow.tratamiento_id
      ? db.prepare(`SELECT nombre FROM tratamientos WHERE id=?`).get(citaRow.tratamiento_id)
      : null;
    const doc = citaRow.doc_id
      ? db.prepare(`SELECT nombre FROM doctores WHERE id=?`).get(citaRow.doc_id)
      : null;
    notificarEventoCitaSecretaria({
      evento,
      citaId: citaRow.id,
      paciente: pac || {},
      fecha: citaRow.fecha,
      hora: citaRow.hora,
      tratNombre: trat?.nombre || 'Consulta Psiquiátrica',
      doctorNombre: doc?.nombre || obtenerDoctorPorDefecto().nombre,
      origen,
      nota: citaRow.nota || '',
      detalleExtra
    }).catch(() => {});
  } catch (e) {}
}

function obtenerDoctorPorDefecto() {
  const doc = db.prepare(`SELECT id, nombre FROM doctores WHERE activo = 1 ORDER BY created_at ASC LIMIT 1`).get();
  return doc || { id: 'ac', nombre: 'Dra. Ariagnes Corona' };
}

function esDoctorValido(docId) {
  if (!docId) return false;
  const row = db.prepare(`SELECT id FROM doctores WHERE id = ? AND activo = 1`).get(docId);
  return !!row;
}

function marcarConfirmacionCita(citaId, estado, fuente, extra = {}) {
  const campos = ['confirmacion_estado=?', 'confirmacion_fuente=?'];
  const vals = [estado, fuente || null];
  const now = new Date().toISOString();
  if (estado === 'enviada') { campos.push('confirmacion_enviada_at=?'); vals.push(now); }
  if (estado === 'entregada') { campos.push('confirmacion_entregada_at=?'); vals.push(now); }
  if (estado === 'leida') { campos.push('confirmacion_leida_at=?'); vals.push(now); }
  if (estado === 'confirmada') {
    campos.push('confirmacion_confirmada_at=?');
    vals.push(now);
    campos.push("estado='confirmada'");
  }
  if (extra.message_id) { campos.push('confirmacion_msg_id=?'); vals.push(extra.message_id); }
  vals.push(citaId);
  db.prepare(`UPDATE citas SET ${campos.join(', ')} WHERE id=?`).run(...vals);
  return db.prepare(`SELECT * FROM citas WHERE id=?`).get(citaId);
}

// GET /api/citas?fecha=&doc=&estado=
router.get('/', (req, res) => {
  const { fecha, doc, estado } = req.query;
  let sql = `SELECT c.*, p.nombre, p.apellido, p.cedula, p.telefono, p.alergias, p.tipo,
    COALESCE(t.nombre, c.nota, 'Consulta Psiquiátrica') as trat_nombre,
    COALESCE(t.minutos, 45) as trat_min,
    COALESCE(t.precio, 0) as trat_precio
    FROM citas c
    LEFT JOIN pacientes p ON c.paciente_id=p.id
    LEFT JOIN tratamientos t ON c.tratamiento_id=t.id
    WHERE 1=1`;
  const params = [];
  if (fecha) { sql += ` AND c.fecha=?`; params.push(fecha); }
  if (doc && doc !== 'all') { sql += ` AND c.doc_id=?`; params.push(doc); }
  if (estado) { sql += ` AND c.estado=?`; params.push(estado); }
  sql += ` ORDER BY c.fecha, c.hora`;
  res.json(db.prepare(sql).all(...params));
});

// GET /api/citas/:id
router.get('/:id', (req, res) => {
  const c = db.prepare(`SELECT c.*, p.nombre, p.apellido, p.cedula, p.telefono, p.alergias
    FROM citas c JOIN pacientes p ON c.paciente_id=p.id WHERE c.id=?`).get(req.params.id);
  if (!c) return res.status(404).json({ error: 'No encontrada' });
  res.json(c);
});

// POST /api/citas
router.post('/', async (req, res) => {
  const defDoc = obtenerDoctorPorDefecto();
  const paciente_id = req.body.paciente_id;
  const fecha = req.body.fecha;
  const hora = req.body.hora;
  const tratamiento_id = req.body.tratamiento_id || 'p01';
  const doc_id = req.body.doc_id || defDoc.id;
  const nota = req.body.nota;

  if (!paciente_id || !fecha || !hora)
    return res.status(400).json({ error: 'Faltan campos obligatorios (paciente_id, fecha, hora)' });

  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return res.status(400).json({ error: 'Formato de fecha inválido. Se espera YYYY-MM-DD' });
  }

  const diaSemana = new Date(`${fecha}T12:00:00-04:00`).getDay();
  if (diaSemana === 0 || diaSemana === 6) {
    return res.status(400).json({ error: 'El consultorio no labora fines de semana (solo de lunes a viernes)' });
  }

  const horaStr = hora.slice(0, 5);
  const horaNum = parseInt(horaStr.split(':')[0], 10);
  if (isNaN(horaNum) || horaNum < 8 || horaNum > 15) {
    return res.status(400).json({ error: 'El horario de atención es de 08:00 a 16:00 en bloques de 1 hora' });
  }

  if (!esDoctorValido(doc_id)) {
    return res.status(400).json({ error: `Especialista inválido (${doc_id})` });
  }

  const citaConflicto = db.prepare(`
    SELECT id FROM citas
    WHERE fecha = ? AND hora = ? AND doc_id = ? AND estado NOT IN ('cancelada')
  `).get(fecha, horaStr, doc_id);
  if (citaConflicto) {
    return res.status(409).json({ error: `Ya existe una consulta agendada en ese horario (Cita #${citaConflicto.id})` });
  }

  const r = db.prepare(`INSERT INTO citas (paciente_id,fecha,hora,tratamiento_id,doc_id,nota)
    VALUES (?,?,?,?,?,?)`).run(paciente_id, fecha, horaStr, tratamiento_id, doc_id, nota || null);

  const cita_id = Number(r.lastInsertRowid);

  try {
    const paciente = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(paciente_id);
    const trat = db.prepare(`SELECT nombre, minutos FROM tratamientos WHERE id=?`).get(tratamiento_id);
    const tratNombre = trat?.nombre || 'Consulta Psiquiátrica';
    const docNombreDrive = db.prepare(`SELECT nombre FROM doctores WHERE id=?`).get(doc_id)?.nombre || defDoc.nombre;

    if (paciente) {
      if (!paciente.drive_folder_id) {
        const ciIdent = (paciente.cedula && !paciente.cedula.startsWith('SIN-CI-')) ? paciente.cedula : `TEL_${(paciente.telefono || '').replace(/\D/g, '')}`;
        const f = await crearCarpetaPaciente(ciIdent, `${paciente.nombre} ${paciente.apellido || ''}`.trim());
        if (f && f.id) {
          paciente.drive_folder_id = f.id;
          db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?')
            .run(f.id, f.webViewLink || ('https://drive.google.com/drive/folders/' + f.id), paciente.id);
        }
      }
      if (paciente.drive_folder_id) {
        await guardarConstanciaCitaDrive(paciente, { fecha, hora: horaStr, duracion: 60, doc_id, estado: 'pendiente' }, tratNombre, docNombreDrive);
      }

      const resCont = await crearOActualizarContactoGoogle({
        nombre: paciente.nombre,
        apellido: paciente.apellido,
        telefono: paciente.telefono,
        correo: paciente.correo,
        cedula: (paciente.cedula && !paciente.cedula.startsWith('SIN-CI-')) ? paciente.cedula : null,
        resourceName: paciente.google_contact_id
      });
      if (resCont && resCont.ok && resCont.resourceName && paciente.google_contact_id !== resCont.resourceName) {
        db.prepare('UPDATE pacientes SET google_contact_id=? WHERE id=?').run(resCont.resourceName, paciente.id);
      }
    }

    const googleEvent = await crearEventoCalendario({
      paciente: paciente ? `${paciente.nombre} ${paciente.apellido || ''}`.trim() : 'Paciente',
      telefono: paciente?.telefono || '',
      tratamiento: tratNombre,
      fecha,
      hora: horaStr,
      duracion: 60,
      doc_id
    });

    if (googleEvent && googleEvent.id) {
      db.prepare(`UPDATE citas SET google_event_id=? WHERE id=?`).run(googleEvent.id, cita_id);
    }
  } catch (err) {
    console.error('Error al sincronizar cita con Google:', err.message);
  }

  const citaCreada = db.prepare(`SELECT * FROM citas WHERE id=?`).get(cita_id);
  registrarAuditoria(req, {
    entidad: 'citas',
    entidad_id: cita_id,
    accion: 'crear',
    paciente_id,
    despues: citaCreada,
    detalle: 'Consulta psiquiátrica agendada'
  });
  notificarCambioCita('creada', citaCreada, { origen: 'Panel' });
  res.json({ id: cita_id, ok: true });
});

// PATCH /api/citas/:id/estado
router.patch('/:id/estado', async (req, res) => {
  const { estado } = req.body;
  if (!['pendiente','confirmada','atendida','cancelada'].includes(estado))
    return res.status(400).json({ error: 'Estado inválido' });
  const antes = db.prepare(`SELECT * FROM citas WHERE id=?`).get(req.params.id);
  if (!antes) return res.status(404).json({ error: 'Cita no encontrada' });
  db.prepare(`UPDATE citas SET estado=? WHERE id=?`).run(estado, req.params.id);

  if (estado === 'cancelada' && antes?.google_event_id) {
    try {
      await eliminarEventoCalendario(antes.google_event_id);
    } catch(e) { console.error('Error eliminando de Google Calendar:', e.message); }
  }

  const despues = estado === 'confirmada'
    ? marcarConfirmacionCita(req.params.id, 'confirmada', 'panel')
    : db.prepare(`SELECT * FROM citas WHERE id=?`).get(req.params.id);
  registrarAuditoria(req, {
    entidad: 'citas',
    entidad_id: req.params.id,
    accion: 'cambiar_estado',
    paciente_id: despues?.paciente_id || antes?.paciente_id || null,
    antes,
    despues,
    detalle: `Estado de cita cambiado a ${estado}`
  });
  if (estado === 'confirmada' || estado === 'cancelada') {
    notificarCambioCita(estado, despues || antes, { origen: 'Panel' });
  }
  res.json({ ok: true });
});

// PATCH /api/citas/:id — reprogramar
router.patch('/:id', async (req, res) => {
  const { fecha, hora, doc_id, estado } = req.body;
  const antes = db.prepare(`SELECT * FROM citas WHERE id=?`).get(req.params.id);
  if (!antes) return res.status(404).json({ error: 'Cita no encontrada' });

  const targetFecha = fecha || antes.fecha;
  const targetHora = hora ? hora.slice(0, 5) : antes.hora;
  const targetDoc = doc_id || antes.doc_id;

  if (fecha) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      return res.status(400).json({ error: 'Formato de fecha inválido. Se espera YYYY-MM-DD' });
    }
    const diaSemana = new Date(`${fecha}T12:00:00-04:00`).getDay();
    if (diaSemana === 0 || diaSemana === 6) {
      return res.status(400).json({ error: 'El consultorio no labora fines de semana (solo de lunes a viernes)' });
    }
  }

  if (hora) {
    const horaNum = parseInt(targetHora.split(':')[0], 10);
    if (isNaN(horaNum) || horaNum < 8 || horaNum > 15) {
      return res.status(400).json({ error: 'El horario de atención es de 08:00 a 16:00 en bloques de 1 hora' });
    }
  }

  if (doc_id && !esDoctorValido(doc_id)) {
    return res.status(400).json({ error: 'Especialista inválido' });
  }

  if (estado && !['pendiente', 'confirmada', 'atendida', 'cancelada'].includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido' });
  }

  if (fecha || hora || doc_id) {
    const citaConflicto = db.prepare(`
      SELECT id FROM citas
      WHERE fecha = ? AND hora = ? AND doc_id = ? AND id != ? AND estado NOT IN ('cancelada')
    `).get(targetFecha, targetHora, targetDoc, req.params.id);
    if (citaConflicto) {
      return res.status(409).json({ error: `Ya existe una consulta agendada en ese horario (Cita #${citaConflicto.id})` });
    }
  }

  const sets = [], vals = [];
  if (fecha)  { sets.push('fecha=?');  vals.push(fecha); }
  if (hora)   { sets.push('hora=?');   vals.push(targetHora); }
  if (doc_id) { sets.push('doc_id=?'); vals.push(doc_id); }
  if (estado) { sets.push('estado=?'); vals.push(estado); }
  if (!sets.length) return res.status(400).json({ error: 'Nada que actualizar' });
  vals.push(req.params.id);
  db.prepare(`UPDATE citas SET ${sets.join(',')} WHERE id=?`).run(...vals);
  let despues = db.prepare(`SELECT * FROM citas WHERE id=?`).get(req.params.id);
  if (estado === 'confirmada') despues = marcarConfirmacionCita(req.params.id, 'confirmada', 'panel');

  if (fecha || hora) {
    try {
      const cita = db.prepare(`SELECT c.fecha, c.hora, c.google_event_id, t.minutos
        FROM citas c LEFT JOIN tratamientos t ON c.tratamiento_id=t.id WHERE c.id=?`).get(req.params.id);
      if (cita && cita.google_event_id) {
        await modificarEventoCalendario(cita.google_event_id, {
          fecha: cita.fecha,
          hora: cita.hora,
          duracion: cita.minutos || 45
        });
      }
    } catch (err) {
      console.error('Error modificando en Google Calendar:', err.message);
    }
  }

  registrarAuditoria(req, {
    entidad: 'citas',
    entidad_id: req.params.id,
    accion: 'actualizar',
    paciente_id: despues?.paciente_id || antes.paciente_id,
    antes,
    despues,
    detalle: fecha || hora ? 'Cita reprogramada/actualizada' : 'Cita actualizada'
  });
  if (fecha || hora || estado === 'cancelada' || estado === 'confirmada') {
    const evt = (fecha || hora) ? 'reprogramada' : estado;
    const det = (fecha || hora) ? `Antes: ${antes.fecha} ${antes.hora}` : '';
    notificarCambioCita(evt, despues, { origen: 'Panel', detalleExtra: det });
  }
  res.json({ ok: true });
});

// DELETE /api/citas/:id
router.delete('/:id', async (req, res) => {
  const antes = db.prepare(`SELECT * FROM citas WHERE id=?`).get(req.params.id);
  if (!antes) return res.status(404).json({ error: 'Cita no encontrada' });

  const visitasAsoc = db.prepare(`SELECT COUNT(*) as count FROM visitas WHERE cita_id=?`).get(req.params.id);
  if (visitasAsoc && visitasAsoc.count > 0) {
    return res.status(400).json({
      error: 'No se puede eliminar una cita que ya tiene bitácora de visita registrada. Debe cancelarse.'
    });
  }

  const borrarGoogle = req.query.google !== '0' && req.query.google !== 'false';
  try {
    const cita = db.prepare(`SELECT google_event_id FROM citas WHERE id=?`).get(req.params.id);
    if (borrarGoogle && cita && cita.google_event_id) {
      await eliminarEventoCalendario(cita.google_event_id);
    }
  } catch(e) {
    console.error('Error al borrar en Google Calendar:', e.message);
  }

  db.prepare(`DELETE FROM recordatorios WHERE cita_id=?`).run(req.params.id);
  db.prepare(`DELETE FROM citas WHERE id=?`).run(req.params.id);
  registrarAuditoria(req, {
    entidad: 'citas',
    entidad_id: req.params.id,
    accion: 'eliminar',
    paciente_id: antes.paciente_id,
    antes,
    detalle: borrarGoogle ? 'Cita eliminada de BD y Google' : 'Cita eliminada solo de BD'
  });

  try {
    const { notificarClientes } = require('./whatsapp');
    if (typeof notificarClientes === 'function') {
      notificarClientes({ tipo: 'cita_actualizada', id: req.params.id });
    }
  } catch(e) {}

  notificarCambioCita('eliminada', antes, { origen: 'Panel' });

  res.json({ ok: true, googleBorrado: borrarGoogle });
});

module.exports = router;
module.exports.marcarConfirmacionCita = marcarConfirmacionCita;
