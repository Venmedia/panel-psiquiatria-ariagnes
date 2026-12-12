'use strict';
require('dotenv').config();
const express = require('express');
const cors    = require('cors');
const path    = require('path');
const db      = require('./db');
const { authMiddleware } = require('./routes/auth');

const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use('/uploads/recipes', authMiddleware, express.static(path.join(__dirname, '..', 'public', 'uploads', 'recipes')));
app.use('/uploads/informes', authMiddleware, express.static(path.join(__dirname, '..', 'public', 'uploads', 'informes')));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
});

// Rutas públicas y webhooks exentos
app.use('/api/auth', require('./routes/auth'));

// Middleware de autenticación global para /api/*
app.use('/api', (req, res, next) => {
  if (req.path === '/whatsapp/webhook' || req.path.startsWith('/whatsapp/webhook/')) return next();
  return authMiddleware(req, res, next);
});

// Rutas de Google
app.use('/', require('./routes/google').router);

// Validación de campos largos
const LONG_FIELDS = new Set([
  'imagen_data', 'indicaciones_data', 'data', 'recipe_base64',
  'recipe_imagen', 'procedimientos', 'bitacora', 'historial',
  'datos', 'indicaciones', 'medicamentos', 'antecedentes', 'notas_internas',
  'enfermedades_preexistentes', 'medicacion_actual', 'motivo', 'diagnostico',
  'plan_terapeutico', 'examen_mental', 'evolucion', 'descripcion', 'contenido', 'texto',
  'antecedentes_psiquiatricos', 'antecedentes_familiares', 'historia_farmacologica', 'respuesta'
]);
app.use('/api', (req, res, next) => {
  if ((req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') && req.body) {
    for (const [key, value] of Object.entries(req.body)) {
      if (typeof value === 'string') {
        if (LONG_FIELDS.has(key) || key.endsWith('_data') || key.endsWith('_base64') || key.endsWith('_imagen') || value.startsWith('data:image/')) {
          continue;
        }
        if (value.length > 50000) {
          return res.status(400).json({ error: 'Campo ' + key + ' demasiado largo (max 50000)' });
        }
      }
    }
  }
  next();
});

app.use('/api/sync',         require('./routes/sync'));
app.use('/api/config',       require('./routes/config'));
app.use('/api/faq',          require('./routes/faq'));
app.use('/api/pacientes',    require('./routes/pacientes'));
app.use('/api/agenda',       require('./routes/agenda'));
app.use('/api/citas',        require('./routes/citas'));
app.use('/api/visitas',      require('./routes/visitas'));
app.use('/api/whatsapp',     require('./routes/whatsapp'));
app.use('/api/agente_ia',    require('./routes/agente_ia').router);
app.use('/api/tratamientos', require('./routes/tratamientos'));
app.use('/api/presupuestos', require('./routes/presupuestos'));
app.use('/api/recipes',      require('./routes/recipes'));
app.use('/api/informes',     require('./routes/informes'));
app.use('/api/recordatorios', require('./routes/recordatorios'));
app.use('/api/doctores',     require('./routes/doctores'));
app.use('/api/reportes',     require('./routes/reportes'));
app.use('/api/sistema',      require('./routes/sync_global').router);

app.get('/api/status', (req, res) => {
  const clinicName = process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas';
  res.json({
    ok: true,
    version: '1.0.0',
    clinica: clinicName,
    especialista: 'Dra. Ariagnes Corona',
    db: 'SQLite WAL',
    whatsapp: process.env.EVOLUTION_BASE_URL || 'no configurado',
    ts: new Date().toISOString()
  });
});

app.use((err, req, res, next) => {
  console.error('Error no capturado:', err.message);
  res.status(err.status || 500).json({ error: err.message || 'Error interno' });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

const PORT = process.env.PORT || 6548;
const CLINIC_NAME = process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas — Dra. Ariagnes Corona';

app.listen(PORT, () => {
  console.log(`\n✅ ${CLINIC_NAME} corriendo en http://localhost:${PORT}`);
  console.log(`📊 Base de datos: ${db.name}`);
  console.log(`📱 Evolution API: ${process.env.EVOLUTION_BASE_URL || '(no configurado)'}\n`);

  try {
    const { iniciarScheduler } = require('./routes/recordatorios');
    if (typeof iniciarScheduler === 'function') {
      iniciarScheduler();
      console.log('⏰ Scheduler de recordatorios iniciado (cada 5 min)');
    }
  } catch(e) {}

  // Watchdog WhatsApp (solo si está configurado EVOLUTION_API_KEY)
  const WA_BASE = () => process.env.EVOLUTION_BASE_URL || 'http://127.0.0.1:8095';
  const WA_KEY  = () => process.env.EVOLUTION_API_KEY  || '';
  const WA_INST = () => process.env.EVOLUTION_INSTANCE  || 'psiquiatria_ariagnes';

  let waFallos = 0;
  async function watchdogWhatsApp() {
    if (!WA_KEY()) return;
    try {
      const r = await fetch(`${WA_BASE()}/instance/connectionState/${WA_INST()}`, {
        headers: { apikey: WA_KEY() }, signal: AbortSignal.timeout(4000)
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const estado = d?.instance?.state || d?.state || 'close';
      if (estado === 'open') {
        waFallos = 0;
      } else {
        waFallos++;
        if (waFallos >= 2) {
          await fetch(`${WA_BASE()}/instance/connect/${WA_INST()}`, {
            headers: { apikey: WA_KEY() }, signal: AbortSignal.timeout(10000)
          }).catch(() => {});
        }
      }
    } catch(e) {
      waFallos++;
    }
  }
  setTimeout(watchdogWhatsApp, 60000);
  setInterval(watchdogWhatsApp, 3 * 60 * 1000);

  try {
    const { sincronizarTodoElSistema } = require('./routes/sync_global');
    if (typeof sincronizarTodoElSistema === 'function') {
      setTimeout(() => sincronizarTodoElSistema().catch(() => {}), 20000);
      setInterval(() => sincronizarTodoElSistema().catch(() => {}), 15 * 60 * 1000);
    }
  } catch(e) {}
});
