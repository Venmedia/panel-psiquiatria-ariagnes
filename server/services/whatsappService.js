'use strict';
const db = require('../db');
const { telefonoDeJid, buscarPacientePorTelefono, normalizarTelefono } = require('./pacienteService');

const _autoSentMsgIds = new Map();
const _autoEchoTexts = new Map();

function limpiarCacheEnviosAuto() {
  const ahora = Date.now();
  for (const [k, exp] of _autoSentMsgIds.entries()) {
    if (exp < ahora) _autoSentMsgIds.delete(k);
  }
  for (const [k, exp] of _autoEchoTexts.entries()) {
    if (exp < ahora) _autoEchoTexts.delete(k);
  }
}

function marcarEchoAuto(telefono, texto) {
  limpiarCacheEnviosAuto();
  const sub10 = String(telefono || '').replace(/\D/g, '').slice(-10);
  if (!sub10) return;
  const normTxt = String(texto || '').trim().slice(0, 180);
  if (normTxt) _autoEchoTexts.set(`${sub10}|${normTxt}`, Date.now() + 25000);
}

function registrarMsgIdAutomatico(msgId) {
  if (!msgId) return;
  _autoSentMsgIds.set(String(msgId), Date.now() + 15 * 60 * 1000);
}

function esMensajeAutomatico({ msgId, telefono, texto } = {}) {
  limpiarCacheEnviosAuto();
  if (msgId && _autoSentMsgIds.has(String(msgId))) return true;
  const sub10 = String(telefono || '').replace(/\D/g, '').slice(-10);
  const normTxt = String(texto || '').trim().slice(0, 180);
  if (sub10 && normTxt && _autoEchoTexts.has(`${sub10}|${normTxt}`)) return true;
  return false;
}

const BASE  = () => process.env.EVOLUTION_BASE_URL || 'http://127.0.0.1:8095';
const KEY   = () => process.env.EVOLUTION_API_KEY  || '';
const INST  = () => process.env.EVOLUTION_INSTANCE || 'psiquiatria_ariagnes';

function esNombreValido(n) {
  if (!n || typeof n !== 'string') return false;
  const trimmed = n.trim();
  const s = trimmed.toLowerCase();
  if (!s || ['você', 'voce', 'you', 'null', 'undefined', '—', '?'].includes(s)) return false;
  // Evitar tomar un LID o número crudo de >= 7 dígitos como nombre de persona
  if (/^\+?\d[\d\s\-()]{5,}$/.test(trimmed)) return false;
  return true;
}

function normalizarJidReal(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  if (s.includes('@s.whatsapp.net')) return s;
  if (!s.includes('@')) {
    const digits = s.replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 13) return `${digits}@s.whatsapp.net`;
  }
  return null;
}

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mensajes_wa_evo (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      msg_id       TEXT UNIQUE,
      jid          TEXT NOT NULL,
      jid_real     TEXT,
      from_me      INTEGER NOT NULL DEFAULT 0,
      push_name    TEXT,
      tipo         TEXT DEFAULT 'text',
      texto        TEXT,
      media_url    TEXT,
      mime_type    TEXT,
      caption      TEXT,
      ts           INTEGER,
      created_at   TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_mwa_jid ON mensajes_wa_evo(jid);
    CREATE INDEX IF NOT EXISTS idx_mwa_ts  ON mensajes_wa_evo(ts DESC);
    CREATE TABLE IF NOT EXISTS jid_lid_map (
      lid      TEXT PRIMARY KEY,
      jid_real TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
} catch(e) { console.error('Schema whatsappService:', e.message); }

async function fetchConTimeout(url, options = {}, timeoutMs = 30000) {
  const { default: fetch } = await import('node-fetch');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function evo(method, endpoint, body, timeoutMs = 25000) {
  const url = `${BASE()}/message/${endpoint}`;
  const res = await fetchConTimeout(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
    body: body ? JSON.stringify(body) : undefined
  }, timeoutMs);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Evolution API ${res.status}: ${txt}`);
  }
  return res.json();
}

function resolverJid(jid) {
  if (!jid) return null;
  if (jid.includes('@s.whatsapp.net') || jid.includes('@g.us')) return jid;
  const row = db.prepare(`SELECT jid_real FROM jid_lid_map WHERE lid=?`).get(jid);
  return row ? row.jid_real : jid;
}

function desenvolverMensaje(msg, depth = 0) {
  if (!msg || typeof msg !== 'object' || depth > 4) return msg;
  if (msg.deviceSentMessage?.message) return desenvolverMensaje(msg.deviceSentMessage.message, depth + 1);
  if (msg.ephemeralMessage?.message) return desenvolverMensaje(msg.ephemeralMessage.message, depth + 1);
  if (msg.viewOnceMessage?.message) return desenvolverMensaje(msg.viewOnceMessage.message, depth + 1);
  if (msg.viewOnceMessageV2?.message) return desenvolverMensaje(msg.viewOnceMessageV2.message, depth + 1);
  if (msg.viewOnceMessageV2Extension?.message) return desenvolverMensaje(msg.viewOnceMessageV2Extension.message, depth + 1);
  if (msg.documentWithCaptionMessage?.message) return desenvolverMensaje(msg.documentWithCaptionMessage.message, depth + 1);
  if (msg.editedMessage?.message) return desenvolverMensaje(msg.editedMessage.message, depth + 1);
  return msg;
}

function normalizarTimestamp(tsNum) {
  if (!tsNum) return Math.floor(Date.now() / 1000);
  let raw = typeof tsNum === 'object' ? (tsNum.low ?? tsNum.seconds ?? 0) : Number(tsNum);
  if (!Number.isFinite(raw) || raw <= 0) return Math.floor(Date.now() / 1000);
  if (raw > 1e12) raw = Math.floor(raw / 1000);
  return Math.floor(raw);
}

function extraerTextoMensaje(rawMsg) {
  const msg = desenvolverMensaje(rawMsg);
  if (!msg) return { texto: '', tipo: 'text' };
  if (msg.conversation) return { texto: msg.conversation, tipo: 'text' };
  if (msg.extendedTextMessage?.text) return { texto: msg.extendedTextMessage.text, tipo: 'text' };
  if (msg.imageMessage) return { texto: msg.imageMessage.caption || '', tipo: 'image', mediaUrl: msg.imageMessage.url, mimeType: msg.imageMessage.mimetype };
  if (msg.videoMessage) return { texto: msg.videoMessage.caption || '', tipo: 'video', mediaUrl: msg.videoMessage.url, mimeType: msg.videoMessage.mimetype };
  if (msg.audioMessage) return { texto: '', tipo: 'audio', mediaUrl: msg.audioMessage.url, mimeType: msg.audioMessage.mimetype };
  if (msg.documentMessage) return { texto: msg.documentMessage.title || msg.documentMessage.fileName || '', tipo: 'document', mediaUrl: msg.documentMessage.url, mimeType: msg.documentMessage.mimetype };
  if (msg.stickerMessage) return { texto: '', tipo: 'sticker', mediaUrl: msg.stickerMessage.url };
  if (msg.reactionMessage) return { texto: msg.reactionMessage.text || '', tipo: 'reaction' };
  if (msg.locationMessage) return { texto: `📍 ${msg.locationMessage.degreesLatitude},${msg.locationMessage.degreesLongitude}`, tipo: 'location' };
  if (msg.contactMessage) return { texto: msg.contactMessage.displayName || '📇 Contacto', tipo: 'contact' };
  if (msg.templateMessage || msg.buttonsMessage) return { texto: msg.templateMessage?.hydratedTemplate?.hydratedContentText || msg.buttonsMessage?.contentText || '', tipo: 'template' };
  if (msg.listMessage) return { texto: msg.listMessage.description || msg.listMessage.title || '', tipo: 'list' };
  return { texto: '', tipo: 'unknown' };
}

function esJidIndividual(jid) {
  if (!jid || typeof jid !== 'string') return false;
  if (jid.includes('@g.us')) return false; // Grupos
  if (jid.includes('@newsletter')) return false; // Canales
  if (jid.includes('@broadcast')) return false; // Listas de difusión
  if (jid.includes('status@')) return false; // Estados
  if (jid.includes('@call')) return false;
  if (jid === '584120000000@s.whatsapp.net') return false; // Probe interno del panel
  return true;
}

function persistirMensaje(payload, opts = {}) {
  try {
    const data = payload?.data || payload;
    const key = data?.key || {};
    const jid = key?.remoteJid || data?.remoteJid || '';
    const msgId = key?.id || data?.id || null;
    const jidReal = normalizarJidReal(key?.remoteJidAlt)
      || normalizarJidReal(key?.participantAlt)
      || normalizarJidReal(data?.remoteJidAlt)
      || normalizarJidReal(key?.senderPn)
      || normalizarJidReal(data?.senderPn)
      || null;
    const fromMe = key?.fromMe ? 1 : 0;
    const pushNameRaw = data?.pushName || '';
    const pushName = esNombreValido(pushNameRaw) ? pushNameRaw.trim() : '';
    const ts = normalizarTimestamp(data?.messageTimestamp || null);
    
    // Ignorar si no es una persona individual
    if (!esJidIndividual(jid)) return;

    if (jid.includes('@lid') && jidReal) {
      try { db.prepare(`INSERT OR REPLACE INTO jid_lid_map (lid, jid_real, updated_at) VALUES (?, ?, datetime('now'))`).run(jid, jidReal); } catch(e) {}
    }

    const jidEfectivo = jidReal || resolverJid(jid) || jid;
    const telMsg = jidEfectivo.includes('@s.whatsapp.net') ? telefonoDeJid(jidEfectivo) : '';
    const paciente = telMsg ? buscarPacientePorTelefono(telMsg) : null;

    const msgContent = data?.message || {};
    const unwrapped = desenvolverMensaje(msgContent);
    if (unwrapped?.protocolMessage && (unwrapped.protocolMessage.type === 0 || unwrapped.protocolMessage.type === 'REVOKE' || unwrapped.protocolMessage.type === 'MESSAGE_REVOKE')) {
      return;
    }
    const { texto, tipo, mediaUrl, mimeType, caption } = extraerTextoMensaje(msgContent);

    if (!fromMe && esNombreValido(pushName) && jidEfectivo.includes('@s.whatsapp.net')) {
      const tel = jidEfectivo.replace('@s.whatsapp.net', '');
      try {
        const exists = db.prepare(`SELECT id FROM contactos_wa WHERE jid=?`).get(jidEfectivo);
        if (exists) db.prepare(`UPDATE contactos_wa SET push_name=?, updated_at=datetime('now') WHERE jid=?`).run(pushName, jidEfectivo);
        else db.prepare(`INSERT INTO contactos_wa (jid, telefono, push_name) VALUES (?,?,?)`).run(jidEfectivo, tel, pushName);
      } catch(e) {}
    }

    const resolvedRealToStore = jidReal || (jidEfectivo.includes('@s.whatsapp.net') ? jidEfectivo : null);
    const insertInfo = db.prepare(`
      INSERT OR IGNORE INTO mensajes_wa_evo
        (msg_id, jid, jid_real, from_me, push_name, tipo, texto, media_url, mime_type, caption, ts)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
    `).run(msgId, jid, resolvedRealToStore, fromMe, pushName, tipo, texto || '', mediaUrl || null, mimeType || null, caption || null, ts);

    if (!insertInfo.changes && msgId && resolvedRealToStore) {
      try {
        db.prepare(`UPDATE mensajes_wa_evo SET jid_real = COALESCE(jid_real, ?) WHERE msg_id = ?`).run(resolvedRealToStore, msgId);
      } catch(e) {}
    }

    if (!opts.skipMensajesWa && texto && !fromMe && insertInfo.changes > 0 && telMsg) {
      try {
        db.prepare(`INSERT INTO mensajes_wa (paciente_id, telefono, direccion, texto) VALUES (?, ?, 'in', ?)`)
          .run(paciente?.id || null, telMsg, texto);
      } catch(e) {}
    }
  } catch(e) {
    console.error('persistirMensaje error:', e.message);
  }
}

async function enviarMensaje(telefono, texto, opts = {}) {
  if (!opts.esHumano) marcarEchoAuto(telefono, texto);
  const resp = await evo('POST', `sendText/${INST()}`, { number: telefono, text: texto }, 10000);
  if (!opts.esHumano) {
    registrarMsgIdAutomatico(extraerMsgIdRespuesta(resp));
  }
  return resp;
}

async function enviarMedia(telefono, base64Data, mimeType = 'image/png', caption = '', fileName = 'recipe.png', opts = {}) {
  const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '');
  const mediatype = mimeType.startsWith('image') ? 'image' : 'document';
  if (!opts.esHumano) marcarEchoAuto(telefono, caption);
  const resp = await evo('POST', `sendMedia/${INST()}`, {
    number: telefono, mediatype, mimetype: mimeType,
    caption, media: cleanBase64, fileName
  }, 35000);
  if (!opts.esHumano) {
    registrarMsgIdAutomatico(extraerMsgIdRespuesta(resp));
  }
  return resp;
}

function extraerMsgIdRespuesta(resp) {
  return resp?.key?.id || resp?.data?.key?.id || resp?.message?.key?.id || resp?.id || resp?.messageId || null;
}

function formatearHora12Simple(hora24) {
  if (!hora24 || !String(hora24).includes(':')) return hora24 || '—';
  const [hStr, mStr] = String(hora24).slice(0, 5).split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(h) || isNaN(m)) return hora24;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : (h % 12);
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

async function notificarSecretariaWhatsApp(mensaje) {
  try {
    const raw = db.prepare(`SELECT valor FROM configuracion WHERE clave='secretaria_wa'`).get()?.valor
      || process.env.SECRETARIA_WA || '';
    const secTel = normalizarTelefono(raw);
    if (!secTel || secTel.length < 8) return false;
    const resp = await enviarMensaje(secTel, mensaje, { esHumano: false });
    const msgId = extraerMsgIdRespuesta(resp) || ('sec_' + Date.now());
    const jid = `${secTel}@s.whatsapp.net`;
    const ts = Math.floor(Date.now() / 1000);
    try {
      db.prepare(`
        INSERT OR IGNORE INTO mensajes_wa_evo (msg_id, jid, jid_real, from_me, tipo, texto, ts)
        VALUES (?, ?, ?, 1, 'text', ?, ?)
      `).run(msgId, jid, jid, mensaje, ts);
    } catch (e) {}
    try {
      db.prepare(`INSERT INTO mensajes_wa (paciente_id, telefono, direccion, texto) VALUES (NULL, ?, 'out', ?)`)
        .run(secTel, mensaje);
    } catch (e) {}
    console.log(`[Secretaria WA] ✓ Notificación enviada a ${secTel}`);
    return true;
  } catch (e) {
    console.warn('[Secretaria WA] Error notificando:', e.message);
    return false;
  }
}

async function notificarEventoCitaSecretaria({ evento = 'creada', citaId, paciente = {}, fecha, hora, tratNombre = 'Consulta Psiquiátrica', doctorNombre = 'Dra. Ariagnes Corona', origen = 'Panel', nota = '', detalleExtra = '' }) {
  const pacNom = `${paciente.nombre || ''} ${paciente.apellido || ''}`.trim() || 'Paciente';
  const pacCi = paciente.cedula && !String(paciente.cedula).startsWith('SIN-CI-') ? paciente.cedula : 'No registrada';
  const pacTel = paciente.telefono ? `+${normalizarTelefono(paciente.telefono) || paciente.telefono}` : '—';
  const hora12 = formatearHora12Simple(hora);
  const horarioTexto = hora ? `${hora12} (${String(hora).slice(0, 5)})` : '—';

  const titulos = {
    creada:       `📅 *NUEVA CITA REGISTRADA (${origen.toUpperCase()})* (#${citaId || '—'})`,
    confirmada:   `✅ *CITA CONFIRMADA (${origen.toUpperCase()})* (#${citaId || '—'})`,
    reprogramada: `🔄 *CITA MODIFICADA / REPROGRAMADA (${origen.toUpperCase()})* (#${citaId || '—'})`,
    cancelada:    `🚫 *CITA CANCELADA (${origen.toUpperCase()})* (#${citaId || '—'})`,
    eliminada:    `🗑️ *CITA ELIMINADA (${origen.toUpperCase()})* (#${citaId || '—'})`
  };

  const pie = evento === 'creada'
    ? `⏳ _Pendiente por validar y confirmar con el paciente._`
    : `ℹ️ _Registro actualizado en el sistema del consultorio._`;

  const lineas = [
    titulos[evento] || titulos.creada,
    `👤 *Nombre y Apellido:* ${pacNom}`,
    `🪪 *Cédula:* ${pacCi}`,
    `📱 *Teléfono:* ${pacTel}`,
    `🗓️ *Fecha:* ${fecha || '—'}`,
    `⏰ *Horario:* ${horarioTexto}`,
    `🩺 *Consulta:* ${tratNombre} · ${doctorNombre}`
  ];
  if (nota) lineas.push(`📝 *Nota:* ${nota}`);
  if (detalleExtra) lineas.push(`📌 *Detalle:* ${detalleExtra}`);
  lineas.push('', pie);

  return notificarSecretariaWhatsApp(lineas.join('\n'));
}

function actualizarEstadoMensaje(payload) {
  try {
    const data = payload?.data || payload;
    const items = Array.isArray(data) ? data : (data?.messages || [data]);
    for (const item of items) {
      const id = item?.key?.id || item?.id || item?.messageId;
      if (!id) continue;
      const raw = item?.status ?? item?.update?.status ?? item?.message?.status ?? item?.ack;
      const status = String(raw || '').toLowerCase();
      const num = Number(raw);
      const leido = status.includes('read') || status.includes('played') || num >= 4;
      const entregado = leido || status.includes('delivery') || status.includes('delivered') || num >= 3;
      if (!entregado && !leido) continue;
      const now = new Date().toISOString();
      if (entregado) {
        db.prepare(`UPDATE recordatorios SET estado='entregado', delivered_at=COALESCE(delivered_at, ?) WHERE message_id=?`).run(now, id);
        db.prepare(`
          UPDATE citas SET confirmacion_estado=CASE WHEN confirmacion_estado='confirmada' THEN confirmacion_estado ELSE 'entregada' END,
            confirmacion_entregada_at=COALESCE(confirmacion_entregada_at, ?)
          WHERE confirmacion_msg_id=?
        `).run(now, id);
      }
      if (leido) {
        db.prepare(`UPDATE recordatorios SET estado='leido', read_at=COALESCE(read_at, ?) WHERE message_id=?`).run(now, id);
        db.prepare(`
          UPDATE citas SET confirmacion_estado=CASE WHEN confirmacion_estado='confirmada' THEN confirmacion_estado ELSE 'leida' END,
            confirmacion_leida_at=COALESCE(confirmacion_leida_at, ?)
          WHERE confirmacion_msg_id=?
        `).run(now, id);
      }
    }
  } catch(e) {
    console.error('actualizarEstadoMensaje error:', e.message);
  }
}

module.exports = {
  BASE, KEY, INST,
  fetchConTimeout, evo, resolverJid, desenvolverMensaje, normalizarTimestamp, extraerTextoMensaje, persistirMensaje,
  enviarMensaje, enviarMedia, extraerMsgIdRespuesta, actualizarEstadoMensaje,
  esJidIndividual, esNombreValido, normalizarJidReal,
  esMensajeAutomatico, registrarMsgIdAutomatico, notificarSecretariaWhatsApp, notificarEventoCitaSecretaria
};
