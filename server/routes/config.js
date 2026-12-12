'use strict';
const router = require('express').Router();
const db     = require('../db');
const fs     = require('fs');
const { getHorarioBot, normalizarHorarioBot, generarResumenHorarioBot } = require('../services/horario_bot');
const { normalizarTelefonoWhatsApp } = require('../services/pacienteService');

const DEFAULT_PROMPT = `Eres el asistente virtual del consultorio "Gestión de Consultas Psiquiátricas" de la Dra. Ariagnes Corona (Médico Psiquiatra). Escribes en español empático, respetuoso, cálido, breve y confidencial. Nunca emites diagnósticos médicos ni recomiendas o cambias dosis de medicamentos por chat.

ATENCIÓN Y DISPONIBILIDAD DEL BOT (24/7)
- Especialista única: Dra. Ariagnes Corona (Médico Psiquiatra).
- El asistente virtual está activo 24/7 todos los días para responder preguntas frecuentes y agendar citas de consulta (presencial o teleconsulta).
- Verifica siempre la disponibilidad en agenda antes de confirmar una cita.`;

// GET /api/config
router.get('/', (req, res) => {
  const cfg = db.prepare(`SELECT clave, valor FROM configuracion`).all();
  const result = {};
  for (const row of cfg) {
    if (!['google_tokens', 'gemini_key', 'evolution_key'].includes(row.clave)) {
      result[row.clave] = row.valor;
    }
  }

  result.clinica_nombre    = result.clinica_nombre    || process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas';
  result.clinica_subtitulo = result.clinica_subtitulo || process.env.CLINIC_SUBTITLE || 'Dra. Ariagnes Corona · Médico Psiquiatra';
  result.clinica_ciudad    = result.clinica_ciudad    || process.env.CLINIC_CITY || 'Maturín';
  result.clinica_direccion = result.clinica_direccion || process.env.CLINIC_ADDRESS || '';
  result.clinica_telefono  = result.clinica_telefono  || process.env.CLINIC_PHONE || '';
  result.clinica_moneda    = result.clinica_moneda    || process.env.CLINIC_CURRENCY || '$';
  result.costo_consulta    = result.costo_consulta    || process.env.CONSULTATION_COST || '40';
  const horarioBot = getHorarioBot();
  const resumenBot = generarResumenHorarioBot(horarioBot);
  result.horario_bot              = JSON.stringify(horarioBot);
  result.horario_bot_resumen      = resumenBot;
  result.bot_restringir_horario   = 'true';
  result.horario_texto            = (!result.horario_texto || /atenci[oó]n 24\/7/i.test(result.horario_texto)) ? resumenBot : result.horario_texto;
  result.bot_nombre          = result.bot_nombre        || process.env.BOT_NAME || 'Asistente Dra. Corona';
  if (result.mensaje_bienvenida_intro === undefined) result.mensaje_bienvenida_intro = '';
  if (result.mensaje_bienvenida_plantilla === undefined) result.mensaje_bienvenida_plantilla = '';

  if (!result.system_prompt) result.system_prompt = DEFAULT_PROMPT;
  if (!result.clinic_wa) result.clinic_wa = process.env.CLINIC_WA || '';
  if (result.secretaria_wa === undefined) result.secretaria_wa = process.env.SECRETARIA_WA || '';
  if (!result.groq_model) result.groq_model = 'openai/gpt-oss-120b';
  if (!result.freellmapi_url) result.freellmapi_url = process.env.FREELLMAPI_URL || 'http://127.0.0.1:3001/v1';
  if (!result.gemini_temp) result.gemini_temp = '0.3';
  if (!result.gemini_max_tokens) result.gemini_max_tokens = '450';
  if (!result.pause_min) result.pause_min = '60';
  if (!result.tpl_24h) result.tpl_24h = `Hola {nombre} 👋 Te recordamos tu consulta psiquiátrica mañana {fecha} a las {hora} con {doctor} (${result.clinica_nombre}). Responde 1 para confirmar o 2 para reagendar.`;
  if (!result.tpl_2h) result.tpl_2h = `{nombre}, te esperamos hoy a las {hora} con {doctor}. Dirección: {direccion}`;
  if (!result.tpl_off) result.tpl_off = `Nuestro asistente virtual está disponible 24/7 para responder tus dudas y ayudarte a agendar tu consulta.`;

  result.groq_key       = result.groq_key ? '****' : '';
  result.freellmapi_key = result.freellmapi_key ? '****' : '';
  delete result.llmapi_key;
  delete result.cerebras_key;
  delete result.gemini_ai_key;
  delete result.openrouter_key;

  res.json(result);
});

// GET /api/config/db-status
router.get('/db-status', (req, res) => {
  try {
    const check = db.prepare('PRAGMA quick_check;').get();
    const isHealthy = check && (check.quick_check === 'ok' || Object.values(check)[0] === 'ok');
    const dbPath = db.name;
    const stats = fs.statSync(dbPath);
    const sizeKB = (stats.size / 1024).toFixed(1) + ' KB';
    const d = new Date(stats.mtime);
    const lastModified = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`;

    res.json({
      ok: isHealthy,
      health: isHealthy ? 'Sana (Integridad OK)' : 'Error de integridad',
      size: sizeKB,
      lastBackup: lastModified,
      mode: 'SQLite WAL'
    });
  } catch(e) {
    res.json({ ok: false, health: 'Error leyendo BD', error: e.message });
  }
});

// POST /api/config
router.post('/', (req, res) => {
  const items = req.body;
  const stmt = db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES (?, ?)`);
  const { registrarAuditoria } = require('../services/audit_service');
  const KEYS_PROTEGIDAS = ['groq_key', 'freellmapi_key'];

  const keysToUpdate = Object.keys(items || {});
  const antes = {};
  for (const k of keysToUpdate) {
    const row = db.prepare(`SELECT valor FROM configuracion WHERE clave=?`).get(k);
    if (row) antes[k] = row.valor;
  }

  db.transaction(() => {
    for (const [key, val] of Object.entries(items)) {
      if (val !== undefined && val !== null) {
        if (KEYS_PROTEGIDAS.includes(key) && (String(val).includes('*') || String(val).length < 8)) {
          continue;
        }
        if (key === 'horario_bot') {
          const norm = normalizarHorarioBot(val);
          stmt.run('horario_bot', JSON.stringify(norm));
          continue;
        }
        if (key === 'secretaria_wa') {
          const limpio = String(val || '').trim();
          const normTel = limpio ? normalizarTelefonoWhatsApp(limpio) : '';
          stmt.run('secretaria_wa', normTel);
          continue;
        }
        stmt.run(key, String(val));
      }
    }
  })();

  const despues = {};
  for (const k of keysToUpdate) {
    const row = db.prepare(`SELECT valor FROM configuracion WHERE clave=?`).get(k);
    if (row) despues[k] = row.valor;
  }

  registrarAuditoria(req, {
    entidad: 'configuracion',
    entidad_id: 'sistema',
    accion: 'actualizar',
    antes,
    despues,
    detalle: `Configuraciones actualizadas: ${keysToUpdate.join(', ')}`
  });

  res.json({ ok: true });
});

// POST /api/config/reset-pruebas — Punto de restauración (Opción 2): limpia solo datos operativos/prueba, conserva FAQ, Bienvenida, Horarios y Config
router.post('/reset-pruebas', (req, res) => {
  const pathMod = require('path');
  try {
    const dbPath = db.name;
    const backupDir = pathMod.join(pathMod.dirname(dbPath), 'backups');
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch(e) {}
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const backupFile = pathMod.join(backupDir, `pre-reset-${stamp}.db`);
    try { fs.copyFileSync(dbPath, backupFile); } catch(e) {}

    // Tablas hijas primero para respetar llaves foráneas
    const tablasLimpiar = [
      'procedimientos',
      'visita_adjuntos',
      'escalas_psicometricas',
      'recipes',
      'recordatorios',
      'presupuestos',
      'auditoria_clinica',
      'mensajes_wa',
      'urgencias',
      'visitas',
      'citas',
      'pacientes',
      'cupos_temporales',
      'contactos_wa',
      'agenda_contactos',
      'mensajes_wa_evo',
      'jid_lid_map',
      'chat_sesiones_bot',
      'chat_control'
    ];

    const eliminados = {};
    db.transaction(() => {
      for (const tbl of tablasLimpiar) {
        try {
          const info = db.prepare(`DELETE FROM ${tbl}`).run();
          eliminados[tbl] = info?.changes ?? 0;
        } catch(e) {}
      }
      try { db.prepare(`UPDATE respuestas_automaticas SET usos = 0`).run(); } catch(e) {}
      for (const tbl of tablasLimpiar) {
        try { db.prepare(`DELETE FROM sqlite_sequence WHERE name = ?`).run(tbl); } catch(e) {}
      }
    })();

    // Limpiar archivos temporales locales de respaldos/récipes de prueba
    const cleanDirs = [
      pathMod.join(pathMod.dirname(dbPath), 'respaldo'),
      pathMod.join(__dirname, '..', '..', 'public', 'uploads', 'recipes')
    ];
    for (const dir of cleanDirs) {
      try {
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
          if (dir.includes('uploads')) fs.mkdirSync(dir, { recursive: true });
        }
      } catch(e) {}
    }

    res.json({
      ok: true,
      backup: pathMod.basename(backupFile),
      eliminados,
      mensaje: 'Datos de prueba eliminados. Configuración, horarios, bienvenida y FAQ intactos.'
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = router;
