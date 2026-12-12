'use strict';
const router = require('express').Router();
const db     = require('../db');
const { sincronizarContactosEvolution } = require('./whatsapp');

// GET /api/agenda — listar contactos con filtro de búsqueda y vinculación a pacientes
router.get('/', (req, res) => {
  try {
    const q = req.query.q ? req.query.q.trim() : '';
    let sql = `
      SELECT c.id, c.jid, c.telefono, c.push_name, c.name, c.profile_pic_url, c.updated_at,
             p.id as paciente_id, p.nombre as pac_nombre, p.apellido as pac_apellido, p.cedula as pac_cedula, p.tipo as pac_tipo
      FROM contactos_wa c
      LEFT JOIN pacientes p ON p.telefono LIKE '%' || SUBSTR(REPLACE(REPLACE(REPLACE(c.telefono, '+', ''), ' ', ''), '-', ''), -10)
    `;
    const params = [];

    if (q) {
      sql += ` WHERE c.push_name LIKE ? OR c.name LIKE ? OR c.telefono LIKE ? OR (p.nombre || ' ' || p.apellido) LIKE ? `;
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }

    sql += ` ORDER BY COALESCE(NULLIF(c.push_name, ''), NULLIF(c.name, ''), c.telefono) ASC`;

    const contactos = db.prepare(sql).all(...params);
    res.json({ ok: true, total: contactos.length, contactos });
  } catch (e) {
    console.error('Error obteniendo agenda:', e.message);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/agenda — agregar contacto manual a la agenda
router.post('/', (req, res) => {
  try {
    const { nombre, telefono } = req.body;
    if (!telefono) return res.status(400).json({ error: 'Teléfono es requerido' });

    const telDigits = String(telefono).replace(/\D/g, '');
    const jid = `${telDigits}@s.whatsapp.net`;
    const pushName = (nombre || '').trim() || null;

    const exists = db.prepare(`SELECT id FROM contactos_wa WHERE jid=? OR telefono=?`).get(jid, telDigits);
    if (exists) {
      db.prepare(`UPDATE contactos_wa SET push_name=?, updated_at=datetime('now') WHERE id=?`).run(pushName, exists.id);
      return res.json({ ok: true, id: exists.id, mensaje: 'Contacto actualizado en la agenda' });
    }

    const r = db.prepare(`
      INSERT INTO contactos_wa (jid, telefono, push_name, name, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
    `).run(jid, telDigits, pushName, pushName);

    res.json({ ok: true, id: r.lastInsertRowid, mensaje: 'Contacto agregado a la agenda' });
  } catch (e) {
    console.error('Error guardando contacto en agenda:', e.message);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// PATCH /api/agenda/:id — editar contacto de la agenda
router.patch('/:id', (req, res) => {
  try {
    const { push_name, name, telefono } = req.body;
    const sets = [], vals = [];
    if (push_name !== undefined) { sets.push('push_name=?'); vals.push(push_name); }
    if (name !== undefined) { sets.push('name=?'); vals.push(name); }
    if (telefono !== undefined) {
      const telDigits = String(telefono).replace(/\D/g, '');
      sets.push('telefono=?'); vals.push(telDigits);
      sets.push('jid=?'); vals.push(`${telDigits}@s.whatsapp.net`);
    }
    if (!sets.length) return res.status(400).json({ error: 'Nada que actualizar' });

    sets.push("updated_at=datetime('now')");
    vals.push(req.params.id);

    db.prepare(`UPDATE contactos_wa SET ${sets.join(', ')} WHERE id=?`).run(...vals);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// DELETE /api/agenda/:id — eliminar contacto de la agenda
router.delete('/:id', (req, res) => {
  try {
    db.prepare(`DELETE FROM contactos_wa WHERE id=?`).run(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/agenda/sync — forzar sincronización con Evolution API y Google Contacts
router.post('/sync', async (req, res) => {
  try {
    const { sincronizarGoogleContacts } = require('./google');
    const [resEvo, resGg] = await Promise.allSettled([
      sincronizarContactosEvolution(),
      sincronizarGoogleContacts()
    ]);
    const evoData = resEvo.status === 'fulfilled' ? resEvo.value : { ok: false, error: resEvo.reason?.message };
    const ggData  = resGg.status  === 'fulfilled' ? resGg.value  : { ok: false, error: resGg.reason?.message };

    res.json({
      ok: true,
      evolution: evoData,
      google: ggData,
      totalContactosWA: evoData.totalContactosWA || 0,
      totalContactosGoogle: ggData.total || 0,
      importadosNuevos: (evoData.importadosNuevos || 0) + (ggData.importados || 0)
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/agenda/convert — convertir contacto de agenda a paciente formal
router.post('/convert', async (req, res) => {
  try {
    let { contacto_id, nombre, apellido, cedula, fecha_nacimiento, edad, doc_id } = req.body;
    const c = db.prepare(`SELECT * FROM contactos_wa WHERE id=?`).get(contacto_id);
    if (!c) return res.status(404).json({ error: 'Contacto no encontrado' });

    const tel = c.telefono;
    const pacExistente = db.prepare(`SELECT id FROM pacientes WHERE telefono LIKE ? OR cedula=?`).get('%' + tel.slice(-10), cedula || '---');
    if (pacExistente) {
      return res.status(400).json({ error: 'Ya existe un paciente con este teléfono o cédula en la clínica.' });
    }

    if (fecha_nacimiento && !edad) {
      try {
        const b = new Date(fecha_nacimiento + 'T12:00:00');
        if (!isNaN(b.getTime())) {
          const t = new Date();
          edad = t.getFullYear() - b.getFullYear();
          const m = t.getMonth() - b.getMonth();
          if (m < 0 || (m === 0 && t.getDate() < b.getDate())) edad--;
        }
      } catch(e) {}
    }

    let driveUrl = null, driveId = null;
    if (cedula) {
      try {
        const { crearCarpetaPaciente } = require('./google');
        const folder = await crearCarpetaPaciente(cedula, `${nombre} ${apellido || ''}`.trim());
        if (folder) { driveId = folder.id; driveUrl = folder.webViewLink; }
      } catch (e) { console.error('Drive error:', e.message); }
    }

    const r = db.prepare(`
      INSERT INTO pacientes (nombre, apellido, cedula, telefono, edad, fecha_nacimiento, doc_id, tipo, alergias, antecedentes, drive_folder_id, drive_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'Nuevo', 'Ninguna conocida', 'Convertido desde agenda de WhatsApp', ?, ?)
    `).run(nombre || 'Paciente', apellido || '(WhatsApp)', cedula || ('SIN-CI-' + Date.now()), tel, edad || null, fecha_nacimiento || null, doc_id || 'md', driveId, driveUrl);

    const pid = r.lastInsertRowid;
    db.prepare(`INSERT INTO odontogramas (paciente_id, datos) VALUES (?, '{}')`).run(pid);

    res.json({ ok: true, paciente_id: pid, mensaje: 'Paciente registrado exitosamente desde la agenda.' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = router;
