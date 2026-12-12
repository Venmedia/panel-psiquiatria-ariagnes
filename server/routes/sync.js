'use strict';
const router = require('express').Router();
const db     = require('../db');

// GET /api/sync — Retorna todo el estado de la BD para el frontend
router.get('/', (req, res) => {
  const data = {
    pacientes: db.prepare(`SELECT p.*,
      (SELECT COUNT(*) FROM visitas v WHERE v.paciente_id=p.id) as num_visitas
      FROM pacientes p`).all(),
    citas: db.prepare(`SELECT c.*, p.nombre, p.apellido, p.cedula, p.telefono, p.alergias, p.tipo,
      COALESCE(t.nombre, c.nota, 'Consulta Psiquiátrica') as trat_nombre,
      COALESCE(t.minutos, 45) as trat_min
      FROM citas c
      LEFT JOIN pacientes p ON c.paciente_id=p.id
      LEFT JOIN tratamientos t ON c.tratamiento_id=t.id`).all(),
    tratamientos: db.prepare(`SELECT * FROM tratamientos`).all(),
    visitas: db.prepare(`SELECT * FROM visitas ORDER BY fecha DESC, hora DESC`).all(),
    escalas: db.prepare(`SELECT * FROM escalas_psicometricas ORDER BY fecha DESC, id DESC`).all(),
    faq: db.prepare(`SELECT * FROM respuestas_automaticas ORDER BY prioridad ASC, id ASC`).all(),
    mensajes: db.prepare(`SELECT * FROM mensajes_wa`).all(),
    procedimientos: db.prepare(`SELECT * FROM procedimientos`).all(),
    adjuntos: db.prepare(`SELECT id, visita_id, paciente_id, nombre as n, descripcion, tipo, url, data FROM visita_adjuntos`).all(),
    doctores: db.prepare(`SELECT * FROM doctores WHERE activo = 1 ORDER BY created_at ASC`).all(),
    configuracion: (() => {
      const rows = db.prepare(`SELECT clave, valor FROM configuracion`).all();
      const cfg = {};
      rows.forEach(r => {
        if (!['google_tokens', 'evolution_key', 'groq_key', 'cerebras_key', 'ai_api_key'].includes(r.clave)) {
          cfg[r.clave] = r.valor;
        }
      });
      cfg.clinica_nombre    = cfg.clinica_nombre    || process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas';
      cfg.clinica_subtitulo = cfg.clinica_subtitulo || process.env.CLINIC_SUBTITLE || 'Dra. Ariagnes Corona · Médico Psiquiatra';
      cfg.clinica_ciudad    = cfg.clinica_ciudad    || process.env.CLINIC_CITY || 'Maturín';
      cfg.clinica_direccion = cfg.clinica_direccion || process.env.CLINIC_ADDRESS || '';
      cfg.clinica_telefono  = cfg.clinica_telefono  || process.env.CLINIC_PHONE || '';
      cfg.clinica_moneda    = cfg.clinica_moneda    || process.env.CLINIC_CURRENCY || '$';
      cfg.costo_consulta    = cfg.costo_consulta    || process.env.CONSULTATION_COST || '40';
      cfg.horario_texto     = cfg.horario_texto     || process.env.CLINIC_HOURS || 'Lunes a Viernes de 8:00 AM a 4:00 PM';
      cfg.bot_nombre        = cfg.bot_nombre        || process.env.BOT_NAME || 'Asistente Dra. Corona';
      return cfg;
    })()
  };
  res.json(data);
});

module.exports = router;
