'use strict';
const router = require('express').Router();
const path   = require('path');
const fs     = require('fs');
const db     = require('../db');
const { registrarAuditoria } = require('../services/audit_service');
const { normalizarTelefono } = require('../services/pacienteService');
const {
  generarPdfInformeMedico,
  generarHtmlInformeMedico,
  guardarInformeLocalEnExpediente,
  calcularEdadTexto
} = require('../services/informe_service');

const UPLOADS_INFORMES_DIR = path.join(__dirname, '..', '..', 'public', 'uploads', 'informes');
if (!fs.existsSync(UPLOADS_INFORMES_DIR)) {
  fs.mkdirSync(UPLOADS_INFORMES_DIR, { recursive: true });
}

function resolverPacienteParaInforme(bodyOrRow) {
  let pac = bodyOrRow.paciente_id
    ? db.prepare('SELECT * FROM pacientes WHERE id = ?').get(bodyOrRow.paciente_id)
    : null;
  if (!pac && bodyOrRow.paciente_cedula && !String(bodyOrRow.paciente_cedula).startsWith('SIN')) {
    pac = db.prepare('SELECT * FROM pacientes WHERE cedula = ?').get(bodyOrRow.paciente_cedula);
  }
  return pac;
}

function resolverObjetoParaDrive(informe, pac) {
  if (pac) return pac;
  const fullName = String(informe.paciente_nombre || 'Paciente').trim();
  const parts = fullName.split(/\s+/);
  return {
    id: null,
    cedula: informe.paciente_cedula || 'S_C',
    nombre: parts[0] || fullName,
    apellido: parts.slice(1).join(' ')
  };
}

async function persistirArchivosYDrive(informeId, sincronizarDrive = true) {
  const informe = db.prepare('SELECT * FROM informes_medicos WHERE id = ?').get(informeId);
  if (!informe) return null;

  const pac = resolverPacienteParaInforme(informe);
  const pdfBuf = generarPdfInformeMedico(informe, pac);
  const htmlStr = generarHtmlInformeMedico(informe, pac);

  const safeTipo = (informe.tipo_informe || 'general').replace(/[^a-z0-9_-]/gi, '');
  const fechaStr = informe.fecha || new Date().toISOString().split('T')[0];
  const pdfFile = `informe_${informeId}_${safeTipo}_${fechaStr}.pdf`;
  const htmlFile = `informe_${informeId}_${safeTipo}_${fechaStr}.html`;

  fs.writeFileSync(path.join(UPLOADS_INFORMES_DIR, pdfFile), pdfBuf);
  fs.writeFileSync(path.join(UPLOADS_INFORMES_DIR, htmlFile), htmlStr, 'utf8');

  const pdfUrl = `/uploads/informes/${pdfFile}`;
  const htmlUrl = `/uploads/informes/${htmlFile}`;
  db.prepare(`UPDATE informes_medicos SET pdf_url = ?, html_url = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(pdfUrl, htmlUrl, informeId);

  if (pac) {
    guardarInformeLocalEnExpediente(informe, pac, pdfBuf, htmlStr);
  }

  let driveRes = { ok: false, reason: 'Omitido' };
  if (sincronizarDrive) {
    try {
      const { subirInformeDrive } = require('./google');
      const driveTarget = resolverObjetoParaDrive(informe, pac);
      driveRes = await Promise.race([
        subirInformeDrive(driveTarget, { ...informe, pdf_url: pdfUrl, html_url: htmlUrl }, pdfBuf, htmlStr),
        new Promise(resolve => setTimeout(() => resolve({ ok: false, reason: 'Tiempo de espera Drive excedido' }), 15000))
      ]);
      if (driveRes && driveRes.ok) {
        db.prepare(`UPDATE informes_medicos SET drive_file_id = ?, drive_url = ?, updated_at = datetime('now') WHERE id = ?`)
          .run(driveRes.fileId || null, driveRes.webViewLink || driveRes.folderUrl || null, informeId);
      }
    } catch (eDrive) {
      driveRes = { ok: false, reason: eDrive.message };
    }
  }

  const actualizado = db.prepare(`
    SELECT i.*,
      COALESCE(p.nombre || ' ' || p.apellido, i.paciente_nombre, 'Paciente') AS pac_nombre_completo,
      COALESCE(p.cedula, i.paciente_cedula, 'Sin CI') AS pac_ci,
      COALESCE(p.telefono, i.telefono, '') AS pac_tel
    FROM informes_medicos i
    LEFT JOIN pacientes p ON i.paciente_id = p.id
    WHERE i.id = ?
  `).get(informeId);

  return { informe: actualizado, driveRes, pdfBuf, htmlStr };
}

// GET /api/informes
router.get('/', (req, res) => {
  try {
    const { fecha, paciente_id, tipo } = req.query;
    const conds = [];
    const params = [];
    if (fecha) {
      conds.push(`(i.fecha = ? OR DATE(i.created_at) = ?)`);
      params.push(fecha, fecha);
    }
    if (paciente_id) {
      conds.push(`i.paciente_id = ?`);
      params.push(Number(paciente_id));
    }
    if (tipo) {
      conds.push(`i.tipo_informe = ?`);
      params.push(tipo);
    }
    const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const informes = db.prepare(`
      SELECT i.*,
        COALESCE(p.nombre || ' ' || p.apellido, i.paciente_nombre, 'Paciente') AS pac_nombre_completo,
        COALESCE(p.cedula, i.paciente_cedula, 'Sin CI') AS pac_ci,
        COALESCE(p.telefono, i.telefono, '') AS pac_tel
      FROM informes_medicos i
      LEFT JOIN pacientes p ON i.paciente_id = p.id
      ${whereSql}
      ORDER BY i.fecha DESC, i.id DESC
      LIMIT 150
    `).all(...params);
    res.json({ ok: true, informes });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// GET /api/informes/prefill/:paciente_id
router.get('/prefill/:paciente_id', (req, res) => {
  try {
    const pac = db.prepare(`SELECT * FROM pacientes WHERE id = ?`).get(req.params.paciente_id);
    if (!pac) return res.status(404).json({ ok: false, error: 'Paciente no encontrado' });

    const visita = db.prepare(`
      SELECT * FROM visitas
      WHERE paciente_id = ?
      ORDER BY fecha DESC, id DESC
      LIMIT 1
    `).get(pac.id);

    let examenTxt = '';
    if (visita?.examen_mental) {
      try {
        const em = typeof visita.examen_mental === 'string' ? JSON.parse(visita.examen_mental) : visita.examen_mental;
        const labels = [
          ['Apariencia y actitud', em.apariencia],
          ['Conciencia y orientación', em.conciencia],
          ['Ánimo y afecto', em.afecto],
          ['Pensamiento', em.pensamiento],
          ['Sensopercepción', em.sensopercepcion],
          ['Atención, memoria y cognición', em.cognicion],
          ['Juicio e introspección', em.juicio],
          ['Sueño y apetito', em.sueno_apetito]
        ].filter(x => x[1] && String(x[1]).trim());
        examenTxt = labels.map(([k, v]) => `${k}: ${v}`).join('\n');
      } catch (e) {}
    }

    const antParts = [];
    if (pac.antecedentes_psiquiatricos && pac.antecedentes_psiquiatricos !== 'Ninguno referido') {
      antParts.push(`Antecedentes psiquiátricos: ${pac.antecedentes_psiquiatricos}`);
    }
    if (pac.antecedentes_familiares && pac.antecedentes_familiares !== 'Ninguno referido') {
      antParts.push(`Antecedentes familiares: ${pac.antecedentes_familiares}`);
    }
    if (pac.enfermedades_preexistentes && pac.enfermedades_preexistentes !== 'Ninguna') {
      antParts.push(`Antecedentes médicos: ${pac.enfermedades_preexistentes}`);
    }

    const medParts = [
      pac.medicacion_actual && pac.medicacion_actual !== 'Ninguna' ? pac.medicacion_actual : '',
      visita?.plan_terapeutico || ''
    ].filter(Boolean);

    res.json({
      ok: true,
      prefill: {
        paciente_id: pac.id,
        visita_id: visita?.id || null,
        paciente_nombre: `${pac.nombre || ''} ${pac.apellido || ''}`.trim(),
        paciente_cedula: pac.cedula || '',
        fecha_nacimiento: pac.fecha_nacimiento || '',
        edad_texto: calcularEdadTexto(pac.fecha_nacimiento, pac.edad),
        telefono: pac.telefono || '',
        representante: pac.red_apoyo || pac.contacto_emergencia || '',
        motivo: visita?.motivo || pac.motivo_consulta_inicial || '',
        antecedentes: antParts.join('\n'),
        examen_mental: examenTxt || visita?.bitacora || '',
        diagnostico: visita?.diagnostico || '',
        tratamiento_actual: medParts.join('\n'),
        recomendaciones: visita?.indicaciones || ''
      }
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// GET /api/informes/:id
router.get('/:id', (req, res) => {
  try {
    const informe = db.prepare(`
      SELECT i.*,
        COALESCE(p.nombre || ' ' || p.apellido, i.paciente_nombre, 'Paciente') AS pac_nombre_completo,
        COALESCE(p.cedula, i.paciente_cedula, 'Sin CI') AS pac_ci,
        COALESCE(p.telefono, i.telefono, '') AS pac_tel
      FROM informes_medicos i
      LEFT JOIN pacientes p ON i.paciente_id = p.id
      WHERE i.id = ?
    `).get(req.params.id);
    if (!informe) return res.status(404).json({ ok: false, error: 'Informe no encontrado' });
    res.json({ ok: true, informe });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// GET /api/informes/:id/pdf
router.get('/:id/pdf', (req, res) => {
  try {
    const informe = db.prepare('SELECT * FROM informes_medicos WHERE id = ?').get(req.params.id);
    if (!informe) return res.status(404).send('Informe no encontrado');
    const pac = resolverPacienteParaInforme(informe);
    const pdfBuf = generarPdfInformeMedico(informe, pac);
    const nom = (informe.paciente_nombre || pac?.nombre || 'Paciente').replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="Informe_Medico_${nom}_${informe.fecha}.pdf"`);
    res.send(pdfBuf);
  } catch (e) {
    res.status(500).send('Error generando PDF: ' + e.message);
  }
});

// GET /api/informes/:id/html
router.get('/:id/html', (req, res) => {
  try {
    const informe = db.prepare('SELECT * FROM informes_medicos WHERE id = ?').get(req.params.id);
    if (!informe) return res.status(404).send('Informe no encontrado');
    const pac = resolverPacienteParaInforme(informe);
    const htmlStr = generarHtmlInformeMedico(informe, pac);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(htmlStr);
  } catch (e) {
    res.status(500).send('Error generando HTML: ' + e.message);
  }
});

function extraerCamposInforme(body) {
  return {
    paciente_id: body.paciente_id ? Number(body.paciente_id) : null,
    visita_id: body.visita_id ? Number(body.visita_id) : null,
    doctor_id: String(body.doctor_id || 'ac').trim(),
    tipo_informe: String(body.tipo_informe || 'escolar').trim(),
    fecha: String(body.fecha || new Date().toISOString().split('T')[0]).trim(),
    paciente_nombre: String(body.paciente_nombre || '').trim(),
    paciente_cedula: String(body.paciente_cedula || '').trim(),
    fecha_nacimiento: String(body.fecha_nacimiento || '').trim(),
    edad_texto: String(body.edad_texto || '').trim(),
    telefono: String(body.telefono || '').trim(),
    representante: String(body.representante || '').trim(),
    grado_escolar: String(body.grado_escolar || '').trim(),
    dirigido_a: String(body.dirigido_a || '').trim(),
    institucion_destino: String(body.institucion_destino || '').trim(),
    motivo: String(body.motivo || '').trim(),
    antecedentes: String(body.antecedentes || '').trim(),
    examen_mental: String(body.examen_mental || '').trim(),
    codigo_cie10: String(body.codigo_cie10 || '').trim(),
    diagnostico: String(body.diagnostico || '').trim(),
    tratamiento_actual: String(body.tratamiento_actual || '').trim(),
    incluir_tratamiento: body.incluir_tratamiento === false || body.incluir_tratamiento === 0 ? 0 : 1,
    conclusiones: String(body.conclusiones || '').trim(),
    recomendaciones: String(body.recomendaciones || '').trim(),
    vigencia: String(body.vigencia || '').trim()
  };
}

// POST /api/informes — Crear informe médico, guardar local + PDF + Drive
router.post('/', async (req, res) => {
  try {
    const c = extraerCamposInforme(req.body || {});
    if (!c.paciente_id && !c.paciente_nombre) {
      return res.status(400).json({ ok: false, error: 'Se requiere indicar el paciente o destinatario' });
    }
    if (!c.motivo && !c.diagnostico && !c.conclusiones && !c.recomendaciones) {
      return res.status(400).json({ ok: false, error: 'Ingresa el contenido clínico del informe médico' });
    }

    const info = db.prepare(`
      INSERT INTO informes_medicos (
        paciente_id, visita_id, doctor_id, tipo_informe, fecha,
        paciente_nombre, paciente_cedula, fecha_nacimiento, edad_texto, telefono,
        representante, grado_escolar, dirigido_a, institucion_destino,
        motivo, antecedentes, examen_mental, codigo_cie10, diagnostico,
        tratamiento_actual, incluir_tratamiento, conclusiones, recomendaciones, vigencia
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      c.paciente_id, c.visita_id, c.doctor_id, c.tipo_informe, c.fecha,
      c.paciente_nombre || null, c.paciente_cedula || null, c.fecha_nacimiento || null, c.edad_texto || null, c.telefono || null,
      c.representante || null, c.grado_escolar || null, c.dirigido_a || null, c.institucion_destino || null,
      c.motivo || null, c.antecedentes || null, c.examen_mental || null, c.codigo_cie10 || null, c.diagnostico || null,
      c.tratamiento_actual || null, c.incluir_tratamiento, c.conclusiones || null, c.recomendaciones || null, c.vigencia || null
    );

    const informeId = Number(info.lastInsertRowid);
    const synced = await persistirArchivosYDrive(informeId, true);

    registrarAuditoria(req, {
      entidad: 'informes_medicos',
      entidad_id: informeId,
      accion: 'crear',
      paciente_id: synced?.informe?.paciente_id || null,
      despues: synced?.informe,
      detalle: `Informe médico psiquiátrico (${c.tipo_informe}) emitido`
    });

    res.json({
      ok: true,
      informe_id: informeId,
      informe: synced?.informe,
      driveSynced: !!synced?.driveRes?.ok,
      driveError: synced?.driveRes?.ok ? null : (synced?.driveRes?.reason || null)
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// PUT /api/informes/:id — Actualizar informe médico existente
router.put('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const antes = db.prepare('SELECT * FROM informes_medicos WHERE id = ?').get(id);
    if (!antes) return res.status(404).json({ ok: false, error: 'Informe no encontrado' });

    const c = extraerCamposInforme(req.body || {});
    if (!c.paciente_id && !c.paciente_nombre) {
      return res.status(400).json({ ok: false, error: 'Se requiere indicar el paciente o destinatario' });
    }

    db.prepare(`
      UPDATE informes_medicos SET
        paciente_id=?, visita_id=?, doctor_id=?, tipo_informe=?, fecha=?,
        paciente_nombre=?, paciente_cedula=?, fecha_nacimiento=?, edad_texto=?, telefono=?,
        representante=?, grado_escolar=?, dirigido_a=?, institucion_destino=?,
        motivo=?, antecedentes=?, examen_mental=?, codigo_cie10=?, diagnostico=?,
        tratamiento_actual=?, incluir_tratamiento=?, conclusiones=?, recomendaciones=?, vigencia=?,
        updated_at=datetime('now')
      WHERE id=?
    `).run(
      c.paciente_id, c.visita_id, c.doctor_id, c.tipo_informe, c.fecha,
      c.paciente_nombre || null, c.paciente_cedula || null, c.fecha_nacimiento || null, c.edad_texto || null, c.telefono || null,
      c.representante || null, c.grado_escolar || null, c.dirigido_a || null, c.institucion_destino || null,
      c.motivo || null, c.antecedentes || null, c.examen_mental || null, c.codigo_cie10 || null, c.diagnostico || null,
      c.tratamiento_actual || null, c.incluir_tratamiento, c.conclusiones || null, c.recomendaciones || null, c.vigencia || null,
      id
    );

    const synced = await persistirArchivosYDrive(id, true);

    registrarAuditoria(req, {
      entidad: 'informes_medicos',
      entidad_id: id,
      accion: 'actualizar',
      paciente_id: synced?.informe?.paciente_id || null,
      antes,
      despues: synced?.informe,
      detalle: `Informe médico psiquiátrico (${c.tipo_informe}) actualizado`
    });

    res.json({
      ok: true,
      informe_id: id,
      informe: synced?.informe,
      driveSynced: !!synced?.driveRes?.ok,
      driveError: synced?.driveRes?.ok ? null : (synced?.driveRes?.reason || null)
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/informes/:id/subir-drive
router.post('/:id/subir-drive', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existe = db.prepare('SELECT id FROM informes_medicos WHERE id = ?').get(id);
    if (!existe) return res.status(404).json({ ok: false, error: 'Informe no encontrado' });

    const synced = await persistirArchivosYDrive(id, true);
    res.json({
      ok: !!synced?.driveRes?.ok,
      informe: synced?.informe,
      drive_url: synced?.informe?.drive_url || null,
      error: synced?.driveRes?.ok ? null : (synced?.driveRes?.reason || 'No se pudo subir a Drive')
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/informes/:id/enviar-wa
router.post('/:id/enviar-wa', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const informe = db.prepare(`
      SELECT i.*,
        COALESCE(p.nombre || ' ' || p.apellido, i.paciente_nombre, 'Paciente') AS pac_nombre_completo,
        COALESCE(p.telefono, i.telefono, '') AS pac_tel
      FROM informes_medicos i
      LEFT JOIN pacientes p ON i.paciente_id = p.id
      WHERE i.id = ?
    `).get(id);
    if (!informe) return res.status(404).json({ ok: false, error: 'Informe no encontrado' });

    const rawTel = String(req.body?.telefono || informe.pac_tel || '').trim();
    const targetTel = normalizarTelefono(rawTel);
    if (!targetTel || targetTel.length < 8) {
      return res.status(400).json({ ok: false, error: 'Teléfono de WhatsApp inválido o requerido' });
    }

    const pac = resolverPacienteParaInforme(informe);
    const pdfBuf = generarPdfInformeMedico(informe, pac);
    const base64Pdf = pdfBuf.toString('base64');

    const { enviarMedia } = require('../services/whatsappService');
    const pacNom = informe.pac_nombre_completo || 'Paciente';
    const fileNom = `Informe_Medico_${pacNom.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_-]/g, '')}_${informe.fecha}.pdf`;
    const caption = req.body?.mensaje || `Hola ${pacNom} 👋 Le adjuntamos su *Informe Médico Psiquiátrico* en formato PDF emitido por la consulta.`;

    await enviarMedia(targetTel, base64Pdf, 'application/pdf', caption, fileNom);
    db.prepare(`UPDATE informes_medicos SET enviado_wa = 1, updated_at = datetime('now') WHERE id = ?`).run(id);

    try {
      db.prepare(`INSERT INTO mensajes_wa (paciente_id, telefono, direccion, texto) VALUES (?, ?, 'out', ?)`)
        .run(informe.paciente_id || null, targetTel, `[Informe Médico Psiquiátrico PDF Enviado] Destinatario: ${pacNom} (${informe.institucion_destino || informe.tipo_informe})`);
    } catch (e) {}

    registrarAuditoria(req, {
      entidad: 'informes_medicos',
      entidad_id: id,
      accion: 'enviar_whatsapp',
      paciente_id: informe.paciente_id || null,
      despues: db.prepare('SELECT * FROM informes_medicos WHERE id = ?').get(id),
      detalle: `Informe médico enviado en PDF por WhatsApp a ${targetTel}`
    });

    res.json({ ok: true, mensaje: 'Informe médico enviado por WhatsApp en PDF exitosamente' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// DELETE /api/informes/:id
router.delete('/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const antes = db.prepare('SELECT * FROM informes_medicos WHERE id = ?').get(id);
    if (!antes) return res.status(404).json({ ok: false, error: 'Informe no encontrado' });

    db.prepare('DELETE FROM informes_medicos WHERE id = ?').run(id);
    registrarAuditoria(req, {
      entidad: 'informes_medicos',
      entidad_id: id,
      accion: 'eliminar',
      paciente_id: antes.paciente_id || null,
      antes,
      detalle: 'Informe médico psiquiátrico eliminado'
    });
    res.json({ ok: true, mensaje: 'Informe médico eliminado' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = router;
