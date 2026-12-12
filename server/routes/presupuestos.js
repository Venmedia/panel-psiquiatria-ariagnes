'use strict';
const router = require('express').Router();
const db     = require('../db');
const { registrarAuditoria } = require('../services/audit_service');

// GET /api/presupuestos?paciente_id=X
router.get('/', (req, res) => {
  const pid = req.query.paciente_id;
  if (pid) {
    res.json(db.prepare('SELECT * FROM presupuestos WHERE paciente_id = ? ORDER BY created_at DESC').all(pid));
  } else {
    res.json(db.prepare('SELECT * FROM presupuestos ORDER BY created_at DESC').all());
  }
});

// POST /api/presupuestos
router.post('/', (req, res) => {
  const { paciente_id, items, total } = req.body;
  if (!items) return res.status(400).json({ error: 'items requerido' });
  const r = db.prepare('INSERT INTO presupuestos (paciente_id, items, total) VALUES (?, ?, ?)')
    .run(paciente_id || null, JSON.stringify(items), total || 0);
  const presupuestoId = r.lastInsertRowid;

  const despues = db.prepare('SELECT * FROM presupuestos WHERE id=?').get(presupuestoId);
  registrarAuditoria(req, {
    entidad: 'presupuestos',
    entidad_id: presupuestoId,
    accion: 'crear',
    paciente_id: paciente_id || null,
    despues,
    detalle: `Presupuesto creado por un total de $${total || 0}`
  });

  res.json({ ok: true, id: presupuestoId });
});

module.exports = router;
