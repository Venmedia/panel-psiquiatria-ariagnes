'use strict';
const router = require('express').Router();
const db     = require('../db');
const { enviarMensaje, extraerMsgIdRespuesta, notificarSecretariaWhatsApp, notificarEventoCitaSecretaria } = require('../services/whatsappService');
const { buscarPacientePorTelefono, normalizarTelefono, normalizarTelefonoWhatsApp, identificarContactoCompleto } = require('../services/pacienteService');
const { getChatControl, setChatControl } = require('../services/chatControlService');
const { generarResumenHorarioBot, obtenerTurnosBotParaFecha, formatearHora12 } = require('../services/horario_bot');
const {
  buscarRespuestaAutomatica,
  construirMensajeBienvenida,
  resolverOpcionNumerica,
  esSaludoOInicioMenu,
  esSolicitudReservaIA,
  esEmergenciaPsiquiatrica,
  obtenerOpcionesMenuBienvenida
} = require('./faq');

function getCfg(clave, def) {
  const r = db.prepare(`SELECT valor FROM configuracion WHERE clave=?`).get(clave);
  return r ? r.valor : def;
}

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agenda_contactos (
      telefono   TEXT PRIMARY KEY,
      paciente_id INTEGER,
      nombre     TEXT NOT NULL,
      apellido   TEXT,
      origen     TEXT DEFAULT 'agenda_cita',
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
} catch(e) {}

function guardarAgendaContacto({ telefono, paciente_id, nombre, apellido, origen = 'agenda_cita' }) {
  const tel = normalizarTelefono ? normalizarTelefono(telefono) : String(telefono || '').replace(/\D/g, '');
  const nom = String(nombre || '').trim();
  if (!tel || !nom) return null;
  db.prepare(`
    INSERT INTO agenda_contactos (telefono, paciente_id, nombre, apellido, origen, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(telefono) DO UPDATE SET
      paciente_id=COALESCE(excluded.paciente_id, agenda_contactos.paciente_id),
      nombre=excluded.nombre,
      apellido=excluded.apellido,
      origen=excluded.origen,
      updated_at=datetime('now')
  `).run(tel, paciente_id || null, nom, apellido || '', origen);
  const jid = `${tel}@s.whatsapp.net`;
  const fullName = `${nom} ${apellido || ''}`.trim();
  try {
    const existsWA = db.prepare(`SELECT id FROM contactos_wa WHERE jid=? OR telefono LIKE ? LIMIT 1`).get(jid, '%' + tel.slice(-10));
    if (existsWA) {
      db.prepare(`UPDATE contactos_wa SET telefono=?, push_name=?, name=COALESCE(name, ?), updated_at=datetime('now') WHERE id=?`)
        .run(tel, fullName, fullName, existsWA.id);
    } else {
      db.prepare(`INSERT INTO contactos_wa (jid, telefono, push_name, name) VALUES (?,?,?,?)`).run(jid, tel, fullName, fullName);
    }
  } catch(e) {}
  return { telefono: tel, nombre: fullName };
}

function confirmarCitaPendientePorTelefono(telefono, fuente = 'whatsapp') {
  const tel = normalizarTelefono ? normalizarTelefono(telefono) : String(telefono || '').replace(/\D/g, '');
  if (!tel) return null;
  const cita = db.prepare(`
    SELECT c.*
    FROM citas c
    JOIN pacientes p ON p.id=c.paciente_id
    WHERE p.telefono LIKE ?
      AND c.fecha >= date('now')
      AND c.estado='pendiente'
    ORDER BY c.fecha, c.hora
    LIMIT 1
  `).get('%' + tel.slice(-10));
  if (!cita) return null;
  const { marcarConfirmacionCita } = require('./citas');
  return marcarConfirmacionCita(cita.id, 'confirmada', fuente);
}

const MENSAJE_ESPERA = 'En este momento estamos atendiendo en consulta, le responderemos en breve.';
const COLA_PENDIENTES = new Map();

// ─────────────────────────────────────────────
// HERRAMIENTAS DEL AGENTE PSIQUIÁTRICO
// ─────────────────────────────────────────────
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'buscar_paciente',
      description: 'Busca un paciente en la base de datos por teléfono, nombre o cédula.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Teléfono, nombre completo o cédula del paciente' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'registrar_paciente',
      description: 'Registra un paciente nuevo cuando desea agendar cita y ya aportó nombre, apellido, cédula y fecha de nacimiento.',
      parameters: {
        type: 'object',
        properties: {
          nombre:           { type: 'string' },
          apellido:         { type: 'string' },
          cedula:           { type: 'string', description: 'Número de cédula (solo dígitos o formato V-XXXX)' },
          telefono:         { type: 'string' },
          fecha_nacimiento: { type: 'string', description: 'Fecha de nacimiento del paciente (DD/MM/AAAA o AAAA-MM-DD); la edad se calcula automáticamente' },
          correo:           { type: 'string' },
          doc_id:           { type: 'string', description: 'ID de la doctora (por defecto ac)' },
          motivo_consulta:  { type: 'string' }
        },
        required: ['nombre', 'apellido', 'cedula', 'fecha_nacimiento']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'ver_historia',
      description: 'Consulta resumen de citas previas y controles próximos del paciente (sin exponer notas clínicas privadas).',
      parameters: {
        type: 'object',
        properties: {
          paciente_id: { type: 'number' }
        },
        required: ['paciente_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'consultar_disponibilidad',
      description: 'Consulta horarios disponibles de la Dra. Ariagnes Corona en una fecha específica.',
      parameters: {
        type: 'object',
        properties: {
          fecha:  { type: 'string', description: 'Fecha YYYY-MM-DD o relativa ("mañana", "lunes", etc.)' },
          doc_id: { type: 'string', description: 'ID de la doctora (ac)', default: 'ac' }
        },
        required: ['fecha']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'reservar_cupo_temporal',
      description: 'Bloquea temporalmente un horario por 10 minutos mientras el paciente confirma sus datos.',
      parameters: {
        type: 'object',
        properties: {
          fecha:    { type: 'string' },
          hora:     { type: 'string' },
          doc_id:   { type: 'string', default: 'ac' },
          telefono: { type: 'string' }
        },
        required: ['fecha', 'hora', 'telefono']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'agendar_cita',
      description: 'Confirma y guarda definitivamente la cita con la Dra. Ariagnes Corona cuando el paciente haya confirmado el horario.',
      parameters: {
        type: 'object',
        properties: {
          paciente_id:    { type: 'number' },
          fecha:          { type: 'string', description: 'YYYY-MM-DD' },
          hora:           { type: 'string', description: 'HH:MM' },
          doc_id:         { type: 'string', default: 'ac' },
          tratamiento_id: { type: 'string', description: 'ID del tipo de consulta (ej: p01 primera vez, p02 control, p04 teleconsulta)' },
          nota:           { type: 'string', description: 'Motivo o modalidad (presencial / online)' }
        },
        required: ['paciente_id', 'fecha', 'hora']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'registrar_urgencia',
      description: 'Registra una crisis o urgencia psiquiátrica y alerta de inmediato a la Dra. Ariagnes Corona.',
      parameters: {
        type: 'object',
        properties: {
          telefono:    { type: 'string' },
          paciente_id: { type: 'number' },
          descripcion: { type: 'string', description: 'Descripción de la situación de crisis o urgencia' }
        },
        required: ['telefono', 'descripcion']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listar_tratamientos',
      description: 'Lista los tipos de consulta psiquiátrica disponibles, duraciones y tarifas referenciales.',
      parameters: { type: 'object', properties: {} }
    }
  },
  {
    type: 'function',
    function: {
      name: 'solicitar_cambio_cita',
      description: 'Registra y notifica a la secretaria cuando un paciente pide cambiar la fecha, cambiar el horario o cancelar una cita. El bot NO cancela ni reprograma citas por su cuenta; notifica a la secretaria para ajuste manual.',
      parameters: {
        type: 'object',
        properties: {
          paciente_id:    { type: 'number' },
          tipo_solicitud: { type: 'string', enum: ['cambio_horario', 'cambio_fecha', 'cancelacion'], description: 'Tipo de ajuste solicitado por el paciente' },
          detalle_cambio: { type: 'string', description: 'Descripción clara de la nueva fecha/hora o motivo solicitado por el paciente' }
        },
        required: ['tipo_solicitud', 'detalle_cambio']
      }
    }
  }
];

function calcularEdadDesdeISO(iso) {
  if (!iso) return null;
  const b = new Date(iso + 'T12:00:00');
  if (isNaN(b.getTime())) return null;
  const t = new Date();
  let age = t.getFullYear() - b.getFullYear();
  const m = t.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && t.getDate() < b.getDate())) age--;
  return age >= 0 ? age : null;
}

function resolverFechaRelativa(input) {
  if (!input) return null;
  const str = String(input).trim().toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  const hoyCaracasISO = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
  const baseDate = new Date(hoyCaracasISO + 'T12:00:00-04:00');
  const hoyDOW = baseDate.getDay();

  if (str.includes('hoy')) return hoyCaracasISO;
  if (str.includes('mañana') || str.includes('manana')) {
    return new Date(baseDate.getTime() + 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
  }
  const dias = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, miércoles: 3, jueves: 4, viernes: 5, sabado: 6, sábado: 6 };
  for (const [nom, targetDOW] of Object.entries(dias)) {
    if (str.includes(nom)) {
      let diff = (targetDOW - hoyDOW + 7) % 7;
      if (diff === 0) diff = 7;
      return new Date(baseDate.getTime() + diff * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
    }
  }
  return null;
}

function parsearFechaNacimiento(input) {
  if (!input) return { fecha_nacimiento: null, edad: null };
  const s = String(input).trim();
  if (/^\d{1,3}$/.test(s)) {
    const num = parseInt(s, 10);
    return (num >= 1 && num <= 110) ? { fecha_nacimiento: null, edad: num } : { fecha_nacimiento: null, edad: null };
  }
  const mIso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mIso) {
    const iso = `${mIso[1]}-${mIso[2].padStart(2,'0')}-${mIso[3].padStart(2,'0')}`;
    return { fecha_nacimiento: iso, edad: calcularEdadDesdeISO(iso) };
  }
  const mLat = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/);
  if (mLat) {
    const iso = `${mLat[3]}-${mLat[2].padStart(2,'0')}-${mLat[1].padStart(2,'0')}`;
    return { fecha_nacimiento: iso, edad: calcularEdadDesdeISO(iso) };
  }
  return { fecha_nacimiento: null, edad: null };
}

function validarDatosMinimosPaciente({ nombre, apellido, cedula, fecha_nacimiento }) {
  const faltantes = [];
  const nom = String(nombre || '').trim();
  const ape = String(apellido || '').trim();
  const cedRaw = String(cedula || '').trim();
  const cedDigits = cedRaw.replace(/[^\d]/g, '');
  const parsed = parsearFechaNacimiento(fecha_nacimiento);

  if (nom.length < 2) faltantes.push('nombre');
  if (ape.length < 2 || /^\(whatsapp\)$/i.test(ape)) faltantes.push('apellido');
  if (cedRaw.startsWith('SIN-CI-') || cedDigits.length < 5) faltantes.push('cédula');
  if (!parsed.fecha_nacimiento) faltantes.push('fecha de nacimiento');

  return {
    ok: faltantes.length === 0,
    faltantes,
    nombre: nom,
    apellido: ape,
    cedula: cedDigits,
    fecha_nacimiento: parsed.fecha_nacimiento,
    edad: parsed.edad
  };
}

function getDoctoraPrincipal() {
  return db.prepare(`SELECT id, nombre, nombre_corto, especialidad, telefono FROM doctores WHERE activo = 1 ORDER BY created_at ASC LIMIT 1`).get()
    || { id: 'ac', nombre: 'Dra. Ariagnes Corona', nombre_corto: 'Dra. Ariagnes Corona', especialidad: 'Médico Psiquiatra', telefono: '' };
}

async function ejecutarHerramienta(nombre, args, telefono) {
  const doctora = getDoctoraPrincipal();
  try {
    switch (nombre) {
      case 'buscar_paciente': {
        const rawQuery = (args.query || '').trim();
        if (!rawQuery || rawQuery.length < 2) return { encontrado: false, mensaje: 'Consulta muy corta.' };

        const digits = rawQuery.replace(/\D/g, '');
        let p = null;
        if (digits.length >= 7) {
          p = db.prepare(`SELECT id, nombre, apellido, cedula, telefono, edad, fecha_nacimiento, tipo, doc_id FROM pacientes WHERE telefono LIKE ? LIMIT 1`)
            .get('%' + digits.slice(-10) + '%');
        }
        if (!p && digits.length >= 5) {
          p = db.prepare(`SELECT id, nombre, apellido, cedula, telefono, edad, fecha_nacimiento, tipo, doc_id FROM pacientes WHERE cedula LIKE ? LIMIT 1`)
            .get('%' + digits + '%');
        }
        const alphaOnly = rawQuery.replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ ]/g, '').trim();
        if (!p && alphaOnly.length >= 3) {
          const qText = '%' + alphaOnly.replace(/\s+/g, '%') + '%';
          p = db.prepare(`SELECT id, nombre, apellido, cedula, telefono, edad, fecha_nacimiento, tipo, doc_id FROM pacientes WHERE (nombre||' '||apellido) LIKE ? OR (apellido||' '||nombre) LIKE ? LIMIT 1`)
            .get(qText, qText);
        }

        if (!p) return { encontrado: false, mensaje: 'Paciente no registrado aún.' };
        const edadDin = p.fecha_nacimiento ? calcularEdadDesdeISO(p.fecha_nacimiento) : p.edad;
        return {
          encontrado: true,
          es_paciente_registrado: true,
          paciente: { ...p, edad: edadDin },
          mensaje: `Paciente registrado: ${p.nombre} ${p.apellido}, CI ${p.cedula}.`
        };
      }

      case 'registrar_paciente': {
        const val = validarDatosMinimosPaciente(args);
        if (!val.ok) {
          return {
            ok: false,
            faltan_datos: val.faltantes,
            error: `No se pudo registrar ni agendar: faltan datos obligatorios del paciente (${val.faltantes.join(', ')}). Solicítalos primero al paciente.`
          };
        }
        const tel = args.telefono || telefono;
        const ced = val.cedula;
        const fechaNac = val.fecha_nacimiento;
        const edadCalculada = val.edad;
        const docId = args.doc_id || doctora.id;

        const existente = db.prepare(`SELECT id, drive_folder_id, drive_url FROM pacientes WHERE telefono LIKE ? OR cedula=? LIMIT 1`)
          .get('%' + String(tel).slice(-10), ced);

        let driveUrl = existente?.drive_url || null, driveId = existente?.drive_folder_id || null;
        if (!driveUrl) {
          try {
            const { crearCarpetaPaciente } = require('./google');
            const folder = await crearCarpetaPaciente(ced, `${val.nombre} ${val.apellido}`);
            if (folder) { driveId = folder.id; driveUrl = folder.webViewLink; }
          } catch(e) {}
        }

        let pid;
        if (existente) {
          pid = existente.id;
          db.prepare(`
            UPDATE pacientes SET nombre=?, apellido=?, cedula=?, telefono=?, edad=?, fecha_nacimiento=?, correo=?, doc_id=?,
            motivo_consulta_inicial=COALESCE(NULLIF(?, ''), motivo_consulta_inicial),
            drive_folder_id=COALESCE(?, drive_folder_id), drive_url=COALESCE(?, drive_url), tipo='Recurrente'
            WHERE id=?
          `).run(val.nombre, val.apellido, ced, tel, edadCalculada, fechaNac, args.correo || null, docId, args.motivo_consulta || '', driveId, driveUrl, pid);
        } else {
          const r = db.prepare(`
            INSERT INTO pacientes (nombre, apellido, cedula, telefono, edad, fecha_nacimiento, correo, doc_id, alergias, motivo_consulta_inicial, drive_folder_id, drive_url, tipo)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Ninguna conocida', ?, ?, ?, 'Nuevo')
          `).run(val.nombre, val.apellido, ced, tel, edadCalculada, fechaNac, args.correo || null, docId, args.motivo_consulta || '', driveId, driveUrl);
          pid = Number(r.lastInsertRowid);
        }

        try {
          guardarAgendaContacto({ telefono: tel, paciente_id: pid, nombre: val.nombre, apellido: val.apellido, origen: 'paciente_nuevo' });
        } catch(e) {}

        return { ok: true, paciente_id: pid, mensaje: `Ficha registrada para ${val.nombre} ${val.apellido} (CI ${ced}, Nac. ${fechaNac}).` };
      }

      case 'ver_historia': {
        const visitas = db.prepare(`SELECT fecha, tratamiento, prox_control FROM visitas WHERE paciente_id=? ORDER BY fecha DESC LIMIT 2`).all(args.paciente_id);
        const proxCita = db.prepare(`SELECT fecha, hora FROM citas WHERE paciente_id=? AND fecha >= date('now') AND estado NOT IN ('cancelada','atendida') ORDER BY fecha, hora LIMIT 1`).get(args.paciente_id);
        const lineas = [];
        visitas.forEach(v => lineas.push(`Última consulta ${v.fecha} (${v.tratamiento || 'Control'})${v.prox_control ? ' · próximo control ' + v.prox_control : ''}`));
        if (proxCita) lineas.push(`Cita programada: ${proxCita.fecha} ${proxCita.hora}`);
        return { resumen: lineas.join(' | ') || 'Sin consultas previas.' };
      }

      case 'consultar_disponibilidad': {
        const fecha = resolverFechaRelativa(args.fecha) || args.fecha;
        if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
          return { disponible: false, error: 'Fecha inválida. Usa formato YYYY-MM-DD.' };
        }
        const hoyCaracasISO = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
        if (fecha < hoyCaracasISO) {
          return { disponible: false, error: `La fecha ${fecha} ya pasó. Hoy es ${hoyCaracasISO}.` };
        }
        const infoBot = obtenerTurnosBotParaFecha(fecha);
        const resumenBot = generarResumenHorarioBot();
        if (!infoBot.habilitadoBot) {
          const proximos = [];
          for (let d = 0; d <= 10 && proximos.length < 3; d++) {
            const fIso = new Date(Date.now() + d * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
            const inf = obtenerTurnosBotParaFecha(fIso);
            if (inf.habilitadoBot) {
              proximos.push(`${inf.diaNombre} ${fIso} (${inf.turnos.map(t => t.hora).join(', ')})`);
            }
          }
          return {
            disponible: false,
            solo_gestion_manual: true,
            fecha,
            dia_semana: infoBot.diaNombre,
            horarios_bot: resumenBot,
            proximos_dias_disponibles: proximos,
            razon: `El día ${infoBot.diaNombre} (${fecha}) NO se agendan citas. Horario estricto del consultorio: ${resumenBot}. Próximos días disponibles: ${proximos.join(' | ')}.`
          };
        }

        const docId = args.doc_id && args.doc_id !== 'any' ? args.doc_id : doctora.id;
        let turnos1Hora = infoBot.turnos;
        if (fecha === hoyCaracasISO) {
          const horaActual = parseInt(new Date().toLocaleTimeString('en-GB', { timeZone: 'America/Caracas', hour: '2-digit', hourCycle: 'h23' }), 10);
          turnos1Hora = turnos1Hora.filter(t => parseInt(t.hora, 10) > horaActual);
        }

        const citasOcupadas = db.prepare(`SELECT hora FROM citas WHERE fecha=? AND doc_id=? AND estado NOT IN ('cancelada')`).all(fecha, docId);
        const cuposTemp = db.prepare(`SELECT hora FROM cupos_temporales WHERE fecha=? AND doc_id=? AND expira_at > datetime('now')`).all(fecha, docId);
        const ocupados = new Set();
        cuposTemp.forEach(c => ocupados.add((c.hora || '').slice(0, 5)));
        citasOcupadas.forEach(c => ocupados.add((c.hora || '').slice(0, 5)));

        try {
          const { obtenerEventosGoogle } = require('./google');
          const gEvents = await obtenerEventosGoogle(`${fecha}T00:00:00-04:00`, `${fecha}T23:59:59-04:00`);
          gEvents.forEach(ev => {
            if (ev.transparency === 'transparent' || !ev.start || !ev.start.dateTime) return;
            const sDate = new Date(ev.start.dateTime);
            const eDate = new Date(ev.end.dateTime);
            const hStart = parseInt(sDate.toLocaleTimeString('en-GB', { timeZone: 'America/Caracas', hour: '2-digit', hourCycle: 'h23' }), 10);
            const hEnd = parseInt(eDate.toLocaleTimeString('en-GB', { timeZone: 'America/Caracas', hour: '2-digit', hourCycle: 'h23' }), 10) + (eDate.getMinutes() > 0 ? 1 : 0);
            for (let h = hStart; h < hEnd; h++) ocupados.add(`${String(h).padStart(2,'0')}:00`);
          });
        } catch(e) {}

        const libres = turnos1Hora.filter(t => !ocupados.has(t.hora)).map(t => `${t.etiqueta} (${t.hora})`);
        return {
          fecha,
          dia_semana: infoBot.diaNombre,
          especialista: doctora.nombre,
          doc_id: docId,
          horarios_bot: resumenBot,
          total_libres: libres.length,
          turnos_disponibles: libres
        };
      }

      case 'reservar_cupo_temporal': {
        const docId = args.doc_id || doctora.id;
        const horaNorm = String(args.hora || '').slice(0, 5);
        const infoBot = obtenerTurnosBotParaFecha(args.fecha);
        if (!infoBot.habilitadoBot || !infoBot.turnos.some(t => t.hora === horaNorm)) {
          return {
            ok: false,
            mensaje: `Ese horario (${args.fecha} ${horaNorm}) está fuera del horario gestionado por el bot (${generarResumenHorarioBot()}). Otros horarios se coordinan manualmente.`
          };
        }
        db.prepare(`DELETE FROM cupos_temporales WHERE expira_at <= datetime('now')`).run();
        const ocupado = db.prepare(`SELECT id FROM cupos_temporales WHERE fecha=? AND hora=? AND doc_id=? AND expira_at > datetime('now')`)
          .get(args.fecha, horaNorm, docId);
        if (ocupado) return { ok: false, mensaje: 'Ese horario acaba de ser tomado. Elige otro.' };
        const expira = new Date(Date.now() + 10 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
        db.prepare(`INSERT INTO cupos_temporales (fecha, hora, doc_id, telefono, expira_at) VALUES (?,?,?,?,?)`)
          .run(args.fecha, horaNorm, docId, args.telefono || telefono, expira);
        return { ok: true, mensaje: `Horario ${horaNorm} del ${args.fecha} reservado temporalmente por 10 minutos.` };
      }

      case 'agendar_cita': {
        const docId = args.doc_id || doctora.id;
        const hoyStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
        const reqFecha = args.fecha || '';
        const horaNorm = String(args.hora || '').slice(0, 5);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(reqFecha) || reqFecha < hoyStr) {
          return { ok: false, error: `Fecha inválida o en el pasado. Hoy es ${hoyStr}.` };
        }
        const infoBot = obtenerTurnosBotParaFecha(reqFecha);
        if (!infoBot.habilitadoBot || !infoBot.turnos.some(t => t.hora === horaNorm)) {
          return {
            ok: false,
            error: `El horario ${reqFecha} ${horaNorm} no está habilitado para reservas automáticas del bot. Horario del bot: ${generarResumenHorarioBot()}. Otros días u horarios son de gestión manual.`
          };
        }
        const pac = db.prepare(`SELECT * FROM pacientes WHERE id=?`).get(args.paciente_id);
        if (!pac) {
          return {
            ok: false,
            error: 'No se puede agendar la cita: el paciente no está registrado. Primero registra al paciente con nombre, apellido, cédula y fecha de nacimiento.'
          };
        }
        const valPac = validarDatosMinimosPaciente(pac);
        if (!valPac.ok) {
          return {
            ok: false,
            faltan_datos: valPac.faltantes,
            error: `No se puede agendar la cita: el paciente registrado no tiene los datos mínimos obligatorios (${valPac.faltantes.join(', ')}). Solicítalos y actualiza su ficha con registrar_paciente antes de agendar.`
          };
        }

        const ocupado = db.prepare(`SELECT id FROM citas WHERE fecha=? AND hora=? AND doc_id=? AND estado NOT IN ('cancelada')`).get(reqFecha, horaNorm, docId);
        if (ocupado) return { ok: false, error: 'Ese horario ya está ocupado.' };

        let tratId = args.tratamiento_id || 'p01';
        const trat = db.prepare(`SELECT * FROM tratamientos WHERE id=?`).get(tratId) || db.prepare(`SELECT * FROM tratamientos LIMIT 1`).get();
        tratId = trat ? trat.id : 'p01';
        const tratNombre = trat ? trat.nombre : 'Primera Consulta Psiquiátrica';

        const duracionMin = Number(trat?.minutos || 60);
        const r = db.prepare(`INSERT INTO citas (paciente_id, fecha, hora, tratamiento_id, doc_id, nota, estado) VALUES (?,?,?,?,?,?,'pendiente')`)
          .run(args.paciente_id, reqFecha, args.hora, tratId, docId, args.nota || null);
        const citaId = Number(r.lastInsertRowid);

        db.prepare(`DELETE FROM cupos_temporales WHERE fecha=? AND hora=? AND doc_id=?`).run(reqFecha, args.hora, docId);

        let googleSynced = false;
        if (pac) {
          guardarAgendaContacto({ telefono: pac.telefono, paciente_id: args.paciente_id, nombre: pac.nombre, apellido: pac.apellido, origen: 'cita_agendada' });
          try {
            const { crearEventoCalendario, crearCarpetaPaciente, guardarConstanciaCitaDrive, enviarCorreoConfirmacionCita } = require('./google');
            if (!pac.drive_folder_id) {
              const f = await crearCarpetaPaciente(pac.cedula, `${pac.nombre} ${pac.apellido || ''}`.trim());
              if (f && f.id) {
                pac.drive_folder_id = f.id;
                db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(f.id, f.webViewLink || '', pac.id);
              }
            }
            if (pac.drive_folder_id) {
              await guardarConstanciaCitaDrive(pac, { fecha: reqFecha, hora: args.hora, duracion: duracionMin, doc_id: docId, estado: 'pendiente' }, tratNombre, doctora.nombre);
            }
            const gEv = await crearEventoCalendario({
              paciente: `${pac.nombre} ${pac.apellido || ''}`.trim(),
              telefono: pac.telefono,
              tratamiento: tratNombre,
              fecha: reqFecha,
              hora: args.hora,
              duracion: duracionMin,
              doc_id: docId
            }, pac);
            if (gEv && gEv.id) {
              db.prepare(`UPDATE citas SET google_event_id=? WHERE id=?`).run(gEv.id, citaId);
              googleSynced = true;
            }
            if (pac.correo) {
              await enviarCorreoConfirmacionCita(pac, { fecha: reqFecha, hora: args.hora, duracion: duracionMin, doc_id: docId }, tratNombre, doctora.nombre);
            }
          } catch(e) {
            console.warn('[PsicoBot] Sync Google al agendar:', e.message);
          }
        }

        try {
          const { notificarClientes } = require('./whatsapp');
          if (typeof notificarClientes === 'function') {
            notificarClientes({ tipo: 'cita_agendada', cita: { id: citaId, paciente_id: args.paciente_id, fecha: reqFecha, hora: args.hora, doc_id: docId, tratamiento_id: tratId } });
          }
        } catch(e) {}

        let secretariaNotificada = false;
        try {
          secretariaNotificada = await notificarEventoCitaSecretaria({
            evento: 'creada',
            citaId,
            paciente: { ...pac, telefono: pac.telefono || telefono },
            fecha: reqFecha,
            hora: horaNorm,
            tratNombre,
            doctorNombre: doctora.nombre,
            origen: 'Bot WhatsApp',
            nota: args.nota || pac.motivo_consulta_inicial || 'Por completar',
            detalleExtra: `Nac.: ${pac.fecha_nacimiento || '—'}${pac.edad ? ` (${pac.edad} años)` : ''}`
          });
        } catch(e) {}

        return {
          ok: true,
          cita_id: citaId,
          google_calendar: googleSynced,
          secretaria_notificada: secretariaNotificada,
          resumen: `Cita #${citaId} agendada el ${reqFecha} a las ${args.hora} con ${doctora.nombre} (${tratNombre}).`
        };
      }

      case 'registrar_urgencia': {
        db.prepare(`INSERT INTO urgencias (paciente_id, telefono, descripcion, texto_original, estado) VALUES (?,?,?,?,'pendiente')`)
          .run(args.paciente_id || null, args.telefono || telefono, args.descripcion, args.descripcion);
        const waDoc = getCfg('clinic_wa', null) || doctora.telefono;
        const msg = `🚨 ALERTA PSIQUIÁTRICA / CRISIS\nTeléfono: ${args.telefono || telefono}\nDetalle: ${args.descripcion}\nHora: ${new Date().toLocaleTimeString('es-VE')}`;
        if (waDoc) {
          try { await enviarMensaje(waDoc, msg); } catch(e) {}
        }
        await notificarSecretariaWhatsApp(msg).catch(() => false);
        return { ok: true, mensaje: 'Alerta registrada. Se notificó a la Dra. Ariagnes Corona y a la secretaría.' };
      }

      case 'listar_tratamientos': {
        const rows = db.prepare(`SELECT id, nombre, minutos, precio FROM tratamientos ORDER BY id`).all();
        const catalogo = rows.map(t => `${t.id}|${t.nombre}|${t.minutos}min|$${t.precio || '?'}`).join('\n');
        return { catalogo };
      }

      case 'solicitar_cambio_cita': {
        const telClean = normalizarTelefono(telefono);
        let pac = args.paciente_id
          ? db.prepare(`SELECT id, nombre, apellido, cedula, telefono FROM pacientes WHERE id=?`).get(args.paciente_id)
          : null;
        if (!pac && telClean) {
          pac = buscarPacientePorTelefono(telClean);
        }
        const proxima = pac
          ? db.prepare(`SELECT c.id, c.fecha, c.hora, t.nombre AS trat FROM citas c LEFT JOIN tratamientos t ON t.id=c.tratamiento_id WHERE c.paciente_id=? AND c.fecha >= date('now') AND c.estado NOT IN ('cancelada','atendida') ORDER BY c.fecha, c.hora LIMIT 1`).get(pac.id)
          : null;

        const tipoMap = {
          cambio_horario: 'Cambio de horario',
          cambio_fecha: 'Cambio de fecha',
          cancelacion: 'Cancelación / anulación de cita'
        };
        const tipoLbl = tipoMap[args.tipo_solicitud] || 'Ajuste de cita';
        const pacNombre = pac ? `${pac.nombre || ''} ${pac.apellido || ''}`.trim() : 'Paciente por identificar';
        const pacCed = pac?.cedula || 'No registrada';
        const citaTxt = proxima ? `#${proxima.id} · ${proxima.fecha} a las ${formatearHora12(proxima.hora) || proxima.hora} (${proxima.trat || 'Consulta'})` : 'No especificada / sin cita activa encontrada';

        const msgSec = [
          `🔄 *SOLICITUD DE CAMBIO DE CITA (${tipoLbl.toUpperCase()})*`,
          `👤 *Paciente:* ${pacNombre}`,
          `🪪 *Cédula:* ${pacCed}`,
          `📱 *Teléfono:* +${pac?.telefono || telClean || telefono}`,
          `🗓️ *Cita actual:* ${citaTxt}`,
          `✍️ *Solicitud del paciente:* ${args.detalle_cambio || 'Solicita ajuste manual'}`,
          '',
          `ℹ️ _El paciente no puede borrar ni modificar citas desde el bot. Por favor realiza el ajuste manual en el panel según indicaciones de la ${doctora.nombre}._`
        ].join('\n');

        const notificada = await notificarSecretariaWhatsApp(msgSec);
        try {
          const { notificarClientes } = require('./whatsapp');
          if (typeof notificarClientes === 'function') {
            notificarClientes({
              tipo: 'solicitud_cambio_cita',
              telefono: pac?.telefono || telClean || telefono,
              tipoSolicitud: args.tipo_solicitud,
              detalle: args.detalle_cambio || ''
            });
          }
        } catch(e) {}

        return {
          ok: true,
          cambio_manual_requerido: true,
          secretaria_notificada: notificada,
          mensaje: notificada
            ? 'Solicitud registrada y notificada a la secretaria por WhatsApp para que realice el ajuste de forma manual.'
            : 'Solicitud registrada para gestión manual (no hay número de secretaria configurado aún en Configuración).'
        };
      }

      case 'cancelar_cita': {
        return {
          ok: false,
          no_permitido: true,
          error: 'El paciente no tiene permitido cancelar, borrar ni reprogramar citas a través del bot. Usa solicitar_cambio_cita para notificar a la secretaria y que ella realice el ajuste manual.'
        };
      }

      default:
        return { error: `Herramienta desconocida: ${nombre}` };
    }
  } catch(err) {
    return { error: err.message };
  }
}

let MODELOS_DINAMICOS = {
  groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'],
  freellmapi: ['auto'],
  lastSync: 0
};
const ESTADO_SALUD_MODELOS = new Map();
let _ultimoErrorIA = '';

function normalizarFreeLlmApiBase(url) {
  let clean = String(url || 'http://127.0.0.1:3001/v1').trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) clean = clean.slice(0, -'/chat/completions'.length);
  if (!clean.endsWith('/v1')) clean += '/v1';
  return clean;
}

function obtenerLlavesIA() {
  return {
    groqKey: getCfg('groq_key', process.env.GROQ_API_KEY || ''),
    freellmapiUrl: normalizarFreeLlmApiBase(getCfg('freellmapi_url', process.env.FREELLMAPI_URL || 'http://127.0.0.1:3001/v1')),
    freellmapiKey: getCfg('freellmapi_key', process.env.FREELLMAPI_KEY || '')
  };
}

function registrarFalloModelo(proveedor, modelo, status, mensaje) {
  const clave = `${proveedor}:${modelo}`;
  const now = Date.now();
  const msg = String(mensaje || '').toLowerCase();
  if (status === 401 || status === 403) {
    ESTADO_SALUD_MODELOS.set(clave, { estado: 'auth_error', hasta: now + 5 * 60 * 1000, motivo: mensaje });
  } else if (status === 404 || msg.includes('model_not_found') || msg.includes('does not exist')) {
    ESTADO_SALUD_MODELOS.set(clave, { estado: 'deprecated', hasta: now + 24 * 60 * 60 * 1000, motivo: mensaje });
  } else if (status === 429 || status === 402 || msg.includes('rate_limit') || msg.includes('quota') || msg.includes('credit')) {
    ESTADO_SALUD_MODELOS.set(clave, { estado: 'cooldown', hasta: now + 60 * 1000, motivo: mensaje });
  } else {
    ESTADO_SALUD_MODELOS.set(clave, { estado: 'cooldown', hasta: now + 15 * 1000, motivo: mensaje });
  }
}

function esModeloSaludable(proveedor, modelo) {
  const clave = `${proveedor}:${modelo}`;
  const salud = ESTADO_SALUD_MODELOS.get(clave);
  if (!salud) return true;
  if (Date.now() > salud.hasta) { ESTADO_SALUD_MODELOS.delete(clave); return true; }
  return false;
}

async function sincronizarModelosDisponibles(forzar = false) {
  const now = Date.now();
  if (!forzar && now - MODELOS_DINAMICOS.lastSync < 4 * 60 * 60 * 1000) return;
  const { groqKey, freellmapiUrl, freellmapiKey } = obtenerLlavesIA();

  if (groqKey) {
    try {
      const resp = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { 'Authorization': `Bearer ${groqKey}` }, signal: AbortSignal.timeout(8000)
      });
      if (resp.ok) {
        const data = await resp.json();
        const preferidos = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
        const fetched = (data.data || []).map(m => m.id).filter(id => !/whisper|guard|embed|audio|orpheus|compound|tts/i.test(id));
        if (fetched.length) {
          const ordenados = [...preferidos.filter(m => fetched.includes(m)), ...fetched.filter(m => !preferidos.includes(m))];
          MODELOS_DINAMICOS.groq = ordenados;
        }
      }
    } catch(e) {}
  }

  if (freellmapiUrl && freellmapiKey) {
    try {
      const rf = await fetch(`${freellmapiUrl}/models`, {
        headers: { 'Authorization': `Bearer ${freellmapiKey}` }, signal: AbortSignal.timeout(5000)
      });
      if (rf.ok) {
        const df = await rf.json();
        const list = (df.data || []).map(m => m.id).filter(Boolean);
        MODELOS_DINAMICOS.freellmapi = ['auto', ...list.filter(id => id !== 'auto').slice(0, 25)];
      }
    } catch(e) {}
  }

  MODELOS_DINAMICOS.lastSync = now;
}

function buildFallbackChain(keysArg, legacyArg, modeloPrincipalArg) {
  let keys;
  let modeloPrincipal;
  if (keysArg && typeof keysArg === 'object') {
    keys = keysArg;
    modeloPrincipal = legacyArg || '';
  } else {
    const cfgKeys = obtenerLlavesIA();
    keys = { ...cfgKeys, groqKey: keysArg || cfgKeys.groqKey };
    modeloPrincipal = modeloPrincipalArg || '';
  }

  const chain = [];
  const model = String(modeloPrincipal || '').trim();

  const agregarProveedor = (proveedor, baseUrl, key, modelos) => {
    if (!key || !baseUrl) return;
    const lista = Array.isArray(modelos) ? modelos : [];
    const orden = model && lista.includes(model) ? [model, ...lista.filter(m => m !== model)] : lista;
    orden.forEach(m => {
      if (esModeloSaludable(proveedor, m)) {
        chain.push({ modelo: m, proveedor, baseUrl, key });
      }
    });
  };

  const freeBase = normalizarFreeLlmApiBase(keys.freellmapiUrl);
  const freeChatUrl = `${freeBase}/chat/completions`;
  const esFreePreferido = model === 'auto' || (!MODELOS_DINAMICOS.groq.includes(model) && MODELOS_DINAMICOS.freellmapi.includes(model));

  if (esFreePreferido) {
    agregarProveedor('FreeLLMAPI', freeChatUrl, keys.freellmapiKey, MODELOS_DINAMICOS.freellmapi);
    agregarProveedor('Groq', 'https://api.groq.com/openai/v1/chat/completions', keys.groqKey, MODELOS_DINAMICOS.groq);
  } else {
    agregarProveedor('Groq', 'https://api.groq.com/openai/v1/chat/completions', keys.groqKey, MODELOS_DINAMICOS.groq);
    agregarProveedor('FreeLLMAPI', freeChatUrl, keys.freellmapiKey, MODELOS_DINAMICOS.freellmapi);
  }

  return chain;
}

function limpiarYDetectarFiltracionIA(raw) {
  let s = String(raw || '').trim();
  if (!s) return { texto: '', filtrado: false };
  // Eliminar bloques <think>...</think>, cierres huérfanos ...</think> y aperturas truncadas <think>...
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (/<\/think>/i.test(s)) {
    s = s.replace(/^[\s\S]*?<\/think>/i, '').trim();
  }
  s = s.replace(/<think>[\s\S]*$/gi, '').trim();
  if (!s) return { texto: '', filtrado: true };

  const patronFiltracion = /\b(consultar_disponibilidad|registrar_paciente|agendar_cita|solicitar_cambio_cita|buscar_paciente|ver_historia|reservar_cupo_temporal|listar_tratamientos|registrar_urgencia|cancelar_cita)\b|seg[uú]n las indicaciones|el flujo dice:|indicaciones del bot|debo llamar a|debo preguntar|podr[ií]a consultar|ya hice eso|NUNCA des horarios sin esto|si es encontrado:|si no es encontrado:|registrado exitosamente con id \d+|el paciente ha sido registrado|ahora debo preguntar|necesito consultar la disponibilidad|como modelo de lenguaje|internal reasoning|chain of thought/i;

  if (patronFiltracion.test(s)) {
    return { texto: s, filtrado: true };
  }
  return { texto: s, filtrado: false };
}

function construirRespuestaReservaSegura(telNorm, doctora, registroEjecutado) {
  const pac = buscarPacientePorTelefono(telNorm);
  const horResumen = generarResumenHorarioBot();
  if (pac) {
    const nom = `${pac.nombre || ''} ${pac.apellido || ''}`.trim();
    const intro = registroEjecutado
      ? `✅ ¡Gracias, *${nom}*! Tus datos quedaron registrados correctamente.`
      : `¡Hola, *${nom}*! Con gusto te ayudo a agendar tu consulta con la ${doctora.nombre}.`;
    return `${intro}\n\nNuestro horario disponible para citas es: *${horResumen}*.\nIndícame qué *día*, *hora* dentro de ese horario y modalidad (*presencial* o *teleconsulta*) prefieres.`;
  }
  return `📅 *Reserva de Cita — ${doctora.nombre}*\nHorario para agendar citas: *${horResumen}*.\n\nPor favor indícame qué *día*, *hora* y modalidad (*presencial* o *teleconsulta*) prefieres, junto con tu *nombre completo*, *cédula* y *fecha de nacimiento*, para registrar y agendar tu cita.`;
}

async function llamarLLM(entrada, messages, tools, temp, maxTok) {
  const { modelo, proveedor, baseUrl, key } = entrada;
  const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` };
  // Dar holgura mínima a modelos con razonamiento interno para que no se trunquen antes de responder
  const maxTokensEfectivo = Math.max(Number(maxTok) || 450, 1400);
  const payload = { model: modelo, messages, temperature: temp, max_tokens: maxTokensEfectivo };
  if (tools && tools.length) {
    payload.tools = tools;
    payload.tool_choice = 'auto';
  }
  const resp = await fetch(baseUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(proveedor === 'FreeLLMAPI' ? 28000 : 18000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = data.error?.message || JSON.stringify(data);
    _ultimoErrorIA = `[${proveedor}/${modelo}] ${resp.status}: ${msg}`;
    registrarFalloModelo(proveedor, modelo, resp.status, msg);
    throw new Error(_ultimoErrorIA);
  }
  _ultimoErrorIA = '';
  return { data, modelo, proveedor };
}

function puntuarModeloIA(proveedor, modelo, latencyMs = 0) {
  const m = String(modelo || '').toLowerCase();
  let capacidad = 50;
  if (m === 'auto') capacidad = 95;
  else if (m.includes('120b')) capacidad = 100;
  else if (m.includes('70b') || m.includes('qwen3') || m.includes('gpt-4o')) capacidad = 90;
  else if (m.includes('32b') || m.includes('27b') || m.includes('20b')) capacidad = 78;
  else if (m.includes('8b') || m.includes('mini') || m.includes('flash') || m.includes('nano')) capacidad = 70;
  if (proveedor === 'FreeLLMAPI' && m === 'auto') capacidad += 5;
  const penalizacionLatencia = Math.min(Number(latencyMs) || 0, 15000) / 250;
  return Math.round((capacidad - penalizacionLatencia) * 100) / 100;
}

async function probarModeloConTools(entrada) {
  const t0 = Date.now();
  try {
    const res = await llamarLLM(
      entrada,
      [{ role: 'user', content: 'Responde brevemente OK si estás operativo.' }],
      [TOOLS[0]],
      0.1,
      20
    );
    const latencyMs = Date.now() - t0;
    const score = puntuarModeloIA(res.proveedor, res.modelo, latencyMs);
    return { ok: true, proveedor: res.proveedor, modelo: res.modelo, latencyMs, score };
  } catch (e) {
    return { ok: false, proveedor: entrada.proveedor, modelo: entrada.modelo, latencyMs: Date.now() - t0, error: e.message };
  }
}

async function ejecutarValidacionDiariaModelos() {
  ESTADO_SALUD_MODELOS.clear();
  await sincronizarModelosDisponibles(true);
  const keys = obtenerLlavesIA();
  const modeloActual = getCfg('groq_model', 'openai/gpt-oss-120b');
  const cadena = buildFallbackChain(keys, modeloActual);

  // Asegurar que se evalúen candidatos únicos de todos los proveedores configurados
  const vistos = new Set();
  const candidatos = [];
  for (const item of cadena) {
    const k = `${item.proveedor}:${item.modelo}`;
    if (!vistos.has(k)) {
      vistos.add(k);
      candidatos.push(item);
    }
    if (candidatos.length >= 10) break;
  }

  const resultados = await Promise.all(candidatos.map(entrada => probarModeloConTools(entrada)));
  const exitosos = resultados.filter(r => r.ok).sort((a, b) => (b.score || 0) - (a.score || 0));
  const elegido = exitosos[0] || null;

  const hoyStr = new Date().toISOString().split('T')[0];
  const ahoraStr = new Date().toLocaleString('es-VE', { timeZone: 'America/Caracas' });
  let cambiado = false;
  let modeloActivo = modeloActual;

  if (elegido && elegido.modelo) {
    if (elegido.modelo !== modeloActual) {
      db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('groq_model', ?)`).run(elegido.modelo);
      modeloActivo = elegido.modelo;
      cambiado = true;
    }
    _ultimoErrorIA = '';
  }
  try {
    db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('last_daily_model_check', ?)`).run(hoyStr);
    db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('last_daily_model_check_time', ?)`).run(ahoraStr);
    if (elegido) {
      db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('last_daily_model_winner', ?)`).run(`${elegido.proveedor} / ${elegido.modelo} (${elegido.latencyMs}ms)`);
    }
  } catch(e) {}

  return {
    ok: !!elegido,
    modeloActivo,
    proveedor: elegido?.proveedor || 'Ninguno',
    latencyMs: elegido?.latencyMs || null,
    cambiado,
    ultimaValidacion: ahoraStr,
    ultimoError: _ultimoErrorIA || null,
    evaluados: resultados,
    disponibles: MODELOS_DINAMICOS.groq,
    freellmapi: MODELOS_DINAMICOS.freellmapi
  };
}

function verificarYEjecutarAutoValidacionDiaria() {
  if (getCfg('auto_validacion_modelos', 'true') !== 'true') return;
  const keys = obtenerLlavesIA();
  if (!keys.groqKey && !keys.freellmapiKey) return;
  const lastCheck = getCfg('last_daily_model_check', '');
  const hoy = new Date().toISOString().split('T')[0];
  if (lastCheck !== hoy) {
    ejecutarValidacionDiariaModelos().catch(() => {});
  }
}

setTimeout(verificarYEjecutarAutoValidacionDiaria, 15000).unref();
setInterval(verificarYEjecutarAutoValidacionDiaria, 6 * 60 * 60 * 1000).unref();

function getSesionBot(telNorm) {
  if (!telNorm) return null;
  try {
    return db.prepare(`SELECT * FROM chat_sesiones_bot WHERE telefono = ?`).get(telNorm);
  } catch(e) {
    return null;
  }
}

function upsertSesionBot(telNorm, { touchBienvenida = false, touchMenu = false, modoIa = null } = {}) {
  if (!telNorm) return;
  try {
    const actual = getSesionBot(telNorm);
    const nowIso = new Date().toISOString();
    const bienvenidaAt = touchBienvenida ? nowIso : (actual?.bienvenida_enviada_at || null);
    const menuAt = touchMenu ? nowIso : (actual?.ultimo_menu_at || null);
    const modoVal = modoIa === null ? (actual?.modo_ia || 0) : (modoIa ? 1 : 0);
    db.prepare(`
      INSERT INTO chat_sesiones_bot (telefono, bienvenida_enviada_at, ultimo_menu_at, modo_ia, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(telefono) DO UPDATE SET
        bienvenida_enviada_at = excluded.bienvenida_enviada_at,
        ultimo_menu_at        = excluded.ultimo_menu_at,
        modo_ia               = excluded.modo_ia,
        updated_at            = excluded.updated_at
    `).run(telNorm, bienvenidaAt, menuAt, modoVal, nowIso);
  } catch(e) {}
}

function hayRecordatorioPendienteReciente(telNorm, ultimoMenuAt) {
  if (!telNorm) return false;
  try {
    const row = db.prepare(`
      SELECT c.id, c.confirmacion_enviada_at
      FROM citas c
      JOIN pacientes p ON p.id = c.paciente_id
      WHERE p.telefono LIKE ?
        AND c.fecha >= date('now')
        AND c.estado = 'pendiente'
        AND c.confirmacion_estado = 'enviada'
      ORDER BY c.confirmacion_enviada_at DESC
      LIMIT 1
    `).get('%' + telNorm.slice(-10));
    if (!row) return false;
    if (!ultimoMenuAt) return true;
    return String(row.confirmacion_enviada_at || '') > String(ultimoMenuAt);
  } catch(e) {
    return false;
  }
}

async function enviarYRegistrarSalida(telNorm, respuesta) {
  if (!respuesta) return null;
  let sent = null;
  try {
    sent = await enviarMensaje(telNorm, respuesta);
  } catch(e) {
    console.warn(`[PsicoBot] Error enviando WA a ${telNorm}: ${e.message}`);
  }
  const jid = `${telNorm}@s.whatsapp.net`;
  const msgId = extraerMsgIdRespuesta(sent) || ('bot_' + Date.now());
  const ts = Math.floor(Date.now() / 1000);
  try {
    db.prepare(`
      INSERT OR IGNORE INTO mensajes_wa_evo (msg_id, jid, jid_real, from_me, tipo, texto, ts)
      VALUES (?, ?, ?, 1, 'text', ?, ?)
    `).run(msgId, jid, jid, respuesta, ts);
  } catch(e) {}
  try {
    const pacOut = buscarPacientePorTelefono(telNorm);
    db.prepare(`INSERT INTO mensajes_wa (paciente_id, telefono, direccion, texto) VALUES (?, ?, 'out', ?)`)
      .run(pacOut?.id || null, telNorm, respuesta);
  } catch(e) {}
  try {
    const { notificarClientes } = require('./whatsapp');
    if (typeof notificarClientes === 'function') {
      notificarClientes({ tipo: 'nuevo_mensaje', jid, jidReal: jid, fromMe: true, texto: respuesta, msgId, ts });
    }
  } catch(e) {}
  return respuesta;
}

async function procesarMensaje(telefono, texto, pushName = '', options = {}) {
  const esReintento = !!options.esReintento;
  const telNorm = normalizarTelefono ? normalizarTelefono(telefono) : String(telefono || '').replace(/\D/g, '');
  const txtLimpio = String(texto || '').trim();

  try {
    const botEnabled = getCfg('bot_enabled', 'true') === 'true';
    if (!botEnabled) {
      console.log(`[PsicoBot] ⏸️ Bot apagado (bot_enabled=false). Ignorando mensaje de ${telNorm}`);
      return null;
    }

    if (/^(activar bot|reactivar bot)$/i.test(txtLimpio)) {
      setChatControl({ telefono: telNorm, estado: 'bot' });
    }

    const control = getChatControl(telNorm);
    if (control.pausado) {
      if (control.tomado_por === 'paciente' || control.motivo === 'solicitud de humano') {
        setChatControl({ telefono: telNorm, estado: 'bot' });
      } else {
        console.log(`[PsicoBot] ⏸️ Chat en pausa por intervención humana (${control.tomado_por || 'humano'}) hasta ${control.pausado_hasta || 'límite'} para ${telNorm}`);
        return null;
      }
    }

    const sesion = getSesionBot(telNorm);
    const ahoraMs = Date.now();
    const sesionReciente = !!(sesion?.bienvenida_enviada_at && (ahoraMs - new Date(sesion.bienvenida_enviada_at).getTime() < 12 * 60 * 60 * 1000));
    const modoIaActivo = !!(sesion?.modo_ia === 1 && sesion?.updated_at && (ahoraMs - new Date(sesion.updated_at).getTime() < 30 * 60 * 1000));

    const contactoInfo = identificarContactoCompleto(telNorm);
    const nombreSaludo = contactoInfo.encontrado ? contactoInfo.nombre : (pushName || '');
    const esCrisis = esEmergenciaPsiquiatrica(txtLimpio);

    // ── PASO 0: CONFIRMACIÓN DE RECORDATORIO DE CITA ──
    const esPalabraConfirmar = /^(confirmar|confirmo|confirmada|si confirmo|sí confirmo)$/i.test(txtLimpio);
    const esUnoDeRecordatorio = txtLimpio === '1' && hayRecordatorioPendienteReciente(telNorm, sesion?.ultimo_menu_at);
    if (!esCrisis && (esPalabraConfirmar || esUnoDeRecordatorio)) {
      const citaConfirmada = confirmarCitaPendientePorTelefono(telNorm, 'whatsapp');
      if (citaConfirmada) {
        const doctora = getDoctoraPrincipal();
        const aviso = `Su consulta con la ${doctora.nombre} quedó confirmada. ¡Le esperamos!`;
        upsertSesionBot(telNorm, { modoIa: 0 });
        return await enviarYRegistrarSalida(telNorm, aviso);
      }
    }

    // ── PASO 1: SELECCIÓN NUMÉRICA DEL MENÚ DE BIENVENIDA (solo fuera de flujo IA activo) ──
    let opcionReservaIA = false;
    const numMatch = (!esCrisis && !modoIaActivo) ? resolverOpcionNumerica(txtLimpio) : null;
    if (numMatch) {
      if (numMatch.tipo === 'faq') {
        try {
          db.prepare(`UPDATE respuestas_automaticas SET usos = usos + 1 WHERE id = ?`).run(numMatch.faq.id);
        } catch(e) {}
        upsertSesionBot(telNorm, { touchBienvenida: !sesionReciente, modoIa: 0 });
        console.log(`[FAQ sin IA] ✓ Opción #${numMatch.numero} ("${numMatch.faq.clave}") respondida sin tokens a ${telNorm}`);
        return await enviarYRegistrarSalida(telNorm, numMatch.respuesta);
      }
      if (numMatch.tipo === 'reserva_ia') {
        opcionReservaIA = true;
        upsertSesionBot(telNorm, { touchBienvenida: !sesionReciente, modoIa: 1 });
      } else if (numMatch.tipo === 'fuera_de_rango') {
        const menu = construirMensajeBienvenida({ nombre: nombreSaludo });
        upsertSesionBot(telNorm, { touchBienvenida: true, touchMenu: true, modoIa: 0 });
        return await enviarYRegistrarSalida(telNorm, `⚠️ Opción *${numMatch.numero}* no reconocida.\n\n${menu}`);
      }
    }

    // ── PASO 2: BIENVENIDA INICIAL O SOLICITUD DE MENÚ (0 TOKENS IA) ──
    const esMenuExplicito = esSaludoOInicioMenu(txtLimpio);
    const quiereReserva = opcionReservaIA || esSolicitudReservaIA(txtLimpio);
    const faqDirecta = (!esCrisis && !quiereReserva && !numMatch && !modoIaActivo) ? buscarRespuestaAutomatica(txtLimpio) : { matched: false };

    if (!esCrisis && !quiereReserva && !numMatch && (esMenuExplicito || !sesionReciente)) {
      const menu = construirMensajeBienvenida({ nombre: nombreSaludo });
      upsertSesionBot(telNorm, { touchBienvenida: true, touchMenu: true, modoIa: 0 });

      if (faqDirecta.matched && faqDirecta.respuesta) {
        try {
          db.prepare(`UPDATE respuestas_automaticas SET usos = usos + 1 WHERE id = ?`).run(faqDirecta.faq.id);
        } catch(e) {}
        const combinada = `${faqDirecta.respuesta}\n\n──────────────\n${menu}`;
        console.log(`[FAQ sin IA] ✓ Bienvenida + "${faqDirecta.faq.clave}" sin tokens a ${telNorm}`);
        return await enviarYRegistrarSalida(telNorm, combinada);
      }

      console.log(`[Bienvenida sin IA] ✓ Menú dinámico enviado a ${telNorm}`);
      return await enviarYRegistrarSalida(telNorm, menu);
    }

    // ── PASO 3: RESPUESTA AUTOMÁTICA POR PALABRAS CLAVE (SIN IA) ──
    if (!esCrisis && !quiereReserva && !modoIaActivo && faqDirecta.matched && faqDirecta.respuesta) {
      try {
        db.prepare(`UPDATE respuestas_automaticas SET usos = usos + 1 WHERE id = ?`).run(faqDirecta.faq.id);
      } catch(e) {}
      upsertSesionBot(telNorm, { touchBienvenida: !sesionReciente, modoIa: 0 });
      const opciones = obtenerOpcionesMenuBienvenida();
      const numReserva = opciones[opciones.length - 1]?.numero || '';
      const respFinal = `${faqDirecta.respuesta}\n\n_Escribe *menú* para ver todas las opciones o *${numReserva}* para reservar una cita._`;
      console.log(`[FAQ sin IA] ✓ Regla "${faqDirecta.faq.clave}" respondida sin usar tokens a ${telNorm}`);
      return await enviarYRegistrarSalida(telNorm, respFinal);
    }

    // ── PASO 4: SOLO EN RESERVA DE CITAS O EMERGENCIA INTERVIENE LA IA ──
    const debeUsarIA = esCrisis || quiereReserva || modoIaActivo;
    if (!debeUsarIA) {
      const menu = construirMensajeBienvenida({ nombre: nombreSaludo });
      upsertSesionBot(telNorm, { touchBienvenida: true, touchMenu: true, modoIa: 0 });
      console.log(`[Menú sin IA] ✓ Consulta fuera de FAQ redirigida al menú para ${telNorm}`);
      return await enviarYRegistrarSalida(telNorm, `Puedo ayudarte con las siguientes opciones del consultorio:\n\n${menu}`);
    }

    upsertSesionBot(telNorm, { touchBienvenida: !sesionReciente, modoIa: 1 });

    const doctora = getDoctoraPrincipal();
    const resumenBot = generarResumenHorarioBot();
    const construirAvisoReservaSinIA = () =>
      `📅 *Reserva de Cita — ${doctora.nombre}*\nHorario para agendar citas: *${resumenBot}*.\n\nPor favor indícame qué *día*, *hora* dentro de ese horario y modalidad (*presencial* o *teleconsulta*) prefieres, junto con tu *nombre completo*, *cédula* y *fecha de nacimiento*, para agendar tu cita.`;

    const keysIA = obtenerLlavesIA();
    if (!keysIA.groqKey && !keysIA.freellmapiKey) {
      return await enviarYRegistrarSalida(telNorm, construirAvisoReservaSinIA());
    }

    const modeloPrincipal = getCfg('groq_model', keysIA.freellmapiKey && !keysIA.groqKey ? 'auto' : 'openai/gpt-oss-120b');
    const cadena = buildFallbackChain(keysIA, modeloPrincipal);
    if (!cadena.length) {
      console.warn(`[PsicoBot] ⚠️ Sin modelos IA disponibles para ${telNorm}. Último error: ${_ultimoErrorIA || 'todos en cooldown/auth_error'}`);
      if (_ultimoErrorIA && (_ultimoErrorIA.includes('401') || _ultimoErrorIA.includes('403'))) {
        return await enviarYRegistrarSalida(telNorm, construirAvisoReservaSinIA());
      }
      if (!esReintento) {
        await enviarYRegistrarSalida(telNorm, MENSAJE_ESPERA);
        COLA_PENDIENTES.set(telNorm, { telefono: telNorm, telNorm, texto, pushName, intentos: 0, creado: Date.now() });
        return MENSAJE_ESPERA;
      }
      return null;
    }

    const temp = parseFloat(getCfg('gemini_temp', '0.3')) || 0.3;
    const maxTok = parseInt(getCfg('gemini_max_tokens', '450'), 10) || 450;
    const clinicaNombre = getCfg('clinica_nombre', process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas');
    const clinicaCiudad = getCfg('clinica_ciudad', process.env.CLINIC_CITY || 'Maturín');
    const clinicaDir = getCfg('clinica_direccion', process.env.CLINIC_ADDRESS || 'Dirección por confirmar');
    const costoConsulta = getCfg('costo_consulta', process.env.CONSULTATION_COST || '40');
    const moneda = getCfg('clinica_moneda', process.env.CLINIC_CURRENCY || '$');
    const horarioBotResumen = generarResumenHorarioBot();
    const horarioTexto = getCfg('horario_texto', horarioBotResumen);
    const botNombre = getCfg('bot_nombre', process.env.BOT_NAME || 'Asistente Dra. Corona');
    const promptPanel = getCfg('system_prompt', '').trim();

    const hoyCaracas = new Date().toLocaleDateString('es-VE', { timeZone: 'America/Caracas', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const horaCaracas = new Date().toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit' });

    const agendaDias = [];
    for (let i = 0; i <= 7; i++) {
      const dt = new Date(Date.now() + i * 86400000);
      const iso = dt.toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
      const tag = i === 0 ? ' [HOY]' : (i === 1 ? ' [MAÑANA]' : '');
      const infoBot = obtenerTurnosBotParaFecha(iso);
      const estado = infoBot.habilitadoBot
        ? `(HABILITADO para citas: ${infoBot.turnos.map(t => t.etiqueta).join(', ')})`
        : '(NO SE AGENDAN CITAS este día — cerrado según horario del panel)';
      agendaDias.push(`• ${infoBot.diaNombre} ${iso}${tag} ${estado}`);
    }

    const ctxLine = contactoInfo.encontrado
      ? `[Contacto identificado: "${contactoInfo.nombre}". Salúdalo cordialmente con respeto.]`
      : (pushName ? `[Nombre WhatsApp: "${pushName}"]` : '');

    const textoParaIA = opcionReservaIA
      ? 'El paciente seleccionó la opción de menú para Reservar una cita para consulta. Salúdale brevemente y pregúntale qué día y modalidad (presencial o teleconsulta) prefiere, o consulta disponibilidad si ya indicó fecha.'
      : txtLimpio;

    const horarioReglaIA = `Atiendes mensajes 24/7, pero para AGENDAR CITAS debes regirte ESTRICTAMENTE al horario configurado en el panel: ${horarioBotResumen} (bloques de 1 hora). NUNCA ofrezcas ni agendes citas en días cerrados (como Martes, Viernes, Sábado o Domingo) ni fuera de esas horas.`;

    const SYSTEM_BASE = `Eres ${botNombre}, asistente virtual empático y confidencial del consultorio "${clinicaNombre}" de la ${doctora.nombre} (${doctora.especialidad}) en ${clinicaCiudad}. Hoy es ${hoyCaracas}, ${horaCaracas}.
${promptPanel ? `\nINDICACIONES DEL BOT CONFIGURADAS EN EL PANEL:\n${promptPanel}\n` : ''}
REGLAS ESTRICTAS DE AGENDA Y ATENCIÓN:
1. ESPECIALISTA ÚNICA: Solo atiende la ${doctora.nombre} (ID "${doctora.id}"). No ofrezcas otros doctores.
2. EMPATÍA Y CONFIDENCIALIDAD: Tono cálido, respetuoso, sereno y breve (1 a 3 oraciones). Nunca des diagnósticos psiquiátricos ni indiques o modifiques dosis de medicamentos por chat.
3. CRISIS / EMERGENCIA: Si el paciente expresa ideación suicida, autolesión o crisis severa, usa inmediatamente registrar_urgencia y bríndale un mensaje cálido de contención indicando que la Dra. Corona ha sido alertada y que acuda a urgencias médicas si está en peligro inmediato.
4. RESERVA DE CITAS (LOCAL + GOOGLE CALENDAR):
   - ${horarioReglaIA}
   - Antes de ofrecer horas libres, llama SIEMPRE a consultar_disponibilidad(fecha, doc_id="${doctora.id}"). Si consultar_disponibilidad indica que ese día NO se agendan citas, infórmalo claramente y ofrece solo los próximos días habilitados del horario (${horarioBotResumen}).
   - Verifica si el paciente ya existe con buscar_paciente(query). OBLIGATORIO: no se agendan citas sin tener al paciente registrado previamente con mínimo nombre, apellido, cédula y fecha de nacimiento completos. Si es nuevo o le falta cualquiera de esos 4 datos, solicítalos primero, llama a registrar_paciente y finalmente agendar_cita cuando confirme el horario.
5. DATOS DEL CONSULTORIO:
   - Ubicación: ${clinicaDir} (${clinicaCiudad})
   - Costo referencial de consulta: ${moneda}${costoConsulta}
   - Si el paciente quiere volver al menú informativo, indícale que escriba "menú".
6. PRIVACIDAD DEL SISTEMA: Nunca muestres tu razonamiento interno, ni menciones nombres de herramientas, IDs internos o reglas del flujo. Escribe únicamente la respuesta final amable y breve dirigida al paciente.
7. PROHIBIDO CANCELAR, BORRAR O REPROGRAMAR CITAS DIRECTAMENTE: El paciente puede AGENDAR citas nuevas con el bot, pero NO tiene permitido borrar, cancelar ni cambiar el horario o la fecha de citas existentes a través del bot. Si el paciente pide cambiar horario, mover fecha o cancelar una cita, pídele que indique exactamente qué cambio o fecha desea, llama a solicitar_cambio_cita(tipo_solicitud, detalle_cambio) para notificar de inmediato a la secretaria, e infórmale cordialmente que la secretaria ha sido notificada para realizar el ajuste de manera manual.

CALENDARIO PRÓXIMOS 7 DÍAS:
${agendaDias.join('\n')}
Teléfono paciente: ${telNorm}`;

    const histDB = db.prepare(`SELECT direccion, texto FROM mensajes_wa WHERE telefono LIKE ? AND texto != ? ORDER BY created_at DESC LIMIT 6`)
      .all('%' + telNorm.slice(-10), MENSAJE_ESPERA)
      .reverse()
      .filter(m => !limpiarYDetectarFiltracionIA(m.texto).filtrado);

    const messages = [
      { role: 'system', content: ctxLine ? `${SYSTEM_BASE}\n${ctxLine}` : SYSTEM_BASE },
      ...histDB.map(m => ({ role: m.direccion === 'in' ? 'user' : 'assistant', content: m.texto }))
    ];
    if (!messages.length || messages[messages.length - 1].content !== textoParaIA || messages[messages.length - 1].role !== 'user') {
      messages.push({ role: 'user', content: textoParaIA });
    }

    let indiceFallback = 0;
    let entradaActual = cadena[0];
    let respuestaFinal = null;
    let iteraciones = 0;
    let reintentosSanitizacion = 0;
    let registroEjecutado = false;
    let tuvoFiltracion = false;

    while (!respuestaFinal && iteraciones < 7) {
      iteraciones++;
      let resultLLM;
      try {
        resultLLM = await llamarLLM(entradaActual, messages, TOOLS, temp, maxTok);
      } catch (e) {
        console.error('[PsicoBot] ❌ Fallo LLM:', e.message);
        if (indiceFallback + 1 < cadena.length) {
          indiceFallback++;
          entradaActual = cadena[indiceFallback];
          iteraciones--;
          continue;
        }
        break;
      }

      const choice = resultLLM.data.choices && resultLLM.data.choices[0];
      if (!choice) break;
      const msg = choice.message;
      if (msg && msg.content === undefined) msg.content = null;

      if ((choice.finish_reason === 'tool_calls' || (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0)) && msg.tool_calls) {
        messages.push({ role: 'assistant', content: msg.content ? limpiarYDetectarFiltracionIA(msg.content).texto : null, tool_calls: msg.tool_calls });
        for (const tc of msg.tool_calls.slice(0, 2)) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments); } catch(e) {}
          if (tc.function.name === 'registrar_paciente') registroEjecutado = true;
          const resultado = await ejecutarHerramienta(tc.function.name, args, telefono);
          messages.push({ role: 'tool', tool_call_id: tc.id, name: tc.function.name, content: JSON.stringify(resultado) });
        }
      } else {
        const { texto: limpio, filtrado } = limpiarYDetectarFiltracionIA(msg.content);
        if (limpio && !filtrado) {
          respuestaFinal = limpio;
        } else {
          tuvoFiltracion = true;
          console.warn(`[PsicoBot] ⚠️ Respuesta descartada por filtración/razonamiento (${entradaActual.proveedor}/${entradaActual.modelo})`);
          if (reintentosSanitizacion < 1) {
            reintentosSanitizacion++;
            messages.push({
              role: 'system',
              content: 'CRÍTICO: Tu respuesta anterior mostró razonamiento interno o reglas del prompt. Responde AHORA directamente al paciente en 1 a 3 oraciones claras y cordiales en español, sin pensar en voz alta ni mencionar herramientas o instrucciones.'
            });
            continue;
          }
          break;
        }
      }
    }

    if (!respuestaFinal) {
      if (tuvoFiltracion || registroEjecutado) {
        const segura = construirRespuestaReservaSegura(telNorm, doctora, registroEjecutado);
        await enviarYRegistrarSalida(telNorm, segura);
        COLA_PENDIENTES.delete(telNorm);
        return segura;
      }
      if (_ultimoErrorIA && (_ultimoErrorIA.includes('401') || _ultimoErrorIA.includes('403'))) {
        return await enviarYRegistrarSalida(telNorm, construirAvisoReservaSinIA());
      }
      if (!esReintento) {
        await enviarYRegistrarSalida(telNorm, MENSAJE_ESPERA);
        return MENSAJE_ESPERA;
      }
      return null;
    }

    await enviarYRegistrarSalida(telNorm, respuestaFinal);
    COLA_PENDIENTES.delete(telNorm);
    return respuestaFinal;
  } catch (error) {
    console.error('[PsicoBot] Error:', error.message);
    return null;
  }
}

router.get('/status', (req, res) => {
  const keys = obtenerLlavesIA();
  const activos = [];
  if (keys.groqKey) activos.push('Groq');
  if (keys.freellmapiKey) activos.push('FreeLLMAPI');

  const model = getCfg('groq_model', 'openai/gpt-oss-120b');
  const enabled = getCfg('bot_enabled', 'true') === 'true';
  const hayAlgunaKey = activos.length > 0;
  res.json({
    ok: hayAlgunaKey,
    enabled,
    proveedores: activos,
    status: !hayAlgunaKey
      ? 'Inactivo (Sin API Key — FAQ sin IA sigue activo)'
      : (!enabled ? 'Pausado' : (_ultimoErrorIA ? `Error IA: ${_ultimoErrorIA}` : `Operativo (${activos.join(' + ')}) · ${model}`)),
    ultimoError: _ultimoErrorIA || null,
    model,
    provider: activos[0] || 'Ninguno',
    disponibles: MODELOS_DINAMICOS.groq || [],
    freellmapi: MODELOS_DINAMICOS.freellmapi || [],
    autoValidacionActiva: getCfg('auto_validacion_modelos', 'true') === 'true',
    ultimaValidacion: getCfg('last_daily_model_check_time', 'Pendiente'),
    ultimoGanador: getCfg('last_daily_model_winner', ''),
    botActivo: enabled && hayAlgunaKey
  });
});

router.get('/validar-modelo', async (req, res) => {
  const modeloActual = getCfg('groq_model', 'openai/gpt-oss-120b');
  res.json({
    ok: true,
    modeloActivo: modeloActual,
    cambiado: false,
    autoValidacionActiva: getCfg('auto_validacion_modelos', 'true') === 'true',
    disponibles: MODELOS_DINAMICOS.groq || [],
    freellmapi: MODELOS_DINAMICOS.freellmapi || [],
    ultimaValidacion: getCfg('last_daily_model_check_time', 'Hoy'),
    ultimoGanador: getCfg('last_daily_model_winner', ''),
    mensaje: `Modelo "${modeloActual}" configurado.`
  });
});

router.post('/validar-y-actualizar', async (req, res) => {
  const r = await ejecutarValidacionDiariaModelos();
  res.json(r);
});

router.post('/auto-validacion', async (req, res) => {
  const enabled = req.body?.enabled !== false;
  const ejecutarAhora = req.body?.ejecutarAhora !== false;
  db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('auto_validacion_modelos', ?)`).run(enabled ? 'true' : 'false');
  if (enabled && ejecutarAhora) {
    const r = await ejecutarValidacionDiariaModelos();
    return res.json({ ...r, autoValidacionActiva: true });
  }
  res.json({
    ok: true,
    autoValidacionActiva: enabled,
    modeloActivo: getCfg('groq_model', 'openai/gpt-oss-120b'),
    ultimaValidacion: getCfg('last_daily_model_check_time', 'Pendiente')
  });
});

router.get('/modelos', (req, res) => {
  const salud = {};
  for (const [k, v] of ESTADO_SALUD_MODELOS.entries()) salud[k] = v;
  res.json({ ok: true, modelos: MODELOS_DINAMICOS, circuitBreaker: salud, lastSync: new Date().toISOString() });
});

router.post('/sincronizar-modelos', async (req, res) => {
  await sincronizarModelosDisponibles(true);
  res.json({ ok: true, modelos: MODELOS_DINAMICOS });
});

router.post('/toggle', (req, res) => {
  const { enabled } = req.body;
  db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('bot_enabled', ?)`).run(enabled ? 'true' : 'false');
  res.json({ ok: true, bot_enabled: enabled });
});

router.post('/chat', async (req, res) => {
  const { telefono, texto } = req.body;
  if (!telefono || !texto) return res.status(400).json({ error: 'telefono y texto requeridos' });
  const respuesta = await procesarMensaje(telefono, texto);
  res.json({ ok: true, respuesta });
});

module.exports = { router, procesarMensaje, ejecutarHerramienta, buildFallbackChain, obtenerLlavesIA };
