'use strict';
const router = require('express').Router();
const path   = require('path');
const fs     = require('fs');
const db     = require('../db');
const { crearCarpetaPaciente } = require('./google');
const { obtenerCarpetaPaciente, generarHtmlHistoriaGeneral, generarPdfHistoriaGeneral } = require('../services/historia_service');
const { registrarAuditoria } = require('../services/audit_service');

// GET /api/pacientes — lista con filtros
router.get('/', (req, res) => {
  const { q, doc, tipo } = req.query;
  let sql  = `SELECT p.*,
    (SELECT COUNT(*) FROM visitas v WHERE v.paciente_id=p.id) as num_visitas,
    (SELECT fecha FROM visitas v WHERE v.paciente_id=p.id ORDER BY fecha DESC LIMIT 1) as ultima_visita
    FROM pacientes p WHERE 1=1`;
  const params = [];
  if (q) {
    sql += ` AND (nombre||' '||apellido||' '||cedula LIKE ? OR apellido||' '||nombre LIKE ?)`;
    const like = `%${q}%`;
    params.push(like, like);
  }
  if (doc && doc !== 'all') { sql += ` AND doc_id=?`; params.push(doc); }
  if (tipo && tipo !== 'all') { sql += ` AND tipo=?`; params.push(tipo); }
  sql += ` ORDER BY apellido, nombre`;
  res.json(db.prepare(sql).all(...params));
});

// GET /api/pacientes/:id
router.get('/:id', (req, res) => {
  const p = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(req.params.id);
  if (!p) return res.status(404).json({ error: 'No encontrado' });
  res.json(p);
});

// GET /api/pacientes/:id/escalas — historial de escalas psicométricas (PHQ-9 / GAD-7)
router.get('/:id/escalas', (req, res) => {
  const rows = db.prepare(`SELECT * FROM escalas_psicometricas WHERE paciente_id=? ORDER BY fecha DESC, id DESC`).all(req.params.id);
  res.json({ ok: true, escalas: rows });
});

// POST /api/pacientes/:id/escalas — registrar escala PHQ-9 o GAD-7
router.post('/:id/escalas', (req, res) => {
  const pacId = req.params.id;
  const pac = db.prepare('SELECT id FROM pacientes WHERE id=?').get(pacId);
  if (!pac) return res.status(404).json({ error: 'Paciente no encontrado' });

  const { escala, puntaje, severidad, respuestas, fecha, observaciones, visita_id } = req.body || {};
  if (!escala || puntaje === undefined) {
    return res.status(400).json({ error: 'escala y puntaje son requeridos' });
  }
  const fechaFinal = fecha || new Date().toISOString().slice(0, 10);
  const r = db.prepare(`
    INSERT INTO escalas_psicometricas (paciente_id, visita_id, escala, puntaje, severidad, respuestas_json, fecha, observaciones)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(pacId, visita_id || null, escala, Number(puntaje), severidad || '', JSON.stringify(respuestas || []), fechaFinal, observaciones || '');

  const created = db.prepare('SELECT * FROM escalas_psicometricas WHERE id=?').get(r.lastInsertRowid);
  registrarAuditoria(req, {
    entidad: 'escalas_psicometricas',
    entidad_id: created.id,
    accion: 'crear',
    paciente_id: pacId,
    despues: created,
    detalle: `Escala ${escala} registrada (${puntaje} pts - ${severidad || ''})`
  });
  res.status(201).json({ ok: true, escala: created });
});

// GET /api/pacientes/:id/historia-pdf
router.get('/:id/historia-pdf', async (req, res) => {
  try {
    const pac = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(req.params.id);
    if (!pac) return res.status(404).send('Paciente no encontrado');

    const todasLasVisitas = db.prepare('SELECT * FROM visitas WHERE paciente_id = ? ORDER BY fecha DESC, hora DESC').all(pac.id);
    todasLasVisitas.forEach(v => {
      v.procedimientos = db.prepare('SELECT * FROM procedimientos WHERE visita_id=?').all(v.id);
    });
    const recetas = db.prepare('SELECT * FROM recipes WHERE paciente_id=? ORDER BY fecha DESC').all(pac.id);

    const pdfBuffer = generarPdfHistoriaGeneral(pac, todasLasVisitas, recetas);

    try {
      const { fullPath } = obtenerCarpetaPaciente(pac);
      fs.writeFileSync(path.join(fullPath, `Historia_Clinica_General_${pac.cedula || pac.id}.pdf`), pdfBuffer);
    } catch(e) {}

    setImmediate(async () => {
      try {
        const { subirArchivoDrive, crearCarpetaPaciente } = require('./google');
        let folderId = pac.drive_folder_id;
        if (!folderId) {
          const f = await crearCarpetaPaciente(pac.cedula, (pac.nombre + ' ' + (pac.apellido || '')).trim());
          if (f && f.id) {
            folderId = f.id;
            db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(f.id, f.webViewLink || ('https://drive.google.com/drive/folders/' + f.id), pac.id);
          }
        }
        if (folderId) {
          await subirArchivoDrive(folderId, `Historia_Clinica_General_${pac.cedula || pac.id}.pdf`, 'application/pdf', pdfBuffer);
        }
      } catch(e) {}
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Historia_Clinica_${pac.cedula || pac.id}.pdf"`);
    res.send(pdfBuffer);
  } catch(e) {
    res.status(500).send('Error generando PDF: ' + e.message);
  }
});

// GET /api/pacientes/:id/historia-general
router.get('/:id/historia-general', (req, res) => {
  const pac = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(req.params.id);
  if (!pac) return res.status(404).send('Paciente no encontrado');

  const { fullPath } = obtenerCarpetaPaciente(pac);
  const generalHtmlPath = path.join(fullPath, 'Historia_Clinica_General.html');

  const todasLasVisitas = db.prepare('SELECT * FROM visitas WHERE paciente_id = ? ORDER BY fecha DESC').all(pac.id);
  const html = generarHtmlHistoriaGeneral(pac, todasLasVisitas);
  try { fs.writeFileSync(generalHtmlPath, html, 'utf8'); } catch(e) {}

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

// GET /api/pacientes/:id/imagenes
router.get('/:id/imagenes', (req, res) => {
  const pacienteId = req.params.id;
  const pac = db.prepare('SELECT * FROM pacientes WHERE id = ?').get(pacienteId);
  if (!pac) return res.status(404).json({ error: 'Paciente no encontrado' });

  const imagenes = db.prepare(`
    SELECT a.id, a.visita_id, a.paciente_id, a.nombre, a.descripcion, a.tipo, a.url, a.data,
           COALESCE(a.fecha, v.fecha, substr(a.created_at, 1, 10)) as fecha,
           a.origen, a.created_at,
           v.fecha as visita_fecha, v.hora as visita_hora, v.tratamiento as visita_tratamiento
    FROM visita_adjuntos a
    LEFT JOIN visitas v ON a.visita_id = v.id
    WHERE a.paciente_id = ?
    ORDER BY COALESCE(a.fecha, v.fecha, substr(a.created_at, 1, 10)) DESC, a.id DESC
  `).all(pacienteId);
  res.json(imagenes);
});

// POST /api/pacientes/:id/imagenes
router.post('/:id/imagenes', async (req, res) => {
  try {
    const pacienteId = req.params.id;
    const pac = db.prepare('SELECT * FROM pacientes WHERE id = ?').get(pacienteId);
    if (!pac) return res.status(404).json({ error: 'Paciente no encontrado' });

    const { nombre, descripcion, tipo, data, fecha } = req.body;
    if (!data) return res.status(400).json({ error: 'data es obligatoria' });

    const fechaFinal = fecha || new Date().toISOString().slice(0, 10);
    const descFinal = descripcion || 'Documento o estudio del paciente';
    const tipoFinal = tipo || 'Informe / Estudio';
    const ext = (nombre && nombre.includes('.')) ? nombre.split('.').pop() : 'png';
    const safeDesc = (descFinal || 'Documento').replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, '_');
    const cleanFileName = `Directo_${safeDesc}_${fechaFinal}_${Date.now()}.${ext}`;

    const { fullPath } = obtenerCarpetaPaciente(pac);
    const adjuntosDir = path.join(fullPath, 'Adjuntos');
    if (!fs.existsSync(adjuntosDir)) fs.mkdirSync(adjuntosDir, { recursive: true });

    const localFilePath = path.join(adjuntosDir, cleanFileName);
    let buf = null;
    if (data.includes('base64')) {
      const cleanBase64 = data.replace(/^data:[^;]+;base64,/, '');
      buf = Buffer.from(cleanBase64, 'base64');
      fs.writeFileSync(localFilePath, buf);
    }

    const ins = db.prepare(`
      INSERT INTO visita_adjuntos (visita_id, paciente_id, nombre, descripcion, tipo, url, data, fecha, origen)
      VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, 'directo')
    `).run(pacienteId, cleanFileName, descFinal, tipoFinal, '', data, fechaFinal);

    const insertId = Number(ins.lastInsertRowid);

    setImmediate(async () => {
      try {
        const { subirArchivoDrive, asegurarEstructuraExpedienteDrive, crearCarpetaPaciente, asegurarSubcarpeta } = require('./google');
        let rootFolderId = pac.drive_folder_id;
        if (!rootFolderId) {
          const folder = await crearCarpetaPaciente(pac.cedula, (pac.nombre + ' ' + (pac.apellido || '')).trim());
          if (folder && folder.id) {
            rootFolderId = folder.id;
            db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink || ('https://drive.google.com/drive/folders/' + folder.id), pac.id);
          }
        }
        if (rootFolderId && buf) {
          const estructura = await asegurarEstructuraExpedienteDrive(rootFolderId);
          const adjTargetId = estructura?.Adjuntos?.id || await asegurarSubcarpeta(rootFolderId, 'Adjuntos').then(f => f?.id || rootFolderId);
          const mime = ext === 'png' ? 'image/png' : ext === 'pdf' ? 'application/pdf' : 'image/jpeg';
          const driveFile = await subirArchivoDrive(adjTargetId, cleanFileName, mime, buf);
          if (driveFile && driveFile.webViewLink) {
            db.prepare('UPDATE visita_adjuntos SET url = ? WHERE id = ?').run(driveFile.webViewLink, insertId);
          }
        }
      } catch(eDrive) {}
    });

    res.json({ ok: true, id: insertId, nombre: cleanFileName, descripcion: descFinal, tipo: tipoFinal, fecha: fechaFinal, data });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/pacientes — crear nuevo paciente con ficha psiquiátrica completa
router.post('/', async (req, res) => {
  let {
    nombre, apellido, cedula, edad, fecha_nacimiento, telefono, correo, direccion, ocupacion,
    doc_id, alergias, enfermedades_preexistentes, medicacion_actual, cirugias_previas, habitos,
    motivo_consulta_inicial, antecedentes,
    antecedentes_psiquiatricos, antecedentes_familiares, historia_farmacologica, red_apoyo, contacto_emergencia
  } = req.body;

  if (!nombre || !apellido) {
    return res.status(400).json({ error: 'Nombre y apellido son obligatorios' });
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

  try {
    let driveUrl = null, driveId = null;
    try {
      const ciIdent = (cedula && !cedula.startsWith('SIN-CI-')) ? cedula : `TEL_${(telefono || '').replace(/\D/g, '')}`;
      const folder = await crearCarpetaPaciente(ciIdent, (nombre + ' ' + (apellido || '')).trim());
      if (folder) { driveId = folder.id; driveUrl = folder.webViewLink; }
    } catch(e) {}

    let googleContactId = null;
    try {
      const { crearOActualizarContactoGoogle } = require('./google');
      const resCont = await crearOActualizarContactoGoogle({
        nombre, apellido, telefono, correo,
        cedula: (cedula && !cedula.startsWith('SIN-CI-')) ? cedula : null
      });
      if (resCont && resCont.ok && resCont.resourceName) googleContactId = resCont.resourceName;
    } catch(eCont) {}

    const r = db.prepare(`
      INSERT INTO pacientes (
        nombre, apellido, cedula, edad, fecha_nacimiento, telefono, correo, direccion, ocupacion,
        doc_id, alergias, enfermedades_preexistentes, medicacion_actual, cirugias_previas, habitos,
        motivo_consulta_inicial, antecedentes,
        antecedentes_psiquiatricos, antecedentes_familiares, historia_farmacologica, red_apoyo, contacto_emergencia,
        drive_folder_id, drive_url, google_contact_id
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      nombre.trim(), apellido.trim(), cedula || ('SIN-CI-' + Date.now()), edad || null, fecha_nacimiento || null, telefono || '',
      correo || '', direccion || '', ocupacion || '', doc_id || 'ac',
      alergias || 'Ninguna conocida', enfermedades_preexistentes || 'Ninguna', medicacion_actual || 'Ninguna',
      cirugias_previas || 'Ninguna', habitos || 'Ninguno', motivo_consulta_inicial || '', antecedentes || '',
      antecedentes_psiquiatricos || 'Ninguno referido', antecedentes_familiares || 'Ninguno referido',
      historia_farmacologica || 'Sin psicofármacos previos', red_apoyo || '', contacto_emergencia || '',
      driveId, driveUrl, googleContactId
    );

    const pid = Number(r.lastInsertRowid);
    const pacData = db.prepare('SELECT * FROM pacientes WHERE id=?').get(pid);
    if (pacData) obtenerCarpetaPaciente(pacData);

    registrarAuditoria(req, {
      entidad: 'pacientes',
      entidad_id: pid,
      accion: 'crear',
      paciente_id: pid,
      despues: pacData,
      detalle: 'Ficha psiquiátrica de paciente creada'
    });

    res.json({ id: pid, ok: true, driveUrl });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(400).json({ error: 'Cédula ya registrada' });
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/pacientes/:id
router.patch('/:id', (req, res) => {
  const antes = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(req.params.id);
  if (!antes) return res.status(404).json({ error: 'Paciente no encontrado' });

  const campos = [
    'nombre','apellido','cedula','edad','telefono','correo','direccion','ocupacion',
    'doc_id','tipo','alergias','antecedentes','fecha_nacimiento','enfermedades_preexistentes',
    'medicacion_actual','cirugias_previas','habitos','motivo_consulta_inicial','notas_internas',
    'antecedentes_psiquiatricos','antecedentes_familiares','historia_farmacologica','red_apoyo','contacto_emergencia'
  ];
  const sets = [], vals = [];
  campos.forEach(c => {
    if (req.body[c] !== undefined) {
      sets.push(`${c}=?`);
      vals.push(req.body[c]);
    }
  });
  if (!sets.length) return res.status(400).json({ error: 'Nada que actualizar' });
  vals.push(req.params.id);
  db.prepare(`UPDATE pacientes SET ${sets.join(',')} WHERE id=?`).run(...vals);
  const despues = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(req.params.id);

  try {
    const pac = db.prepare('SELECT * FROM pacientes WHERE id=?').get(req.params.id);
    if (pac) {
      const { fullPath } = obtenerCarpetaPaciente(pac);
      const todasLasVisitas = db.prepare('SELECT * FROM visitas WHERE paciente_id = ? ORDER BY fecha DESC').all(pac.id);
      const html = generarHtmlHistoriaGeneral(pac, todasLasVisitas);
      fs.writeFileSync(path.join(fullPath, 'Historia_Clinica_General.html'), html, 'utf8');
    }
  } catch(e) {}

  setImmediate(async () => {
    try {
      const pac = db.prepare('SELECT * FROM pacientes WHERE id=?').get(req.params.id);
      if (pac) {
        const { crearCarpetaPaciente, crearOActualizarContactoGoogle } = require('./google');
        if (!pac.drive_folder_id) {
          const ciIdent = (pac.cedula && !pac.cedula.startsWith('SIN-CI-')) ? pac.cedula : `TEL_${(pac.telefono || '').replace(/\D/g, '')}`;
          const f = await crearCarpetaPaciente(ciIdent, `${pac.nombre} ${pac.apellido || ''}`.trim());
          if (f && f.id) {
            db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?')
              .run(f.id, f.webViewLink || ('https://drive.google.com/drive/folders/' + f.id), pac.id);
          }
        }
        const resCont = await crearOActualizarContactoGoogle({
          nombre: pac.nombre, apellido: pac.apellido, telefono: pac.telefono, correo: pac.correo,
          cedula: (pac.cedula && !pac.cedula.startsWith('SIN-CI-')) ? pac.cedula : null,
          resourceName: pac.google_contact_id
        });
        if (resCont && resCont.ok && resCont.resourceName && pac.google_contact_id !== resCont.resourceName) {
          db.prepare('UPDATE pacientes SET google_contact_id=? WHERE id=?').run(resCont.resourceName, pac.id);
        }
      }
    } catch(eG) {}
  });

  registrarAuditoria(req, {
    entidad: 'pacientes',
    entidad_id: req.params.id,
    accion: 'actualizar',
    paciente_id: req.params.id,
    antes,
    despues,
    detalle: 'Ficha psiquiátrica actualizada'
  });

  res.json({ ok: true });
});

// DELETE /api/pacientes/:id
router.delete('/:id', (req, res) => {
  const pId = req.params.id;
  const antes = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(pId);
  const deleteTransaction = db.transaction(() => {
    db.prepare(`DELETE FROM recipes WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM informes_medicos WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM escalas_psicometricas WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM procedimientos WHERE visita_id IN (SELECT id FROM visitas WHERE paciente_id=?)`).run(pId);
    db.prepare(`DELETE FROM visita_adjuntos WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM visitas WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM recordatorios WHERE cita_id IN (SELECT id FROM citas WHERE paciente_id=?)`).run(pId);
    db.prepare(`DELETE FROM citas WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM presupuestos WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM agenda_contactos WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM mensajes_wa WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM urgencias WHERE paciente_id=?`).run(pId);
    db.prepare(`DELETE FROM pacientes WHERE id=?`).run(pId);
  });

  try {
    deleteTransaction();
    registrarAuditoria(req, {
      entidad: 'pacientes',
      entidad_id: pId,
      accion: 'eliminar',
      paciente_id: pId,
      antes,
      detalle: 'Paciente y expediente psiquiátrico eliminado'
    });
    res.json({ ok: true });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/pacientes/:id/auditoria
router.get('/:id/auditoria', (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM auditoria_clinica
    WHERE paciente_id=? OR (entidad='pacientes' AND entidad_id=?)
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(req.params.id, String(req.params.id), Math.min(parseInt(req.query.limit || '100', 10), 300));
  res.json({ ok: true, auditoria: rows });
});

// POST /api/pacientes/:id/drive
router.post('/:id/drive', async (req, res) => {
  try {
    const pac = db.prepare('SELECT * FROM pacientes WHERE id=?').get(req.params.id);
    if (!pac) return res.status(404).json({ error: 'Paciente no encontrado' });
    const antes = { ...pac };
    const folder = await crearCarpetaPaciente(pac.cedula, pac.nombre + ' ' + pac.apellido);
    if (folder) {
      db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?')
        .run(folder.id, folder.webViewLink, req.params.id);
      registrarAuditoria(req, {
        entidad: 'pacientes',
        entidad_id: req.params.id,
        accion: 'crear_drive',
        paciente_id: req.params.id,
        antes,
        despues: db.prepare('SELECT * FROM pacientes WHERE id=?').get(req.params.id),
        detalle: 'Carpeta Drive creada/enlazada'
      });
      res.json({ ok: true, url: folder.webViewLink });
    } else {
      res.json({ ok: false, error: 'Google no conectado' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/pacientes/:id/adjuntos
router.post('/:id/adjuntos', async (req, res) => {
  try {
    const { nombre, tipo, data } = req.body;
    if (!nombre || !data) return res.status(400).json({ error: 'Nombre y data requeridos' });
    const pac = db.prepare('SELECT * FROM pacientes WHERE id=?').get(req.params.id);
    if (!pac) return res.status(404).json({ error: 'Paciente no encontrado' });

    try {
      const { fullPath } = obtenerCarpetaPaciente(pac);
      const localAdjDir = path.join(fullPath, 'Adjuntos');
      if (!fs.existsSync(localAdjDir)) fs.mkdirSync(localAdjDir, { recursive: true });
      fs.writeFileSync(path.join(localAdjDir, nombre), Buffer.from(data, 'base64'));
    } catch(e) {}

    if (pac.drive_folder_id) {
      const { subirArchivoDrive, asegurarEstructuraExpedienteDrive } = require('./google');
      const buffer = Buffer.from(data, 'base64');
      const estructura = await asegurarEstructuraExpedienteDrive(pac.drive_folder_id);
      const result = await subirArchivoDrive(estructura?.Adjuntos?.id || pac.drive_folder_id, nombre, tipo || 'application/octet-stream', buffer);
      if (result && result.id) {
        return res.json({ ok: true, nombre, id: result.id, link: result.webViewLink });
      }
    }
    res.json({ ok: true, nombre });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
