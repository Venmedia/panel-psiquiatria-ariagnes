'use strict';
const router = require('express').Router();
const db     = require('../db');

// GET /api/doctores — Listar especialistas
router.get('/', (req, res) => {
  try {
    const soloActivos = req.query.activos === '1' || req.query.activos === 'true';
    const query = soloActivos
      ? `SELECT * FROM doctores WHERE activo = 1 ORDER BY created_at ASC`
      : `SELECT * FROM doctores ORDER BY activo DESC, created_at ASC`;
    const doctores = db.prepare(query).all();
    res.json(doctores);
  } catch (err) {
    console.error('[Doctores] Error al listar:', err.message);
    res.status(500).json({ error: 'Error al consultar especialistas' });
  }
});

// POST /api/doctores — Crear especialista
router.post('/', (req, res) => {
  try {
    const {
      id, nombre, nombre_corto, especialidad, color,
      telefono, correo, colegio_odontologico, rif, activo
    } = req.body;

    if (!nombre || !nombre.trim()) {
      return res.status(400).json({ error: 'El nombre del especialista es obligatorio' });
    }

    let docId = (id || '').trim().toLowerCase();
    if (!docId) {
      const limpio = nombre.toLowerCase().replace(/[^a-z0-9]/g, '');
      docId = (limpio.slice(0, 4) || 'doc') + '_' + Date.now().toString().slice(-4);
    }

    const existe = db.prepare(`SELECT id FROM doctores WHERE id = ?`).get(docId);
    if (existe) {
      return res.status(400).json({ error: `Ya existe un especialista con el ID '${docId}'` });
    }

    const shortName = (nombre_corto && nombre_corto.trim())
      ? nombre_corto.trim()
      : nombre.trim();

    const docColor = (color && color.startsWith('#')) ? color : '#7c6cff';
    const docActivo = (activo === undefined || activo === null || activo === 1 || activo === '1' || activo === true) ? 1 : 0;

    db.prepare(`
      INSERT INTO doctores (
        id, nombre, nombre_corto, especialidad, color, telefono, correo, colegio_odontologico, rif, activo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docId,
      nombre.trim(),
      shortName,
      (especialidad || 'Médico Psiquiatra').trim(),
      docColor,
      (telefono || '').trim(),
      (correo || '').trim(),
      (colegio_odontologico || '').trim(),
      (rif || '').trim(),
      docActivo
    );

    const creado = db.prepare(`SELECT * FROM doctores WHERE id = ?`).get(docId);
    res.status(201).json(creado);
  } catch (err) {
    console.error('[Doctores] Error al crear:', err.message);
    res.status(500).json({ error: 'Error al registrar especialista: ' + err.message });
  }
});

// PUT /api/doctores/:id — Actualizar datos del especialista
router.put('/:id', (req, res) => {
  try {
    const docId = req.params.id;
    const existe = db.prepare(`SELECT * FROM doctores WHERE id = ?`).get(docId);
    if (!existe) {
      return res.status(404).json({ error: 'Especialista no encontrado' });
    }

    const {
      nombre, nombre_corto, especialidad, color,
      telefono, correo, colegio_odontologico, rif, activo
    } = req.body;

    db.prepare(`
      UPDATE doctores SET
        nombre = ?,
        nombre_corto = ?,
        especialidad = ?,
        color = ?,
        telefono = ?,
        correo = ?,
        colegio_odontologico = ?,
        rif = ?,
        activo = ?
      WHERE id = ?
    `).run(
      (nombre !== undefined && nombre !== null) ? nombre.trim() : existe.nombre,
      (nombre_corto !== undefined && nombre_corto !== null) ? nombre_corto.trim() : existe.nombre_corto,
      (especialidad !== undefined && especialidad !== null) ? especialidad.trim() : existe.especialidad,
      (color && color.startsWith('#')) ? color : existe.color,
      (telefono !== undefined && telefono !== null) ? telefono.trim() : existe.telefono,
      (correo !== undefined && correo !== null) ? correo.trim() : existe.correo,
      (colegio_odontologico !== undefined && colegio_odontologico !== null) ? colegio_odontologico.trim() : existe.colegio_odontologico,
      (rif !== undefined && rif !== null) ? rif.trim() : existe.rif,
      (activo !== undefined && activo !== null) ? (activo ? 1 : 0) : existe.activo,
      docId
    );

    const actualizado = db.prepare(`SELECT * FROM doctores WHERE id = ?`).get(docId);
    res.json(actualizado);
  } catch (err) {
    console.error('[Doctores] Error al actualizar:', err.message);
    res.status(500).json({ error: 'Error al actualizar especialista: ' + err.message });
  }
});

// DELETE /api/doctores/:id — Desactivación lógica
router.delete('/:id', (req, res) => {
  try {
    const docId = req.params.id;
    const existe = db.prepare(`SELECT * FROM doctores WHERE id = ?`).get(docId);
    if (!existe) return res.status(404).json({ error: 'Especialista no encontrado' });
    db.prepare(`UPDATE doctores SET activo = 0 WHERE id = ?`).run(docId);
    res.json({ ok: true, id: docId, message: 'Especialista desactivado correctamente' });
  } catch (err) {
    res.status(500).json({ error: 'Error al desactivar especialista: ' + err.message });
  }
});

module.exports = router;
