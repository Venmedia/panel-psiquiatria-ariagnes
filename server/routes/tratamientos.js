'use strict';
const router = require('express').Router();
const db     = require('../db');
const { registrarAuditoria } = require('../services/audit_service');

router.get('/', (req, res) => {
  res.json(db.prepare(`SELECT * FROM tratamientos ORDER BY categoria, nombre`).all());
});

router.post('/', (req, res) => {
  const { id, nombre, categoria, minutos, buffer, sesiones, precio, marca_odo } = req.body;
  if (!nombre || typeof nombre !== 'string' || !nombre.trim()) {
    return res.status(400).json({ error: 'Nombre requerido' });
  }
  const minNum = Number(minutos || 45);
  const bufNum = Number(buffer || 10);
  const sesNum = Number(sesiones || 1);
  const preNum = Number(precio || 0);

  if (minNum <= 0 || bufNum < 0 || sesNum < 1 || preNum < 0) {
    return res.status(400).json({ error: 'Valores numéricos inválidos' });
  }

  const newId = id || `p${Date.now()}`;
  const antes = db.prepare('SELECT * FROM tratamientos WHERE id=?').get(newId);
  db.prepare(`INSERT OR REPLACE INTO tratamientos VALUES (?,?,?,?,?,?,?,?)`)
    .run(newId, nombre.trim(), categoria || 'Evaluación', minNum, bufNum, sesNum, preNum, marca_odo || '');
  const despues = db.prepare('SELECT * FROM tratamientos WHERE id=?').get(newId);

  registrarAuditoria(req, {
    entidad: 'tratamientos',
    entidad_id: newId,
    accion: antes ? 'actualizar' : 'crear',
    antes,
    despues,
    detalle: `Servicio psiquiátrico ${nombre.trim()} guardado`
  });
  res.json({ id: newId, ok: true });
});

router.patch('/:id', (req, res) => {
  const { nombre, categoria, minutos, buffer, sesiones, precio, marca_odo } = req.body;
  const target = db.prepare('SELECT * FROM tratamientos WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'Servicio no encontrado' });

  const minNum = minutos !== undefined ? Number(minutos) : target.minutos;
  const bufNum = buffer !== undefined ? Number(buffer) : target.buffer;
  const sesNum = sesiones !== undefined ? Number(sesiones) : target.sesiones;
  const preNum = precio !== undefined ? Number(precio) : target.precio;

  if (minNum <= 0 || bufNum < 0 || sesNum < 1 || preNum < 0) {
    return res.status(400).json({ error: 'Valores numéricos inválidos' });
  }

  db.prepare(`UPDATE tratamientos SET nombre=?, categoria=?, minutos=?, buffer=?, sesiones=?, precio=?, marca_odo=? WHERE id=?`)
    .run(nombre || target.nombre, categoria || target.categoria, minNum, bufNum, sesNum, preNum, marca_odo !== undefined ? marca_odo : target.marca_odo, req.params.id);
  const despues = db.prepare('SELECT * FROM tratamientos WHERE id=?').get(req.params.id);

  registrarAuditoria(req, {
    entidad: 'tratamientos',
    entidad_id: req.params.id,
    accion: 'actualizar',
    antes: target,
    despues,
    detalle: `Servicio ${despues?.nombre || req.params.id} actualizado`
  });
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const antes = db.prepare('SELECT * FROM tratamientos WHERE id=?').get(req.params.id);
  if (!antes) return res.status(404).json({ error: 'Servicio no encontrado' });
  db.prepare('DELETE FROM tratamientos WHERE id=?').run(req.params.id);
  registrarAuditoria(req, {
    entidad: 'tratamientos',
    entidad_id: req.params.id,
    accion: 'eliminar',
    antes,
    detalle: `Servicio ${antes.nombre} eliminado`
  });
  res.json({ ok: true });
});

module.exports = router;
