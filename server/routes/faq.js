'use strict';
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../services/audit_service');
const { generarResumenHorarioBot } = require('../services/horario_bot');

function normalizarTextoFaq(txt) {
  return String(txt || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!.,;:()"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCfgVal(clave, def) {
  const row = db.prepare(`SELECT valor FROM configuracion WHERE clave=?`).get(clave);
  return row && row.valor !== undefined && row.valor !== null && row.valor !== '' ? row.valor : def;
}

function interpolarVariablesFaq(plantilla) {
  const docRow = db.prepare(`SELECT nombre, nombre_corto FROM doctores WHERE activo=1 ORDER BY created_at ASC LIMIT 1`).get();
  const vars = {
    clinica_nombre: getCfgVal('clinica_nombre', process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas'),
    clinica_subtitulo: getCfgVal('clinica_subtitulo', process.env.CLINIC_SUBTITLE || 'Dra. Ariagnes Corona · Médico Psiquiatra'),
    clinica_ciudad: getCfgVal('clinica_ciudad', process.env.CLINIC_CITY || 'Maturín'),
    clinica_direccion: getCfgVal('clinica_direccion', process.env.CLINIC_ADDRESS || 'Dirección por confirmar en el panel'),
    clinica_telefono: getCfgVal('clinica_telefono', process.env.CLINIC_PHONE || ''),
    moneda: getCfgVal('clinica_moneda', process.env.CLINIC_CURRENCY || '$'),
    costo_consulta: getCfgVal('costo_consulta', process.env.CONSULTATION_COST || '40'),
    horario: getCfgVal('horario_texto', generarResumenHorarioBot()),
    doctora: docRow?.nombre || 'Dra. Ariagnes Corona'
  };

  return String(plantilla || '').replace(/\{([a-z0-9_]+)\}/gi, (_, k) => {
    const key = k.toLowerCase();
    return vars[key] !== undefined ? vars[key] : `{${k}}`;
  });
}

function esEmergenciaPsiquiatrica(texto) {
  const norm = normalizarTextoFaq(texto);
  if (!norm) return false;
  return /\b(suicid|matarme|quitarme la vida|hacerme dano|cortarme|morir|sobredosis|emergencia|urgencia|crisis)\b/i.test(norm);
}

function esSolicitudReservaIA(texto) {
  const norm = normalizarTextoFaq(texto);
  if (!norm) return false;
  const tieneAccionReserva = /\b(agendar|reservar|reserva|apartar|programar|reprogramar|reagendar|asistente virtual|opcion\s*6|disponibilidad|cupo|cupos|para el lunes|para el martes|para el miercoles|para el jueves|para el viernes|para manana|para hoy|quiero cita|quiero una cita|necesito cita|necesito una cita|sacar cita|pedir cita|reserva de cita)\b|\b(cambiar|cambio|mover|modificar|cancelar|borrar|eliminar|anular)\b.*\b(cita|citas|hora|horario|fecha|dia|turno|consulta|consultas)\b/i.test(norm);
  if (tieneAccionReserva) return true;

  // No desviar consultas puramente informativas (costo, horario, ubicación, pago) hacia el flujo de reserva IA
  const pideInfoFaq = /\b(costo|precio|precios|valor|cuanto|vale|tarifa|honorarios|ubicacion|direccion|donde|pago|pagar|metodo|metodos|transferencia|pago movil|horario|hora|dias|modalidad)\b/i.test(norm);
  if (pideInfoFaq) return false;

  return /\b(consulta|consultas|cita|citas)\b/i.test(norm);
}

function esSaludoOInicioMenu(texto) {
  const norm = normalizarTextoFaq(texto);
  if (!norm) return false;
  if (esEmergenciaPsiquiatrica(norm) || esSolicitudReservaIA(norm)) return false;
  return /^(hola+|buenas+|buen dia|buenos dias|buenas tardes|buenas noches|saludos|que tal|hey|info|informacion|menu|inicio|opciones|ayuda|start|ver menu|volver al menu|bot|activar bot|reactivar bot)$/i.test(norm);
}

// Detecta si el mensaje tiene intención explícita de agendar/cancelar cita o es una emergencia psiquiátrica.
function requiereAgenteIA(textoNorm) {
  if (!textoNorm) return false;
  return esSolicitudReservaIA(textoNorm) || esEmergenciaPsiquiatrica(textoNorm);
}

function formatearEmojiNumero(n) {
  const map = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
  return n >= 0 && n <= 10 ? map[n] : `*${n}.*`;
}

/**
 * Construye dinámicamente las opciones del menú de bienvenida a partir de
 * todas las respuestas automáticas activas + la última opción (Reserva con IA).
 */
function obtenerOpcionesMenuBienvenida() {
  const reglas = db.prepare(`
    SELECT * FROM respuestas_automaticas
    WHERE activo = 1
    ORDER BY prioridad ASC, id ASC
  `).all();

  const opciones = reglas.map((r, idx) => ({
    numero: idx + 1,
    tipo: 'faq',
    faq: r,
    titulo: r.titulo
  }));

  const numReserva = opciones.length + 1;
  opciones.push({
    numero: numReserva,
    tipo: 'reserva_ia',
    faq: null,
    titulo: 'Reservar cita para consulta (Asistente Virtual IA)'
  });

  return opciones;
}

const PLANTILLA_BIENVENIDA_DEFAULT = [
  '👋 ¡Hola{saludo_nombre}! Bienvenido(a) a *{clinica_nombre}* ({doctora}).',
  '¿En qué te podemos ayudar hoy?',
  '',
  '📋 *Consultas disponibles:*',
  '{opciones_menu}',
  '',
  '👉 Responde con el *número* de la opción o escribe tu pregunta.',
  '💡 _Escribe *menú* en cualquier momento para volver a ver estas opciones._'
].join('\n');

function construirBloqueOpcionesMenu() {
  const opciones = obtenerOpcionesMenuBienvenida();
  return opciones.map(op => {
    const num = formatearEmojiNumero(op.numero);
    return op.tipo === 'reserva_ia'
      ? `${num} 📅 *${op.titulo}*`
      : `${num} ${op.titulo}`;
  }).join('\n');
}

/**
 * Genera el mensaje de bienvenida usando la plantilla editable guardada en
 * configuracion (`mensaje_bienvenida_plantilla`) o la plantilla por defecto,
 * insertando dinámicamente `{opciones_menu}` con todas las respuestas activas
 * y la reserva de citas con IA como última opción.
 */
function construirMensajeBienvenida({ nombre = '', plantillaOverride = null } = {}) {
  const nombreLimpio = String(nombre || '').trim();
  const bloqueOpciones = construirBloqueOpcionesMenu();
  const plantillaGuardada = getCfgVal('mensaje_bienvenida_plantilla', '');
  const introCustom = getCfgVal('mensaje_bienvenida_intro', '');

  let base = plantillaOverride !== null
    ? String(plantillaOverride)
    : (plantillaGuardada && plantillaGuardada.trim() ? plantillaGuardada : PLANTILLA_BIENVENIDA_DEFAULT);

  if (plantillaOverride === null && (!plantillaGuardada || !plantillaGuardada.trim()) && introCustom) {
    base = [
      introCustom,
      '',
      '📋 *Consultas disponibles:*',
      '{opciones_menu}',
      '',
      '👉 Responde con el *número* de la opción o escribe tu pregunta.',
      '💡 _Escribe *menú* en cualquier momento para volver a ver estas opciones._'
    ].join('\n');
  }

  const conPlaceholders = base
    .replace(/\{saludo_nombre\}/gi, nombreLimpio ? ` *${nombreLimpio}*` : '')
    .replace(/\{nombre_paciente\}/gi, nombreLimpio || 'Paciente')
    .replace(/\{opciones_menu\}/gi, bloqueOpciones);

  return interpolarVariablesFaq(conPlaceholders);
}

/**
 * Resuelve si el usuario respondió un número del menú de bienvenida (ej: "1", "opcion 2", "#6").
 */
function resolverOpcionNumerica(textoOriginal) {
  const norm = normalizarTextoFaq(textoOriginal);
  if (!norm) return null;
  const m = norm.match(/^(?:opcion\s*|nro\s*|numero\s*|#\s*)?(\d{1,2})$/i);
  if (!m) return null;

  const num = parseInt(m[1], 10);
  if (isNaN(num) || num < 1) return null;

  const opciones = obtenerOpcionesMenuBienvenida();
  const encontrada = opciones.find(o => o.numero === num);
  if (!encontrada) {
    return { tipo: 'fuera_de_rango', numero: num, totalOpciones: opciones.length };
  }

  if (encontrada.tipo === 'faq') {
    const numReserva = opciones[opciones.length - 1]?.numero;
    const base = interpolarVariablesFaq(encontrada.faq.respuesta);
    return {
      tipo: 'faq',
      numero: num,
      faq: encontrada.faq,
      respuesta: `${base}\n\n_Escribe *menú* para ver todas las opciones o *${numReserva}* para reservar una cita._`
    };
  }

  return {
    tipo: 'reserva_ia',
    numero: num,
    totalOpciones: opciones.length
  };
}

/**
 * Busca una respuesta automática guardada en SQLite sin consumir tokens de IA.
 * @returns {{ matched: boolean, faq?: object, respuesta?: string, skippedReason?: string }}
 */
function buscarRespuestaAutomatica(textoOriginal) {
  const norm = normalizarTextoFaq(textoOriginal);
  if (!norm || norm.length < 2) return { matched: false };

  if (requiereAgenteIA(norm)) {
    return { matched: false, skippedReason: 'intent_requires_ai_tools' };
  }

  const reglas = db.prepare(`
    SELECT * FROM respuestas_automaticas
    WHERE activo = 1
    ORDER BY prioridad ASC, id ASC
  `).all();

  let mejorRegla = null;
  let mejorScore = 0;

  for (const r of reglas) {
    const kws = String(r.palabras_clave || '')
      .split(/[\n,;]+/)
      .map(k => normalizarTextoFaq(k))
      .filter(k => k.length >= 2);

    let score = 0;
    for (const kw of kws) {
      if (norm === kw) {
        score += 10;
      } else if (norm.includes(kw)) {
        score += kw.includes(' ') ? 5 : 3;
      }
    }

    if (score > mejorScore) {
      mejorScore = score;
      mejorRegla = r;
    }
  }

  if (!mejorRegla || mejorScore < 3) {
    return { matched: false };
  }

  return {
    matched: true,
    faq: mejorRegla,
    respuesta: interpolarVariablesFaq(mejorRegla.respuesta),
    score: mejorScore
  };
}

// GET /api/faq — listar todas las respuestas automáticas (sin IA)
router.get('/', (req, res) => {
  try {
    const items = db.prepare(`SELECT * FROM respuestas_automaticas ORDER BY prioridad ASC, id ASC`).all();
    res.json({ ok: true, items });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/faq — crear regla automática
router.post('/', (req, res) => {
  try {
    const { clave, titulo, palabras_clave, respuesta, prioridad, activo } = req.body;
    if (!titulo || !palabras_clave || !respuesta) {
      return res.status(400).json({ ok: false, error: 'titulo, palabras_clave y respuesta son obligatorios' });
    }
    const claveFinal = (clave && String(clave).trim())
      ? String(clave).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_')
      : normalizarTextoFaq(titulo).replace(/\s+/g, '_').slice(0, 32) + '_' + Date.now().toString().slice(-4);

    const r = db.prepare(`
      INSERT INTO respuestas_automaticas (clave, titulo, palabras_clave, respuesta, prioridad, activo)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      claveFinal,
      titulo.trim(),
      palabras_clave.trim(),
      respuesta.trim(),
      Number(prioridad || 50),
      activo === false || activo === 0 ? 0 : 1
    );
    const created = db.prepare(`SELECT * FROM respuestas_automaticas WHERE id=?`).get(r.lastInsertRowid);
    registrarAuditoria(req, {
      entidad: 'respuestas_automaticas',
      entidad_id: created.id,
      accion: 'crear',
      despues: created,
      detalle: `Respuesta automática "${created.titulo}" creada`
    });
    res.status(201).json({ ok: true, item: created });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// PUT /api/faq/:id — editar regla automática
router.put('/:id', (req, res) => {
  try {
    const id = req.params.id;
    const antes = db.prepare(`SELECT * FROM respuestas_automaticas WHERE id=?`).get(id);
    if (!antes) return res.status(404).json({ ok: false, error: 'Respuesta automática no encontrada' });

    const { titulo, palabras_clave, respuesta, prioridad, activo } = req.body;
    db.prepare(`
      UPDATE respuestas_automaticas SET
        titulo = ?,
        palabras_clave = ?,
        respuesta = ?,
        prioridad = ?,
        activo = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `).run(
      titulo !== undefined ? titulo.trim() : antes.titulo,
      palabras_clave !== undefined ? palabras_clave.trim() : antes.palabras_clave,
      respuesta !== undefined ? respuesta.trim() : antes.respuesta,
      prioridad !== undefined ? Number(prioridad) : antes.prioridad,
      activo !== undefined ? (activo ? 1 : 0) : antes.activo,
      id
    );
    const despues = db.prepare(`SELECT * FROM respuestas_automaticas WHERE id=?`).get(id);
    registrarAuditoria(req, {
      entidad: 'respuestas_automaticas',
      entidad_id: id,
      accion: 'actualizar',
      antes,
      despues,
      detalle: `Respuesta automática "${despues.titulo}" actualizada`
    });
    res.json({ ok: true, item: despues });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// DELETE /api/faq/:id — eliminar regla automática
router.delete('/:id', (req, res) => {
  try {
    const id = req.params.id;
    const antes = db.prepare(`SELECT * FROM respuestas_automaticas WHERE id=?`).get(id);
    if (!antes) return res.status(404).json({ ok: false, error: 'Respuesta automática no encontrada' });
    db.prepare(`DELETE FROM respuestas_automaticas WHERE id=?`).run(id);
    registrarAuditoria(req, {
      entidad: 'respuestas_automaticas',
      entidad_id: id,
      accion: 'eliminar',
      antes,
      detalle: `Respuesta automática "${antes.titulo}" eliminada`
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// GET /api/faq/bienvenida-preview — previsualizar el mensaje de bienvenida dinámico y plantilla editable
router.get('/bienvenida-preview', (req, res) => {
  try {
    const docRow = db.prepare(`SELECT nombre FROM doctores WHERE activo=1 ORDER BY created_at ASC LIMIT 1`).get();
    const plantillaGuardada = getCfgVal('mensaje_bienvenida_plantilla', '');
    const plantillaActiva = (plantillaGuardada && plantillaGuardada.trim()) ? plantillaGuardada : PLANTILLA_BIENVENIDA_DEFAULT;
    const bloqueOpciones = construirBloqueOpcionesMenu();
    const mensaje = construirMensajeBienvenida({ nombre: req.query.nombre || 'Paciente' });
    const opciones = obtenerOpcionesMenuBienvenida();
    const variables = {
      clinica_nombre: getCfgVal('clinica_nombre', process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas'),
      clinica_subtitulo: getCfgVal('clinica_subtitulo', process.env.CLINIC_SUBTITLE || 'Dra. Ariagnes Corona · Médico Psiquiatra'),
      clinica_ciudad: getCfgVal('clinica_ciudad', process.env.CLINIC_CITY || 'Maturín'),
      clinica_direccion: getCfgVal('clinica_direccion', process.env.CLINIC_ADDRESS || 'Dirección por confirmar en el panel'),
      clinica_telefono: getCfgVal('clinica_telefono', process.env.CLINIC_PHONE || ''),
      moneda: getCfgVal('clinica_moneda', process.env.CLINIC_CURRENCY || '$'),
      costo_consulta: getCfgVal('costo_consulta', process.env.CONSULTATION_COST || '40'),
      horario: getCfgVal('horario_texto', generarResumenHorarioBot()),
      doctora: docRow?.nombre || 'Dra. Ariagnes Corona'
    };
    res.json({
      ok: true,
      mensaje,
      plantilla: plantillaActiva,
      plantillaDefault: PLANTILLA_BIENVENIDA_DEFAULT,
      bloqueOpciones,
      variables,
      opciones
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/faq/probar — simular qué respondería el motor sin gastar IA
router.post('/probar', (req, res) => {
  const { texto } = req.body || {};
  const txt = String(texto || '').trim();

  if (esSaludoOInicioMenu(txt)) {
    return res.json({
      ok: true,
      matched: true,
      modo: 'bienvenida',
      faq: { titulo: 'Menú de Bienvenida Automático', clave: 'bienvenida' },
      respuesta: construirMensajeBienvenida()
    });
  }

  const numMatch = resolverOpcionNumerica(txt);
  if (numMatch) {
    if (numMatch.tipo === 'faq') {
      return res.json({
        ok: true,
        matched: true,
        modo: 'opcion_numerica',
        faq: numMatch.faq,
        respuesta: numMatch.respuesta
      });
    }
    if (numMatch.tipo === 'reserva_ia') {
      return res.json({
        ok: true,
        matched: false,
        skippedReason: `Opción ${numMatch.numero} (Reserva de citas): activa el Agente IA con Google Calendar`
      });
    }
  }

  const resultado = buscarRespuestaAutomatica(txt);
  res.json({ ok: true, ...resultado });
});

module.exports = router;
module.exports.buscarRespuestaAutomatica = buscarRespuestaAutomatica;
module.exports.interpolarVariablesFaq = interpolarVariablesFaq;
module.exports.obtenerOpcionesMenuBienvenida = obtenerOpcionesMenuBienvenida;
module.exports.construirMensajeBienvenida = construirMensajeBienvenida;
module.exports.resolverOpcionNumerica = resolverOpcionNumerica;
module.exports.esSaludoOInicioMenu = esSaludoOInicioMenu;
module.exports.esSolicitudReservaIA = esSolicitudReservaIA;
module.exports.esEmergenciaPsiquiatrica = esEmergenciaPsiquiatrica;
