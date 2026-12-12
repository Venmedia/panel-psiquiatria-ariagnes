'use strict';
const router = require('express').Router();
const path   = require('path');
const fs     = require('fs');
const db     = require('../db');
const { enviarMedia } = require('./whatsapp');
const { registrarAuditoria } = require('../services/audit_service');

const UPLOADS_DIR = path.join(__dirname, '..', '..', 'public', 'uploads', 'recipes');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// GET /api/recipes
router.get('/', (req, res) => {
  try {
    const fecha = req.query.fecha;
    let query = `
      SELECT
        r.*,
        COALESCE(p.nombre || ' ' || p.apellido, r.paciente_nombre, 'Paciente') as pac_nombre_completo,
        COALESCE(p.cedula, r.paciente_cedula, 'Sin CI') as pac_ci,
        COALESCE(p.telefono, r.telefono, '') as pac_tel
      FROM recipes r
      LEFT JOIN pacientes p ON r.paciente_id = p.id
    `;
    const params = [];
    if (fecha) {
      query += ` WHERE r.fecha = ? OR DATE(r.created_at) = ? `;
      params.push(fecha, fecha);
    }
    query += ` ORDER BY r.created_at DESC LIMIT 100 `;
    const recipes = db.prepare(query).all(...params);
    res.json({ ok: true, recipes });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// GET /api/recipes/paciente/:paciente_id
router.get('/paciente/:paciente_id', (req, res) => {
  try {
    const recipes = db.prepare(`
      SELECT r.*, p.nombre, p.apellido, p.cedula, p.telefono
      FROM recipes r
      JOIN pacientes p ON r.paciente_id = p.id
      WHERE r.paciente_id = ?
      ORDER BY r.created_at DESC
    `).all(req.params.paciente_id);
    res.json({ ok: true, recipes });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// GET /api/recipes/:id
router.get('/:id', (req, res) => {
  try {
    const recipe = db.prepare(`
      SELECT
        r.*,
        COALESCE(p.nombre, r.paciente_nombre) as nombre,
        COALESCE(p.apellido, '') as apellido,
        COALESCE(p.cedula, r.paciente_cedula) as cedula,
        COALESCE(p.telefono, r.telefono) as telefono
      FROM recipes r
      LEFT JOIN pacientes p ON r.paciente_id = p.id
      WHERE r.id = ?
    `).get(req.params.id);
    if (!recipe) return res.status(404).json({ ok: false, error: 'Récipe no encontrado' });
    res.json({ ok: true, recipe });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// DELETE /api/recipes/:id
router.delete('/:id', (req, res) => {
  try {
    const id = req.params.id;
    const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
    if (!recipe) return res.status(404).json({ ok: false, error: 'Récipe no encontrado' });
    db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
    registrarAuditoria(req, {
      entidad: 'recipes',
      entidad_id: id,
      accion: 'eliminar',
      paciente_id: recipe.paciente_id || null,
      antes: recipe,
      detalle: 'Récipe psiquiátrico eliminado'
    });
    res.json({ ok: true, message: 'Récipe eliminado correctamente' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/recipes — Guardar nuevo récipe psiquiátrico
router.post('/', (req, res) => {
  const { paciente_id, paciente_nombre, paciente_cedula, telefono, visita_id, doctor_id, medicamentos, indicaciones, fecha, imagen_data, indicaciones_data } = req.body;

  const nombreFinal = (paciente_nombre || '').trim();
  if (!paciente_id && !nombreFinal) {
    return res.status(400).json({ ok: false, error: 'Se requiere el paciente o el nombre del destinatario' });
  }
  const medsStr = Array.isArray(medicamentos)
    ? medicamentos.map(m => typeof m === 'string' ? m.trim() : [m?.nombre, m?.dosis, m?.frecuencia, m?.duracion].filter(Boolean).join(' - ')).filter(Boolean).join('\n')
    : String(medicamentos || '').trim();
  if (!medsStr) {
    return res.status(400).json({ ok: false, error: 'Debe ingresar al menos un medicamento o prescripción' });
  }

  try {
    const fechaEmision = fecha || new Date().toISOString().split('T')[0];
    const doc = doctor_id || 'ac';

    const r = db.prepare(`
      INSERT INTO recipes (paciente_id, paciente_nombre, paciente_cedula, telefono, visita_id, doctor_id, medicamentos, indicaciones, fecha, imagen_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      paciente_id || null,
      nombreFinal || null,
      paciente_cedula || null,
      telefono || null,
      visita_id || null,
      doc,
      medsStr,
      String(indicaciones || '').trim(),
      fechaEmision,
      null
    );

    const recipeId = Number(r.lastInsertRowid);
    let imagen_url = null;
    let indicaciones_url = null;

    if (imagen_data && typeof imagen_data === 'string' && imagen_data.includes('base64')) {
      const base64Data = imagen_data.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const fileName = `recipe_${recipeId}_${Date.now()}.png`;
      fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buffer);
      imagen_url = `/uploads/recipes/${fileName}`;
      db.prepare(`UPDATE recipes SET imagen_url = ? WHERE id = ?`).run(imagen_url, recipeId);

      try {
        const pac = paciente_id ? db.prepare('SELECT * FROM pacientes WHERE id = ?').get(paciente_id) : null;
        if (pac) {
          const { obtenerCarpetaPaciente } = require('../services/historia_service');
          const { fullPath } = obtenerCarpetaPaciente(pac);
          const visitaDir = path.join(fullPath, 'Visitas', `Visita_${fechaEmision}`);
          if (!fs.existsSync(visitaDir)) fs.mkdirSync(visitaDir, { recursive: true });
          fs.writeFileSync(path.join(visitaDir, `Recipe_${fechaEmision}_${recipeId}.png`), buffer);
          fs.writeFileSync(path.join(fullPath, `Recipe_Ultimo.png`), buffer);
        }
      } catch(e) {}
    }

    if (indicaciones_data && typeof indicaciones_data === 'string' && indicaciones_data.includes('base64')) {
      const base64DataInd = indicaciones_data.replace(/^data:image\/\w+;base64,/, '');
      const bufferInd = Buffer.from(base64DataInd, 'base64');
      const fileNameInd = `indicaciones_${recipeId}_${Date.now()}.png`;
      fs.writeFileSync(path.join(UPLOADS_DIR, fileNameInd), bufferInd);
      indicaciones_url = `/uploads/recipes/${fileNameInd}`;
      db.prepare(`UPDATE recipes SET indicaciones_url = ? WHERE id = ?`).run(indicaciones_url, recipeId);

      try {
        const pac = paciente_id ? db.prepare('SELECT * FROM pacientes WHERE id = ?').get(paciente_id) : null;
        if (pac) {
          const { obtenerCarpetaPaciente } = require('../services/historia_service');
          const { fullPath } = obtenerCarpetaPaciente(pac);
          const visitaDir = path.join(fullPath, 'Visitas', `Visita_${fechaEmision}`);
          if (!fs.existsSync(visitaDir)) fs.mkdirSync(visitaDir, { recursive: true });
          fs.writeFileSync(path.join(visitaDir, `Indicaciones_${fechaEmision}_${recipeId}.png`), bufferInd);
          fs.writeFileSync(path.join(fullPath, `Indicaciones_Ultimo.png`), bufferInd);
        }
      } catch(e) {}
    }

    try {
      let pacObj = paciente_id ? db.prepare('SELECT * FROM pacientes WHERE id = ?').get(paciente_id) : null;
      if (!pacObj && paciente_cedula) pacObj = db.prepare('SELECT * FROM pacientes WHERE cedula = ?').get(paciente_cedula);
      if (!pacObj && nombreFinal) pacObj = { id: null, cedula: paciente_cedula || 'S_C', nombre: nombreFinal, apellido: '' };
      if (pacObj) {
        const bRp = (imagen_data && typeof imagen_data === 'string' && imagen_data.includes('base64')) ? Buffer.from(imagen_data.replace(/^data:image\/\w+;base64,/, ''), 'base64') : null;
        const bInd = (indicaciones_data && typeof indicaciones_data === 'string' && indicaciones_data.includes('base64')) ? Buffer.from(indicaciones_data.replace(/^data:image\/\w+;base64,/, ''), 'base64') : null;
        const { subirRecipeDrive } = require('./google');
        subirRecipeDrive(pacObj, recipeId, fechaEmision, bRp, bInd).catch(() => {});
      }
    } catch(eDrive) {}

    const recipeFinal = db.prepare('SELECT * FROM recipes WHERE id = ?').get(recipeId);
    registrarAuditoria(req, {
      entidad: 'recipes',
      entidad_id: recipeId,
      accion: 'crear',
      paciente_id: recipeFinal?.paciente_id || null,
      despues: recipeFinal,
      detalle: 'Récipe e indicaciones psiquiátricas emitidos'
    });

    res.json({ ok: true, recipe_id: recipeId, imagen_url, indicaciones_url, mensaje: 'Récipe e indicaciones guardados exitosamente' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

function normalizarTelefonoWhatsApp(tel) {
  if (!tel) return '';
  let clean = String(tel).replace(/\D/g, '');
  if (clean.startsWith('0') && clean.length === 11) clean = '58' + clean.slice(1);
  else if (clean.length === 10 && clean.startsWith('4')) clean = '58' + clean;
  return clean;
}

// POST /api/recipes/enviar-wa
router.post('/enviar-wa', async (req, res) => {
  const { recipe_id, telefono, custom_message, imagen_data, indicaciones_data } = req.body;

  try {
    let rawTelefono = (telefono || '').trim();
    let recipe = null;

    if (recipe_id) {
      recipe = db.prepare(`
        SELECT r.*,
          COALESCE(p.nombre, r.paciente_nombre, 'Paciente') as pac_n,
          COALESCE(p.apellido, '') as pac_a,
          COALESCE(p.telefono, r.telefono) as pac_tel
        FROM recipes r
        LEFT JOIN pacientes p ON r.paciente_id = p.id
        WHERE r.id = ?
      `).get(recipe_id);
      if (!rawTelefono && recipe) rawTelefono = recipe.pac_tel;
    }

    const targetTelefono = normalizarTelefonoWhatsApp(rawTelefono);
    if (!targetTelefono || targetTelefono.length < 8) {
      return res.status(400).json({ ok: false, error: 'Teléfono de WhatsApp inválido o requerido' });
    }

    let base64Rp = imagen_data;
    if (!base64Rp && recipe && recipe.imagen_url) {
      const localPath = path.join(__dirname, '..', '..', 'public', recipe.imagen_url);
      if (fs.existsSync(localPath)) base64Rp = fs.readFileSync(localPath).toString('base64');
    }

    let base64Ind = indicaciones_data;
    if (!base64Ind && recipe && recipe.indicaciones_url) {
      const localPathInd = path.join(__dirname, '..', '..', 'public', recipe.indicaciones_url);
      if (fs.existsSync(localPathInd)) base64Ind = fs.readFileSync(localPathInd).toString('base64');
    }

    if (!base64Rp && !base64Ind) {
      return res.status(400).json({ ok: false, error: 'No se encontró la imagen del récipe o indicaciones para enviar' });
    }

    const pacienteNombre = recipe ? `${recipe.pac_n} ${recipe.pac_a}`.trim() : 'estimado paciente';
    const dRow = db.prepare(`SELECT nombre FROM doctores WHERE id = ?`).get(recipe?.doctor_id || 'ac');
    const doctorNombre = dRow?.nombre || 'Dra. Ariagnes Corona';
    const clinicaNombre = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_nombre'`).get()?.valor || process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas';

    if (base64Rp && base64Ind) {
      const captionRp = `Hola ${pacienteNombre} 👋 Le adjuntamos su *Récipe Médico Oficial (Rp.)* emitido por la *${doctorNombre}* (${clinicaNombre}). 💊`;
      await enviarMedia(targetTelefono, base64Rp, 'image/png', captionRp, `Recipe_Rp_${pacienteNombre.replace(/\s+/g, '_')}.png`);
      await new Promise(resolve => setTimeout(resolve, 1500));
      const captionInd = `📋 *Indicaciones y Pauta Terapéutica:*\nLe adjuntamos sus indicaciones detalladas de tratamiento y cuidados.\n\nAnte cualquier duda, puede responder por este medio. 🩺`;
      await enviarMedia(targetTelefono, base64Ind, 'image/png', captionInd, `Indicaciones_${pacienteNombre.replace(/\s+/g, '_')}.png`);
    } else if (base64Rp) {
      const caption = custom_message || `Hola ${pacienteNombre} 👋 Le adjuntamos su *récipe médico* emitido por la *${doctorNombre}* (${clinicaNombre}).`;
      await enviarMedia(targetTelefono, base64Rp, 'image/png', caption, `Recipe_${pacienteNombre.replace(/\s+/g, '_')}.png`);
    } else if (base64Ind) {
      const caption = custom_message || `Hola ${pacienteNombre} 👋 Le adjuntamos sus *indicaciones terapéuticas* emitidas por la *${doctorNombre}* (${clinicaNombre}).`;
      await enviarMedia(targetTelefono, base64Ind, 'image/png', caption, `Indicaciones_${pacienteNombre.replace(/\s+/g, '_')}.png`);
    }

    if (recipe_id) {
      db.prepare(`UPDATE recipes SET enviado_wa = 1 WHERE id = ?`).run(recipe_id);
      registrarAuditoria(req, {
        entidad: 'recipes',
        entidad_id: recipe_id,
        accion: 'enviar_whatsapp',
        paciente_id: recipe?.paciente_id || null,
        antes: recipe,
        despues: db.prepare('SELECT * FROM recipes WHERE id = ?').get(recipe_id),
        detalle: `Récipe/indicaciones enviado por WhatsApp a ${targetTelefono}`
      });
    }

    try {
      db.prepare(`INSERT INTO mensajes_wa (paciente_id, telefono, direccion, texto) VALUES (?, ?, 'out', ?)`)
        .run(recipe?.paciente_id || null, targetTelefono, `[Récipe e Indicaciones Médicas Enviadas] Destinatario: ${pacienteNombre} (${doctorNombre})`);
    } catch(e) {}

    res.json({ ok: true, mensaje: 'Documentos médicos enviados por WhatsApp exitosamente' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = router;
