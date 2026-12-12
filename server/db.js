'use strict';
// Node.js v24 trae sqlite nativo — sin instalar dependencias C++
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs   = require('fs');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const DB_PATH = process.env.DB_PATH || path.join(dataDir, process.env.DB_NAME ? `${process.env.DB_NAME}.db` : 'psiquiatria_ariagnes.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`PRAGMA journal_mode = WAL`);
db.exec(`PRAGMA foreign_keys = ON`);
db.exec(`PRAGMA busy_timeout = 5000`);

// ═══════════════════════════════════════════════════════════
//  ESQUEMA PRINCIPAL — GESTIÓN DE CONSULTAS PSIQUIÁTRICAS
// ═══════════════════════════════════════════════════════════
db.exec(`
  CREATE TABLE IF NOT EXISTS pacientes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre      TEXT NOT NULL,
    apellido    TEXT NOT NULL,
    cedula      TEXT UNIQUE NOT NULL,
    edad        INTEGER,
    telefono    TEXT,
    doc_id      TEXT DEFAULT 'ac',
    tipo        TEXT DEFAULT 'Nuevo',
    alergias    TEXT DEFAULT 'Ninguna conocida',
    antecedentes TEXT,
    drive_folder_id TEXT,
    drive_url   TEXT,
    created_at  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS citas (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id     INTEGER NOT NULL REFERENCES pacientes(id),
    fecha           TEXT NOT NULL,
    hora            TEXT NOT NULL,
    tratamiento_id  TEXT NOT NULL,
    doc_id          TEXT NOT NULL DEFAULT 'ac',
    estado          TEXT DEFAULT 'pendiente',
    nota            TEXT,
    created_at      TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS cupos_temporales (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha           TEXT NOT NULL,
    hora            TEXT NOT NULL,
    doc_id          TEXT NOT NULL DEFAULT 'ac',
    telefono        TEXT,
    expira_at       TEXT NOT NULL,
    created_at      TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS urgencias (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id     INTEGER REFERENCES pacientes(id),
    telefono        TEXT NOT NULL,
    descripcion     TEXT,
    texto_original  TEXT,
    estado          TEXT DEFAULT 'pendiente',
    atendido        INTEGER DEFAULT 0,
    created_at      TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS visitas (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id      INTEGER NOT NULL REFERENCES pacientes(id),
    cita_id          INTEGER REFERENCES citas(id),
    fecha            TEXT NOT NULL,
    hora             TEXT,
    doc_id           TEXT DEFAULT 'ac',
    tratamiento      TEXT,
    duracion         INTEGER DEFAULT 45,
    motivo           TEXT,
    diagnostico      TEXT,
    bitacora         TEXT,
    indicaciones     TEXT,
    examen_mental    TEXT DEFAULT '{}',
    plan_terapeutico TEXT,
    nivel_riesgo     TEXT DEFAULT 'Bajo / Sin riesgo',
    escalas_resumen  TEXT,
    costo            REAL DEFAULT 0,
    abono            REAL DEFAULT 0,
    prox_control     TEXT,
    created_at       TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS procedimientos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    visita_id   INTEGER NOT NULL REFERENCES visitas(id),
    pieza       TEXT,
    superficies TEXT,
    tratamiento TEXT,
    estado      TEXT DEFAULT 'Realizado',
    minutos     INTEGER DEFAULT 0,
    costo       REAL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS escalas_psicometricas (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id     INTEGER NOT NULL REFERENCES pacientes(id),
    visita_id       INTEGER REFERENCES visitas(id),
    escala          TEXT NOT NULL,
    puntaje         INTEGER NOT NULL DEFAULT 0,
    severidad       TEXT,
    respuestas_json TEXT DEFAULT '[]',
    fecha           TEXT NOT NULL,
    observaciones   TEXT,
    created_at      TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS visita_adjuntos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    visita_id   INTEGER REFERENCES visitas(id),
    paciente_id INTEGER NOT NULL REFERENCES pacientes(id),
    nombre      TEXT,
    descripcion TEXT,
    tipo        TEXT,
    url         TEXT,
    data        TEXT,
    fecha       TEXT,
    origen      TEXT DEFAULT 'visita',
    created_at  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tratamientos (
    id        TEXT PRIMARY KEY,
    nombre    TEXT NOT NULL,
    categoria TEXT,
    minutos   INTEGER DEFAULT 45,
    buffer    INTEGER DEFAULT 10,
    sesiones  INTEGER DEFAULT 1,
    precio    REAL DEFAULT 0,
    marca_odo TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS mensajes_wa (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id INTEGER REFERENCES pacientes(id),
    telefono    TEXT,
    direccion   TEXT,
    texto       TEXT,
    created_at  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS recipes (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id      INTEGER REFERENCES pacientes(id),
    visita_id        INTEGER REFERENCES visitas(id),
    doctor_id        TEXT DEFAULT 'ac',
    medicamentos     TEXT NOT NULL,
    indicaciones     TEXT,
    fecha            TEXT NOT NULL,
    imagen_url       TEXT,
    indicaciones_url TEXT,
    pdf_url          TEXT,
    enviado_wa       INTEGER DEFAULT 0,
    created_at       TEXT DEFAULT (datetime('now')),
    paciente_nombre  TEXT,
    paciente_cedula  TEXT,
    telefono         TEXT
  );

  CREATE TABLE IF NOT EXISTS informes_medicos (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id         INTEGER REFERENCES pacientes(id),
    visita_id           INTEGER REFERENCES visitas(id),
    doctor_id           TEXT DEFAULT 'ac',
    tipo_informe        TEXT DEFAULT 'escolar',
    fecha               TEXT NOT NULL,
    paciente_nombre     TEXT,
    paciente_cedula     TEXT,
    fecha_nacimiento    TEXT,
    edad_texto          TEXT,
    telefono            TEXT,
    representante       TEXT,
    grado_escolar       TEXT,
    dirigido_a          TEXT,
    institucion_destino TEXT,
    motivo              TEXT,
    antecedentes        TEXT,
    examen_mental       TEXT,
    codigo_cie10        TEXT,
    diagnostico         TEXT,
    tratamiento_actual  TEXT,
    incluir_tratamiento INTEGER DEFAULT 1,
    conclusiones        TEXT,
    recomendaciones     TEXT,
    vigencia            TEXT,
    pdf_url             TEXT,
    html_url            TEXT,
    drive_file_id       TEXT,
    drive_url           TEXT,
    enviado_wa          INTEGER DEFAULT 0,
    created_at          TEXT DEFAULT (datetime('now')),
    updated_at          TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_informes_paciente ON informes_medicos(paciente_id, fecha DESC);

  CREATE TABLE IF NOT EXISTS contactos_wa (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    jid             TEXT UNIQUE NOT NULL,
    telefono        TEXT NOT NULL,
    push_name       TEXT,
    name            TEXT,
    profile_pic_url TEXT,
    updated_at      TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS configuracion (
    clave       TEXT PRIMARY KEY,
    valor       TEXT,
    updated_at  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS respuestas_automaticas (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    clave          TEXT UNIQUE NOT NULL,
    titulo         TEXT NOT NULL,
    palabras_clave TEXT NOT NULL,
    respuesta      TEXT NOT NULL,
    prioridad      INTEGER DEFAULT 10,
    activo         INTEGER DEFAULT 1,
    usos           INTEGER DEFAULT 0,
    created_at     TEXT DEFAULT (datetime('now')),
    updated_at     TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS presupuestos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    paciente_id INTEGER REFERENCES pacientes(id),
    items       TEXT,
    total       REAL DEFAULT 0,
    created_at  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS recordatorios (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    cita_id     INTEGER REFERENCES citas(id),
    telefono    TEXT,
    mensaje     TEXT,
    estado      TEXT DEFAULT 'enviado',
    message_id  TEXT,
    delivered_at TEXT,
    read_at     TEXT,
    created_at  TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS auditoria_clinica (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    entidad     TEXT NOT NULL,
    entidad_id  TEXT,
    accion      TEXT NOT NULL,
    paciente_id INTEGER REFERENCES pacientes(id),
    actor       TEXT,
    ip          TEXT,
    user_agent  TEXT,
    antes       TEXT,
    despues     TEXT,
    detalle     TEXT,
    created_at  TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_auditoria_paciente ON auditoria_clinica(paciente_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_auditoria_entidad ON auditoria_clinica(entidad, entidad_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS usuarios (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre        TEXT NOT NULL,
    correo        TEXT,
    usuario       TEXT UNIQUE,
    password_hash TEXT,
    doctor_id     TEXT,
    activo        INTEGER DEFAULT 1,
    created_at    TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS doctores (
    id                   TEXT PRIMARY KEY,
    nombre               TEXT NOT NULL,
    nombre_corto         TEXT NOT NULL,
    especialidad         TEXT DEFAULT 'Médico Psiquiatra',
    color                TEXT DEFAULT '#7c6cff',
    telefono             TEXT,
    correo               TEXT,
    colegio_odontologico TEXT,
    rif                  TEXT,
    activo               INTEGER DEFAULT 1,
    created_at           TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS chat_sesiones_bot (
    telefono              TEXT PRIMARY KEY,
    bienvenida_enviada_at TEXT,
    ultimo_menu_at        TEXT,
    modo_ia               INTEGER DEFAULT 0,
    updated_at            TEXT DEFAULT (datetime('now'))
  );
`);

// Migraciones seguras para instalaciones previas
const pacMigrations = [
  `ALTER TABLE pacientes ADD COLUMN fecha_nacimiento TEXT`,
  `ALTER TABLE pacientes ADD COLUMN correo TEXT`,
  `ALTER TABLE pacientes ADD COLUMN direccion TEXT`,
  `ALTER TABLE pacientes ADD COLUMN ocupacion TEXT`,
  `ALTER TABLE pacientes ADD COLUMN enfermedades_preexistentes TEXT DEFAULT 'Ninguna'`,
  `ALTER TABLE pacientes ADD COLUMN medicacion_actual TEXT DEFAULT 'Ninguna'`,
  `ALTER TABLE pacientes ADD COLUMN cirugias_previas TEXT DEFAULT 'Ninguna'`,
  `ALTER TABLE pacientes ADD COLUMN habitos TEXT DEFAULT 'Ninguno'`,
  `ALTER TABLE pacientes ADD COLUMN motivo_consulta_inicial TEXT`,
  `ALTER TABLE pacientes ADD COLUMN notas_internas TEXT`,
  `ALTER TABLE pacientes ADD COLUMN google_contact_id TEXT`,
  `ALTER TABLE pacientes ADD COLUMN antecedentes_psiquiatricos TEXT DEFAULT 'Ninguno referido'`,
  `ALTER TABLE pacientes ADD COLUMN antecedentes_familiares TEXT DEFAULT 'Ninguno referido'`,
  `ALTER TABLE pacientes ADD COLUMN historia_farmacologica TEXT DEFAULT 'Sin psicofármacos previos'`,
  `ALTER TABLE pacientes ADD COLUMN red_apoyo TEXT`,
  `ALTER TABLE pacientes ADD COLUMN contacto_emergencia TEXT`,
  `ALTER TABLE visitas ADD COLUMN examen_mental TEXT DEFAULT '{}'`,
  `ALTER TABLE visitas ADD COLUMN plan_terapeutico TEXT`,
  `ALTER TABLE visitas ADD COLUMN nivel_riesgo TEXT DEFAULT 'Bajo / Sin riesgo'`,
  `ALTER TABLE visitas ADD COLUMN escalas_resumen TEXT`,
  `ALTER TABLE urgencias ADD COLUMN paciente_id INTEGER`,
  `ALTER TABLE urgencias ADD COLUMN descripcion TEXT`,
  `ALTER TABLE urgencias ADD COLUMN estado TEXT DEFAULT 'pendiente'`,
  `ALTER TABLE citas ADD COLUMN google_event_id TEXT`,
  `ALTER TABLE citas ADD COLUMN confirmacion_estado TEXT DEFAULT 'no_enviada'`,
  `ALTER TABLE citas ADD COLUMN confirmacion_enviada_at TEXT`,
  `ALTER TABLE citas ADD COLUMN confirmacion_entregada_at TEXT`,
  `ALTER TABLE citas ADD COLUMN confirmacion_leida_at TEXT`,
  `ALTER TABLE citas ADD COLUMN confirmacion_confirmada_at TEXT`,
  `ALTER TABLE citas ADD COLUMN confirmacion_fuente TEXT`,
  `ALTER TABLE citas ADD COLUMN confirmacion_msg_id TEXT`
];
for (const sql of pacMigrations) {
  try { db.exec(sql); } catch(e) {}
}

// Seed inicial de usuarios
try {
  const countU = db.prepare(`SELECT COUNT(*) as c FROM usuarios`).get();
  if (!countU || countU.c === 0) {
    const crypto = require('crypto');
    const hashPwd = p => crypto.createHash('sha256').update(p).digest('hex');
    const adminUser = process.env.PANEL_USER || 'admin';
    const adminPass = process.env.PANEL_PASSWORD || 'psiquiatria2026';
    const docName = process.env.DOCTOR_1_NAME || 'Dra. Ariagnes Corona';
    db.prepare(`INSERT INTO usuarios (nombre, correo, usuario, password_hash, doctor_id, activo) VALUES (?, ?, ?, ?, ?, 1)`)
      .run(docName, 'consulta@ariagnescorona.com', adminUser, hashPwd(adminPass), 'ac');
  }
} catch(e) {
  console.error('[db] Error inicializando usuarios:', e.message);
}

// Seed de especialista única: Dra. Ariagnes Corona
try {
  const countD = db.prepare(`SELECT COUNT(*) as c FROM doctores`).get();
  if (!countD || countD.c === 0) {
    const docId    = (process.env.DOCTOR_1_ID || 'ac').toLowerCase().trim();
    const docName  = (process.env.DOCTOR_1_NAME || 'Dra. Ariagnes Corona').trim();
    const docShort = (process.env.DOCTOR_1_SHORT || 'Dra. Ariagnes Corona').trim();
    const docEsp   = (process.env.DOCTOR_1_SPECIALTY || 'Médico Psiquiatra').trim();
    const docColor = process.env.DOCTOR_1_COLOR || '#7c6cff';
    const docTel   = process.env.DOCTOR_1_PHONE || '';
    const docRif   = process.env.DOCTOR_1_RIF || '';
    const docCol   = process.env.DOCTOR_1_COLEGIO || '';
    db.prepare(`INSERT INTO doctores (id, nombre, nombre_corto, especialidad, color, telefono, colegio_odontologico, rif, activo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(docId, docName, docShort, docEsp, docColor, docTel, docCol, docRif);
  }
} catch(e) {
  console.error('[db] Error inicializando doctora:', e.message);
}

// ═══════════════════════════════════════════════════════════
//  HELPERS — compatibilidad con API de better-sqlite3
// ═══════════════════════════════════════════════════════════
db.name = DB_PATH;

const _orig_prepare = db.prepare.bind(db);
db.prepare = function(sql) {
  const stmt = _orig_prepare(sql);
  return {
    get:     (...p) => stmt.get(...p) ?? null,
    all:     (...p) => stmt.all(...p),
    run:     (...p) => stmt.run(...p),
    iterate: (...p) => stmt.iterate(...p)
  };
};

db.transaction = function(fn) {
  return function(...args) {
    db.exec('BEGIN');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch(e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
};

// ═══════════════════════════════════════════════════════════
//  SEED DE TIPOS DE CONSULTA PSIQUIÁTRICA Y FAQ SIN IA
// ═══════════════════════════════════════════════════════════
const seed = db.transaction(() => {
  const countTrats = db.prepare('SELECT COUNT(*) as n FROM tratamientos').get();
  if (!countTrats || countTrats.n === 0) {
    const trats = [
      ['p01', 'Primera Consulta Psiquiátrica (Evaluación Inicial)', 'Evaluación', 60, 10, 1, 50, ''],
      ['p02', 'Consulta de Control y Seguimiento Farmacológico', 'Seguimiento', 45, 10, 1, 40, ''],
      ['p03', 'Psicoterapia Individual', 'Psicoterapia', 50, 10, 1, 40, ''],
      ['p04', 'Teleconsulta Psiquiátrica (Online)', 'Telepsiquiatría', 45, 10, 1, 40, ''],
      ['p05', 'Evaluación e Informe Psiquiátrico', 'Informes', 60, 10, 1, 60, ''],
      ['p06', 'Intervención en Crisis / Urgencia Psiquiátrica', 'Urgencia', 45, 10, 1, 50, ''],
      ['p07', 'Renovación de Récipe y Ajuste Breve', 'Farmacología', 20, 5, 1, 20, '']
    ];
    const insT = db.prepare(`INSERT OR IGNORE INTO tratamientos VALUES (?,?,?,?,?,?,?,?)`);
    trats.forEach(r => insT.run(...r));
  }

  const countFaq = db.prepare('SELECT COUNT(*) as n FROM respuestas_automaticas').get();
  if (!countFaq || countFaq.n === 0) {
    const faqs = [
      [
        'ubicacion',
        'Ubicación del Consultorio',
        'ubicacion, donde quedan, donde esta ubicado, direccion, consultorio, sede, mapa, como llegar, donde atiende',
        '📍 *Ubicación del Consultorio*\nLa *{doctora}* atiende en:\n{clinica_direccion} ({clinica_ciudad}).\n\nSi deseas agendar una consulta, indícame qué día y hora prefieres.',
        10
      ],
      [
        'horario',
        'Horario de Atención',
        'horario, hora atienden, dias atienden, cuando atienden, abierto, sabados, domingos, que dias',
        '🕒 *Horario de Atención*\nAtendemos en horario de *{horario}*.\n\nSi quieres reservar tu cita, escribe la última opción del menú para consultar disponibilidad.',
        20
      ],
      [
        'costo',
        'Costo de la Consulta',
        'costo, precio, cuanto cuesta, valor, tarifa, honorarios, cuanto vale, consulta, precios',
        '💳 *Honorarios de Consulta — {doctora}*\nEl valor referencial de la consulta psiquiátrica es de *{moneda}{costo_consulta}* (Primera consulta o control según evaluación).\n\n¿Deseas consultar disponibilidad de horarios para agendar?',
        30
      ],
      [
        'pagos',
        'Métodos de Pago',
        'pago, pagar, transferencia, pago movil, zelle, efectivo, divisas, binance, metodos de pago, formas de pago',
        '🏦 *Métodos de Pago*\nAceptamos pago móvil, transferencia bancaria, divisas en efectivo y pagos electrónicos coordinados al confirmar tu cita.\n\nSi ya tienes fecha elegida, selecciona la opción de reserva para agendar.',
        40
      ],
      [
        'modalidad',
        'Modalidad Presencial y Teleconsulta',
        'online, virtual, videollamada, teleconsulta, a distancia, presencial, por zoom, por meet',
        '💻 *Modalidad de Atención*\nLa *{doctora}* ofrece consultas *presenciales* en el consultorio y también *teleconsulta online* para pacientes dentro y fuera de la ciudad.\n\n¿Cuál modalidad prefieres para tu cita?',
        50
      ]
    ];
    const insF = db.prepare(`INSERT OR IGNORE INTO respuestas_automaticas (clave, titulo, palabras_clave, respuesta, prioridad, activo) VALUES (?, ?, ?, ?, ?, 1)`);
    faqs.forEach(f => insF.run(...f));
  }

  if (process.env.SEED_SAMPLE_DATA !== 'true') {
    return;
  }

  const countPac = db.prepare('SELECT COUNT(*) as n FROM pacientes').get();
  if (countPac && countPac.n > 0) return;

  console.log('🌱 Cargando datos demo psiquiátricos...');
  const pacs = [
    ['Lucía', 'Fernández', 'V-21445012', 32, '+58 414 555 0101', 'ac', 'Recurrente', 'Ninguna conocida', 'Trastorno de ansiedad generalizada en seguimiento.'],
    ['Mateo', 'Velásquez', 'V-19334210', 41, '+58 424 555 0202', 'ac', 'Nuevo', 'Sulfas', 'Episodio depresivo moderado. Primera evaluación.']
  ];
  const insP = db.prepare(`INSERT INTO pacientes (nombre,apellido,cedula,edad,telefono,doc_id,tipo,alergias,antecedentes) VALUES (?,?,?,?,?,?,?,?,?)`);
  pacs.forEach(p => insP.run(...p));
});

seed();

module.exports = db;
