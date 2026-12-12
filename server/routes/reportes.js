'use strict';
/**
 * routes/reportes.js — API de informes PDF, récipes y respaldos.
 *
 *   GET  /api/reportes/visita/:id/informe.pdf   → descarga/ver el informe (regenera fresco)
 *   POST /api/reportes/visita/:id/informe       → genera + guarda local + sube a Drive
 *   POST /api/reportes/visita/:id/recipe        → body { medicamentos: [...] } → PDF (sin antibióticos)
 *   GET  /api/reportes/visita/:id/recipe.pdf    → sirve el último récipe generado
 *   POST /api/reportes/paciente/:id/respaldo    → respaldo completo (historia maestra local + Drive)
 */
const router = require('express').Router();
const R = require('../reportes');
const { registrarAuditoria } = require('../services/audit_service');

router.get('/auditoria', (req, res) => {
  try {
    const db = require('../db');
    const { paciente_id, entidad, actor } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit || '100', 10) || 100, 1), 500);
    let sql = `
      SELECT a.*,
        p.nombre AS paciente_nombre,
        p.apellido AS paciente_apellido,
        p.cedula AS paciente_cedula
      FROM auditoria_clinica a
      LEFT JOIN pacientes p ON p.id = a.paciente_id
      WHERE 1=1
    `;
    const params = [];
    if (paciente_id) { sql += ' AND a.paciente_id = ?'; params.push(paciente_id); }
    if (entidad) { sql += ' AND a.entidad = ?'; params.push(entidad); }
    if (actor) { sql += ' AND a.actor LIKE ?'; params.push('%' + actor + '%'); }
    sql += ' ORDER BY a.created_at DESC, a.id DESC LIMIT ?';
    params.push(limit);
    res.json({ ok: true, auditoria: db.prepare(sql).all(...params) });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.get('/visita/:id/informe.pdf', (req, res) => {
  try {
    const buf = R.generarInformePDFBuffer(req.params.id);
    if (!buf) return res.status(404).json({ error: 'Visita no encontrada' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="informe-visita-' + req.params.id + '.pdf"');
    res.send(buf);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/visita/:id/informe', async (req, res) => {
  try {
    const local = R.respaldoLocalVisita(req.params.id);
    if (!local) return res.status(404).json({ error: 'Visita no encontrada' });
    let drive = null;
    try { drive = await R.subirInformeADrive(req.params.id); }
    catch (e) { drive = { ok: false, error: e.message }; }
    try {
      const db = require('../db');
      const v = db.prepare('SELECT paciente_id FROM visitas WHERE id=?').get(req.params.id);
      registrarAuditoria(req, {
        entidad: 'reportes',
        entidad_id: req.params.id,
        accion: 'generar_informe_visita',
        paciente_id: v?.paciente_id || null,
        despues: { local: local.dir, drive },
        detalle: 'Informe de visita generado'
      });
    } catch(e) {}
    res.json({ ok: true, url: '/api/reportes/visita/' + req.params.id + '/informe.pdf', local: local.dir, drive });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/visita/:id/recipe', async (req, res) => {
  const meds = Array.isArray(req.body && req.body.medicamentos) ? req.body.medicamentos : [];
  if (!meds.length) return res.status(400).json({ error: 'medicamentos requeridos' });
  const vetados = meds.filter(m => R.esAntibiotico(m.nombre || ''));
  if (vetados.length) {
    return res.status(422).json({
      error: 'Los antibióticos requieren récipe FÍSICO firmado. Retira del listado: ' + vetados.map(m => m.nombre).join(', '),
      antibioticos: vetados.map(m => m.nombre)
    });
  }
  try {
    const r = await R.generarYGuardarRecipe(req.params.id, meds);
    if (!r) return res.status(404).json({ error: 'Visita no encontrada' });
    res.json({ ok: true, url: r.url, local: r.localPath, drive: r.drive });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/visita/:id/recipe.pdf', (req, res) => {
  const f = R.rutaRecipeLocal(req.params.id);
  if (!f) return res.status(404).json({ error: 'No hay récipe generado para esta visita. Genéralo primero con POST /recipe.' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="recipe-' + req.params.id + '.pdf"');
  res.sendFile(f);
});

router.post('/paciente/:id/respaldo', async (req, res) => {
  try {
    const master = R.generarHistoriaMaestra(req.params.id);
    if (master === null) return res.status(404).json({ error: 'Paciente no encontrado' });
    const fs = require('fs');
    const path = require('path');
    const db = require('../db');
    const p = db.prepare('SELECT * FROM pacientes WHERE id=?').get(req.params.id);
    const dir = path.join(__dirname, '..', '..', 'data', 'respaldo', (p.cedula + ' - ' + p.nombre + ' ' + p.apellido).replace(/[\\/:*?"<>|]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'historia-clinica.md'), master);
    let drive = null;
    try {
      const g = require('./google');
      let folderId = p.drive_folder_id;
      if (!folderId) {
        const folder = await g.crearCarpetaPaciente(p.cedula, p.nombre + ' ' + p.apellido);
        if (folder) { folderId = folder.id; db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink, p.id); }
      }
      if (folderId) {
        const estructura = await g.asegurarEstructuraExpedienteDrive(folderId);
        const r = await g.subirArchivoDrive(estructura?.Historias_Generales?.id || folderId, 'historia-clinica.md', 'text/markdown', master);
        drive = { ok: true, archivo: r.webViewLink || null };
      }
    } catch (e) { drive = { ok: false, error: e.message }; }
    registrarAuditoria(req, {
      entidad: 'reportes',
      entidad_id: req.params.id,
      accion: 'respaldo_paciente',
      paciente_id: req.params.id,
      despues: { local: dir, drive },
      detalle: 'Respaldo completo de historia generado'
    });
    res.json({ ok: true, local: dir, drive });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
