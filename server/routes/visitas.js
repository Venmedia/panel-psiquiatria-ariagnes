'use strict';
const router = require('express').Router();
const path   = require('path');
const fs     = require('fs');
const db     = require('../db');
const { subirResumenVisita } = require('./google');
const { guardarDocumentosVisita, obtenerCarpetaPaciente, generarHtmlHistoriaVisita } = require('../services/historia_service');
const { registrarAuditoria } = require('../services/audit_service');

// GET /api/visitas?paciente_id=
router.get('/', (req, res) => {
  const { paciente_id } = req.query;
  if (!paciente_id) return res.status(400).json({ error: 'paciente_id requerido' });
  const visitas = db.prepare(`SELECT * FROM visitas WHERE paciente_id=? ORDER BY fecha DESC, hora DESC`).all(paciente_id);
  visitas.forEach(v => {
    v.procedimientos = db.prepare(`SELECT * FROM procedimientos WHERE visita_id=?`).all(v.id);
    v.escalas = db.prepare(`SELECT * FROM escalas_psicometricas WHERE visita_id=?`).all(v.id);
  });
  res.json(visitas);
});

// GET /api/visitas/:id/documento — ver o descargar HTML de la bitácora de visita
router.get('/:id/documento', (req, res) => {
  const v = db.prepare(`SELECT * FROM visitas WHERE id=?`).get(req.params.id);
  if (!v) return res.status(404).send('Visita no encontrada');
  const pac = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(v.paciente_id);
  if (!pac) return res.status(404).send('Paciente no encontrado');

  const procs = db.prepare(`SELECT * FROM procedimientos WHERE visita_id=?`).all(v.id);
  const html = generarHtmlHistoriaVisita(pac, v, procs);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

// GET /api/visitas/:id/Adjuntos/:file
router.get(['/:id/Adjuntos/:file', '/:id/adjuntos/:file'], (req, res) => {
  const v = db.prepare(`SELECT * FROM visitas WHERE id=?`).get(req.params.id);
  if (!v) return res.status(404).send('Visita no encontrada');
  const pac = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(v.paciente_id);
  if (!pac) return res.status(404).send('Paciente no encontrado');

  const { fullPath } = obtenerCarpetaPaciente(pac);
  const fecha = v.fecha || new Date().toISOString().split('T')[0];
  const filePath = path.join(fullPath, 'Visitas', `Visita_${fecha}`, 'Adjuntos', req.params.file);

  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }
  res.status(404).send('Adjunto no encontrado');
});

// POST /api/visitas — guardar bitácora de consulta psiquiátrica + examen mental + escalas
router.post('/', (req, res) => {
  const {
    paciente_id, cita_id, fecha, hora, doc_id, tratamiento, duracion,
    motivo, diagnostico, bitacora, indicaciones, costo, abono, prox_control,
    examen_mental, plan_terapeutico, nivel_riesgo, escalas_resumen, escalas,
    procedimientos, recipe_base64, adjuntos
  } = req.body;

  if (!paciente_id || !bitacora)
    return res.status(400).json({ error: 'paciente_id y bitacora son obligatorios' });

  if (cita_id) {
    const citaExistente = db.prepare('SELECT id, paciente_id, estado FROM citas WHERE id = ?').get(cita_id);
    if (!citaExistente) return res.status(400).json({ error: 'La cita especificada no existe' });
    if (Number(citaExistente.paciente_id) !== Number(paciente_id)) {
      return res.status(400).json({ error: 'La cita pertenece a otro paciente' });
    }
    const visitaPrevia = db.prepare('SELECT id FROM visitas WHERE cita_id = ?').get(cita_id);
    if (visitaPrevia) {
      return res.status(400).json({ error: `La cita #${cita_id} ya tiene una atención registrada (Visita #${visitaPrevia.id})` });
    }
  }

  const fechaFinal = fecha || new Date().toISOString().slice(0, 10);
  const examenJson = typeof examen_mental === 'string'
    ? examen_mental
    : JSON.stringify(examen_mental || {});

  const tx = db.transaction(() => {
    const r = db.prepare(`INSERT INTO visitas
      (paciente_id,cita_id,fecha,hora,doc_id,tratamiento,duracion,motivo,diagnostico,bitacora,indicaciones,examen_mental,plan_terapeutico,nivel_riesgo,escalas_resumen,costo,abono,prox_control)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      paciente_id, cita_id || null, fechaFinal,
      hora || null, doc_id || 'ac', tratamiento || 'Consulta Psiquiátrica', duracion || 45,
      motivo || null, diagnostico || null, bitacora, indicaciones || null,
      examenJson, plan_terapeutico || null, nivel_riesgo || 'Bajo / Sin riesgo', escalas_resumen || null,
      costo || 0, abono || 0, prox_control || null
    );
    const vid = Number(r.lastInsertRowid);

    if (Array.isArray(procedimientos) && procedimientos.length) {
      const insP = db.prepare(`INSERT INTO procedimientos (visita_id,pieza,superficies,tratamiento,estado,minutos,costo) VALUES (?,?,?,?,?,?,?)`);
      procedimientos.forEach(p => insP.run(vid, p.pieza || null, p.superficies || null, p.tratamiento || null, p.estado || 'Realizado', p.minutos || 0, p.costo || 0));
    }

    if (Array.isArray(escalas) && escalas.length) {
      const insE = db.prepare(`INSERT INTO escalas_psicometricas (paciente_id, visita_id, escala, puntaje, severidad, respuestas_json, fecha, observaciones) VALUES (?,?,?,?,?,?,?,?)`);
      escalas.forEach(e => {
        if (e && e.escala) {
          insE.run(paciente_id, vid, e.escala, Number(e.puntaje || 0), e.severidad || '', JSON.stringify(e.respuestas || []), fechaFinal, e.observaciones || '');
        }
      });
    }

    if (cita_id) db.prepare(`UPDATE citas SET estado='atendida' WHERE id=?`).run(cita_id);

    if (Array.isArray(adjuntos) && adjuntos.length) {
      const insAdj = db.prepare(`INSERT INTO visita_adjuntos (visita_id,paciente_id,nombre,descripcion,tipo,url,data,fecha,origen) VALUES (?,?,?,?,?,?,?,?,?)`);
      adjuntos.forEach(a => {
        const rawData = a.data || a.base64 || a.url || '';
        const adjFecha = a.fecha || fechaFinal;
        const driveUrl = a.drive_url || a.url || '';
        insAdj.run(vid, paciente_id, a.n || a.name || 'estudio.jpg', a.descripcion || a.t || 'Documento clínico', a.tipo || 'Informe / Estudio', driveUrl, rawData, adjFecha, 'visita');
      });
    }

    return vid;
  });

  const id = tx();
  const visitaGuardada = db.prepare(`SELECT * FROM visitas WHERE id=?`).get(id);
  const procsGuardados = db.prepare(`SELECT * FROM procedimientos WHERE visita_id=?`).all(id);

  registrarAuditoria(req, {
    entidad: 'visitas',
    entidad_id: id,
    accion: 'crear',
    paciente_id,
    despues: { ...visitaGuardada, procedimientos: procsGuardados },
    detalle: cita_id ? `Atención psiquiátrica registrada desde cita ${cita_id}` : 'Atención psiquiátrica registrada'
  });

  if (cita_id) {
    registrarAuditoria(req, {
      entidad: 'citas',
      entidad_id: cita_id,
      accion: 'atender',
      paciente_id,
      despues: db.prepare(`SELECT * FROM citas WHERE id=?`).get(cita_id),
      detalle: `Cita marcada como atendida por visita ${id}`
    });
  }

  setImmediate(async () => {
    try {
      const pac = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(paciente_id);
      if (pac) {
        if (pac.tipo === 'Nuevo') {
          db.prepare(`UPDATE pacientes SET tipo='Recurrente' WHERE id=?`).run(paciente_id);
        }
        const procs = db.prepare(`SELECT * FROM procedimientos WHERE visita_id=?`).all(id);
        await guardarDocumentosVisita({
          pacienteId: paciente_id,
          visitaId: id,
          visitaData: {
            fecha: fechaFinal,
            hora,
            doc_id: doc_id || 'ac',
            motivo,
            diagnostico,
            bitacora,
            indicaciones,
            examen_mental: examenJson,
            plan_terapeutico,
            nivel_riesgo,
            escalas_resumen,
            proximo_control: prox_control,
            abono,
            costo,
            procs
          },
          recipeBase64: recipe_base64,
          adjuntos: adjuntos || []
        });
        await subirResumenVisita(pac, { ...req.body, id, procedimientos: procs, fecha: fechaFinal });
      }
    } catch(e) {
      console.error('[visitas] Error guardando documentos o subiendo a Drive:', e.message);
    }
  });

  res.json({ id, ok: true });
});

module.exports = router;
