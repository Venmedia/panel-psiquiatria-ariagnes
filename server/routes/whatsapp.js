'use strict';
const router = require('express').Router();
const fs     = require('fs');
const db     = require('../db');
const { execFile, spawnSync } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const DOCKER_BIN = (process.platform === 'win32' && fs.existsSync('C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe'))
  ? 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe'
  : 'docker';

const {
  BASE, KEY, INST, fetchConTimeout, resolverJid, desenvolverMensaje, normalizarTimestamp, extraerTextoMensaje,
  persistirMensaje, enviarMensaje, enviarMedia, extraerMsgIdRespuesta, actualizarEstadoMensaje,
  esJidIndividual, esNombreValido, normalizarJidReal, esMensajeAutomatico
} = require('../services/whatsappService');
const { normalizarTelefono, telefonoDeJid, buscarPacientePorTelefono } = require('../services/pacienteService');
const { getChatControl, setChatControl, getPauseMinConfig } = require('../services/chatControlService');

const HISTORY_SYNC_TTL_MS = 60000;
const _historySyncAt = new Map();
const _recentPanelSends = new Map();
let _evoDbChatsCache = { at: 0, limit: 0, rows: [] };

function registrarEnvioPanel(tel) {
  const sub10 = String(tel || '').replace(/\D/g, '').slice(-10);
  if (sub10.length >= 7) _recentPanelSends.set(sub10, Date.now());
}

function toArray(raw) {
  return raw?.messages?.records || raw?.messages || raw?.records || raw?.data || raw?.chats || raw?.contacts || (Array.isArray(raw) ? raw : []);
}

function sqlQuote(v) {
  return String(v || '').replace(/'/g, "''");
}

async function execEvolutionSqlRaw(sql) {
  try {
    if (process.platform === 'win32') {
      const res = spawnSync(
        DOCKER_BIN,
        ['exec', '-i', 'evolution-db', 'psql', '-U', 'evolution', '-d', 'evolution', '-tA'],
        { input: sql, encoding: 'utf8', timeout: 6000, maxBuffer: 5 * 1024 * 1024 }
      );
      if (res.error || res.status !== 0) return { ok: false, stdout: '' };
      return { ok: true, stdout: String(res.stdout || '').trim() };
    }
    const b64 = Buffer.from(sql, 'utf8').toString('base64');
    const cmd = `printf %s '${b64}' | base64 -d | docker exec -i evolution-db sh -lc 'PGPASSWORD=$POSTGRES_PASSWORD psql -U $POSTGRES_USER -d $POSTGRES_DB -tA'`;
    const { stdout } = await execFileAsync('sh', ['-lc', cmd], { timeout: 9000, maxBuffer: 5 * 1024 * 1024 });
    return { ok: true, stdout: String(stdout || '').trim() };
  } catch(e) {
    return { ok: false, stdout: '' };
  }
}

async function runEvolutionSql(sql) {
  const { ok, stdout } = await execEvolutionSqlRaw(sql);
  if (!ok || !stdout) return [];
  try { return JSON.parse(stdout); } catch(e) { return []; }
}

function colectarIdentificadoresChat(jidInput, telInput) {
  const rawJid = String(jidInput || '').trim();
  const jidResuelto = rawJid ? (resolverJid(rawJid) || rawJid) : '';
  const digits = String(telInput || (jidResuelto.includes('@s.whatsapp.net') ? jidResuelto.split('@')[0] : '') || '').replace(/\D/g, '');
  const sub10 = digits.length >= 7 ? digits.slice(-10) : '';
  const jidPrincipal = (sub10 && !jidResuelto.includes('@s.whatsapp.net'))
    ? `${normalizarTelefono(digits)}@s.whatsapp.net`
    : (jidResuelto || rawJid);

  const jids = new Set([rawJid, jidResuelto, jidPrincipal].filter(j => j && esJidIndividual(j)));
  if (digits.length >= 7) {
    const telNorm = normalizarTelefono(digits);
    if (telNorm) jids.add(`${telNorm}@s.whatsapp.net`);
  }

  try {
    const conds = [];
    const params = [];
    for (const j of Array.from(jids)) {
      conds.push('lid = ?', 'jid_real = ?');
      params.push(j, j);
    }
    if (sub10) {
      conds.push('jid_real LIKE ?');
      params.push(`%${sub10}%`);
    }
    if (conds.length) {
      const rows = db.prepare(`SELECT lid, jid_real FROM jid_lid_map WHERE ${conds.join(' OR ')}`).all(...params);
      for (const r of rows) {
        if (r.lid) jids.add(r.lid);
        if (r.jid_real) jids.add(r.jid_real);
      }
    }
    if (sub10) {
      const evoRows = db.prepare(`
        SELECT DISTINCT jid, jid_real FROM mensajes_wa_evo
        WHERE (jid LIKE ? OR jid_real LIKE ?) AND jid NOT LIKE '%@g.us%'
      `).all(`%${sub10}%`, `%${sub10}%`);
      for (const r of evoRows) {
        if (r.jid && esJidIndividual(r.jid)) jids.add(r.jid);
        if (r.jid_real && esJidIndividual(r.jid_real)) jids.add(r.jid_real);
      }
    }
  } catch(e) {}

  return { jids, tel: digits ? normalizarTelefono(digits) : '', sub10, jidPrincipal };
}

function eliminarChatLocal({ jid, telefono }) {
  const { jids, tel, sub10, jidPrincipal } = colectarIdentificadoresChat(jid, telefono);
  const jidArr = Array.from(jids);
  let deletedMsgs = 0;

  if (jidArr.length) {
    const ph = jidArr.map(() => '?').join(',');
    const res1 = db.prepare(`DELETE FROM mensajes_wa_evo WHERE jid IN (${ph}) OR jid_real IN (${ph})`).run(...jidArr, ...jidArr);
    deletedMsgs += res1.changes || 0;
    for (const j of jidArr) _historySyncAt.delete(j);
  }
  if (sub10) {
    const res2 = db.prepare(`
      DELETE FROM mensajes_wa_evo
      WHERE (jid LIKE ? OR jid_real LIKE ?) AND jid NOT LIKE '%@g.us%' AND jid_real NOT LIKE '%@g.us%'
    `).run(`%${sub10}%`, `%${sub10}%`);
    deletedMsgs += res2.changes || 0;
    db.prepare(`DELETE FROM mensajes_wa WHERE replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(',''),')','') LIKE ?`).run(`%${sub10}`);
    db.prepare(`DELETE FROM chat_sesiones_bot WHERE replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(',''),')','') LIKE ?`).run(`%${sub10}`);
    _recentPanelSends.delete(sub10);
  }
  _evoDbChatsCache = { at: 0, limit: 0, rows: [] };
  return { ok: true, jid: jidPrincipal, tel, sub10, deletedMsgs };
}

async function eliminarChatBidireccional({ jid, telefono }) {
  const { jids, tel, sub10, jidPrincipal } = colectarIdentificadoresChat(jid, telefono);
  const targets = new Set(jids);
  const inst = sqlQuote(INST());

  // Buscar remoteJids activos y último mensaje en Evolution Postgres para archivar/limpiar en el móvil
  const conds = [];
  for (const j of targets) {
    const qj = sqlQuote(j);
    conds.push(`"remoteJid" = '${qj}'`);
  }
  if (sub10) {
    conds.push(`("remoteJid" LIKE '%${sqlQuote(sub10)}%' AND "remoteJid" NOT LIKE '%@g.us')`);
  }

  let archived = 0;
  if (conds.length) {
    const msgConds = [];
    for (const j of targets) {
      const qj = sqlQuote(j);
      msgConds.push(`key->>'remoteJid' = '${qj}'`, `key->>'remoteJidAlt' = '${qj}'`);
    }
    if (sub10) {
      const s10 = sqlQuote(sub10);
      msgConds.push(`(key->>'remoteJid' LIKE '%${s10}%' AND key->>'remoteJid' NOT LIKE '%@g.us')`, `(key->>'remoteJidAlt' LIKE '%${s10}%')`);
    }

    const latestSql = `
WITH inst AS (SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1)
SELECT coalesce(json_agg(row_to_json(t)), '[]'::json)
FROM (
  SELECT DISTINCT ON (key->>'remoteJid')
    key->>'remoteJid' AS "remoteJid",
    key,
    "messageTimestamp"
  FROM "Message"
  WHERE "instanceId" = (SELECT id FROM inst)
    AND (${msgConds.join(' OR ')})
  ORDER BY key->>'remoteJid', "messageTimestamp" DESC
) t;`;
    const latestMsgs = await runEvolutionSql(latestSql);
    for (const m of latestMsgs) {
      if (m.remoteJid && esJidIndividual(m.remoteJid)) targets.add(m.remoteJid);
    }

    const chatRows = await runEvolutionSql(`
WITH inst AS (SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1)
SELECT coalesce(json_agg("remoteJid"), '[]'::json)
FROM "Chat"
WHERE "instanceId" = (SELECT id FROM inst) AND (${conds.join(' OR ')});`);
    for (const rj of chatRows) {
      if (rj && esJidIndividual(rj)) targets.add(rj);
    }

    // Archivar / limpiar en WhatsApp vía Evolution API
    const msgByJid = new Map(latestMsgs.map(m => [m.remoteJid, m]));
    for (const targetJid of Array.from(targets)) {
      const lm = msgByJid.get(targetJid);
      const payload = lm
        ? { lastMessage: { key: lm.key, messageTimestamp: lm.messageTimestamp }, chat: targetJid, archive: true }
        : { chat: targetJid, archive: true };
      try {
        const resp = await fetchConTimeout(`${BASE()}/chat/archiveChat/${INST()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: KEY() },
          body: JSON.stringify(payload)
        }, 5000);
        if (resp.ok) archived++;
      } catch(e) {}
    }

    // Borrar de Postgres interno de Evolution API para que no reaparezca tras refrescar
    const delTargets = Array.from(targets).filter(esJidIndividual).map(j => `'${sqlQuote(j)}'`);
    if (delTargets.length) {
      const inList = delTargets.join(',');
      await execEvolutionSqlRaw(`
WITH inst AS (SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1)
DELETE FROM "Message"
WHERE "instanceId" = (SELECT id FROM inst)
  AND (key->>'remoteJid' IN (${inList}) OR key->>'remoteJidAlt' IN (${inList}));
WITH inst AS (SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1)
DELETE FROM "Chat"
WHERE "instanceId" = (SELECT id FROM inst)
  AND "remoteJid" IN (${inList});`);
    }
  }

  const localRes = eliminarChatLocal({ jid: jidPrincipal || jid, telefono });
  notificarClientes({
    tipo: 'chat_eliminado',
    jid: localRes.jid,
    jidReal: localRes.jid,
    telefono: localRes.tel,
    sub10: localRes.sub10
  });
  return { ...localRes, archived };
}

async function revocarMensajeBidireccional(revokedId, remoteJid = '') {
  if (!revokedId) return false;
  try {
    db.prepare(`DELETE FROM mensajes_wa_evo WHERE msg_id = ?`).run(revokedId);
  } catch(e) {}
  try {
    const inst = sqlQuote(INST());
    const qId = sqlQuote(revokedId);
    await execEvolutionSqlRaw(`
WITH inst AS (SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1)
DELETE FROM "Message"
WHERE "instanceId" = (SELECT id FROM inst)
  AND key->>'id' = '${qId}';`);
  } catch(e) {}
  _evoDbChatsCache = { at: 0, limit: 0, rows: [] };
  notificarClientes({
    tipo: 'mensaje_eliminado',
    jid: remoteJid,
    jidReal: remoteJid ? (resolverJid(remoteJid) || remoteJid) : '',
    msgIds: [revokedId]
  });
  return true;
}

function propagarJidRealEnMensajes() {
  try {
    const res = db.prepare(`
      UPDATE mensajes_wa_evo
      SET jid_real = (SELECT m.jid_real FROM jid_lid_map m WHERE m.lid = mensajes_wa_evo.jid)
      WHERE jid LIKE '%@lid'
        AND (jid_real IS NULL OR jid_real = '' OR jid_real NOT LIKE '%@s.whatsapp.net%')
        AND EXISTS (SELECT 1 FROM jid_lid_map m WHERE m.lid = mensajes_wa_evo.jid)
    `).run();
    return res.changes || 0;
  } catch(e) {
    return 0;
  }
}

async function consultarChatsEvolutionDb(limit = 20) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 500);
  if (Date.now() - _evoDbChatsCache.at < 20000 && _evoDbChatsCache.limit >= safeLimit) {
    return _evoDbChatsCache.rows.slice(0, safeLimit);
  }
  const inst = sqlQuote(INST());
  const sql = `
WITH inst AS (
  SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1
),
latest AS (
  SELECT
    key->>'remoteJid' AS raw_jid,
    coalesce(key->>'remoteJidAlt', key->>'remoteJid') AS resolved_jid,
    key, message, "pushName", "messageType", "messageTimestamp",
    row_number() OVER (PARTITION BY key->>'remoteJid' ORDER BY "messageTimestamp" DESC) AS rn
  FROM "Message"
  WHERE "instanceId" = (SELECT id FROM inst)
)
SELECT coalesce(json_agg(row_to_json(t)), '[]'::json)
FROM (
  SELECT
    l.raw_jid AS jid,
    l.resolved_jid AS "jidReal",
    l.key,
    l.message,
    coalesce(l."pushName", c.name, ct."pushName") AS "pushName",
    coalesce(l."messageType", 'text') AS "messageType",
    l."messageTimestamp",
    coalesce(c."unreadMessages", 0) AS unread
  FROM latest l
  LEFT JOIN "Chat" c ON c."instanceId" = (SELECT id FROM inst) AND c."remoteJid" = l.raw_jid
  LEFT JOIN "Contact" ct ON ct."instanceId" = (SELECT id FROM inst) AND ct."remoteJid" = l.raw_jid
  WHERE l.rn = 1
    AND l.raw_jid NOT LIKE '%@g.us'
    AND l.raw_jid NOT LIKE '%broadcast%'
    AND l.raw_jid NOT LIKE 'status%'
  ORDER BY "messageTimestamp" DESC
  LIMIT ${Math.max(safeLimit, 20)}
) t;`;
  const rows = await runEvolutionSql(sql);
  _evoDbChatsCache = { at: Date.now(), limit: safeLimit, rows };
  return rows.slice(0, safeLimit);
}

async function consultarMensajesEvolutionDb(jid, limit = 300) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 300, 1), 1000);
  const safeJid = sqlQuote(jid);
  const inst = sqlQuote(INST());
  const sql = `
SELECT coalesce(json_agg(row_to_json(t) ORDER BY t."messageTimestamp" ASC), '[]'::json)
FROM (
  SELECT id, key, "pushName", "messageType", message, "messageTimestamp", status
  FROM "Message"
  WHERE "instanceId" = (SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1)
    AND (
      coalesce(key->>'remoteJidAlt', key->>'remoteJid') = '${safeJid}'
      OR key->>'remoteJid' = '${safeJid}'
      OR key->>'remoteJidAlt' = '${safeJid}'
    )
  ORDER BY "messageTimestamp" DESC
  LIMIT ${safeLimit}
) t;`;
  return runEvolutionSql(sql);
}

async function sincronizarHistorialJid(jid, opts = {}) {
  if (!jid || !esJidIndividual(jid)) return 0;
  const limit = Math.min(Math.max(parseInt(opts.limit || 200, 10) || 200, 1), 1000);
  const force = !!opts.force;
  const jidResuelto = resolverJid(jid) || jid;
  const key = jidResuelto || jid;
  const last = _historySyncAt.get(key) || 0;
  if (!force && Date.now() - last < HISTORY_SYNC_TTL_MS) return 0;
  _historySyncAt.set(key, Date.now());

  const candidates = new Set([jid, jidResuelto].filter(Boolean));
  try {
    const related = db.prepare(`
      SELECT lid AS jid FROM jid_lid_map WHERE jid_real = ? OR lid = ?
      UNION
      SELECT jid_real AS jid FROM jid_lid_map WHERE jid_real = ? OR lid = ?
    `).all(jidResuelto, jid, jidResuelto, jid);
    for (const r of related) {
      if (r.jid) candidates.add(r.jid);
    }
  } catch(e) {}

  let saved = 0;
  for (const remoteJid of Array.from(candidates)) {
    try {
      const r = await fetchConTimeout(`${BASE()}/chat/findMessages/${INST()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
        body: JSON.stringify({ where: { key: { remoteJid } }, limit })
      }, 7000);
      if (!r.ok) continue;
      const raw = await r.json().catch(() => null);
      for (const m of toArray(raw)) {
        persistirMensaje({ data: m });
        saved++;
      }
    } catch(e) {}
  }

  for (const remoteJid of Array.from(candidates)) {
    try {
      const rows = await consultarMensajesEvolutionDb(remoteJid, limit);
      for (const m of rows) {
        persistirMensaje({ data: m });
        saved++;
      }
    } catch(e) {}
  }
  return saved;
}

function jidCoincide(a, b) {
  const ta = telefonoDeJid(resolverJid(a) || a).slice(-10);
  const tb = telefonoDeJid(resolverJid(b) || b).slice(-10);
  return !!ta && !!tb && ta === tb;
}
// Cache en memoria para idempotencia de mensajes recibidos (retención de 10 minutos)
const _processedMsgIds = new Map();
function cleanupProcessedMsgIds() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, ts] of _processedMsgIds.entries()) {
    if (ts < cutoff) _processedMsgIds.delete(id);
  }
}
setInterval(cleanupProcessedMsgIds, 5 * 60 * 1000);

// ═══════════════════════════════════════════════════════════
router.post('/webhook', async (req, res) => {
  // 1. Validar autenticación del webhook si está configurada en el sistema
  const incomingKey = req.headers['apikey'] || req.headers['x-api-key'] || req.query.apikey || req.query.token;
  const configuredKey = KEY();
  if (configuredKey && incomingKey && incomingKey !== configuredKey) {
    return res.status(401).json({ error: 'Webhook no autorizado (apikey inválida)' });
  }

  const payload = req.body;
  // 2. Validar instancia si viene en el payload
  const incomingInstance = payload?.instance || payload?.instanceName || payload?.data?.instance;
  const expectedInstance = INST();
  if (incomingInstance && expectedInstance && incomingInstance !== expectedInstance) {
    return res.json({ ok: false, ignored: true, reason: 'Instancia no coincide' });
  }

  try {
    const event = payload?.event || '';
    const ev = String(event || '').toLowerCase().replace(/_/g, '.');
    const data  = payload?.data || payload;

    // MESSAGES_UPSERT / SEND_MESSAGE: mensaje nuevo (in o out) o revocación (Eliminar para todos)
    if (ev === 'messages.upsert' || ev === 'send.message' || (!ev && data?.key)) {
      const msgs = Array.isArray(data) ? data : (data?.messages || [data]);
      for (const m of msgs) {
        const msgId = m?.key?.id;
        const rJid = m?.key?.remoteJid || '';
        if (!esJidIndividual(rJid)) continue; // Excluir grupos, canales y difusiones

        const unwrapped = desenvolverMensaje(m?.message || {});
        const proto = unwrapped?.protocolMessage;
        if (proto && proto.key?.id && (proto.type === 0 || proto.type === 'REVOKE' || proto.type === 'MESSAGE_REVOKE')) {
          await revocarMensajeBidireccional(proto.key.id, rJid);
          continue;
        }

        // 3. Idempotencia: no procesar mensajes duplicados
        if (msgId) {
          if (_processedMsgIds.has(msgId)) {
            continue;
          }
          _processedMsgIds.set(msgId, Date.now());
        }

        const item = { data: m };
        persistirMensaje(item);
        _evoDbChatsCache = { at: 0, limit: 0, rows: [] };

        const altRealFast = normalizarJidReal(m?.key?.remoteJidAlt || m?.key?.participantAlt || m?.key?.senderPn);
        const jidRealFast = altRealFast || resolverJid(rJid) || rJid;

        notificarClientes({
          tipo: 'nuevo_mensaje',
          jid: rJid,
          jidReal: jidRealFast,
          fromMe: !!m?.key?.fromMe,
          pushName: m?.pushName || '',
          ts: normalizarTimestamp(m?.messageTimestamp)
        });

        const parsedMsg = extraerTextoMensaje(m?.message || {});
        const msgTsSec = normalizarTimestamp(m?.messageTimestamp);

        // Si un humano envía un mensaje desde WhatsApp (teléfono/Web/App), pausar bot 60 min desde ese último mensaje
        if (m?.key?.fromMe || ev === 'send.message') {
          const telOut = jidRealFast.includes('@s.whatsapp.net') ? normalizarTelefono(jidRealFast.split('@')[0]) : '';
          const esReciente = (Math.floor(Date.now() / 1000) - msgTsSec) <= 180;
          if (telOut && telOut.length >= 8 && esReciente && !esMensajeAutomatico({ msgId, telefono: telOut, texto: parsedMsg.texto })) {
            const ctrlActual = setChatControl({
              telefono: telOut,
              estado: 'humano',
              pause_min: getPauseMinConfig(),
              tomado_por: 'whatsapp_humano',
              motivo: 'intervención humana desde WhatsApp'
            });
            notificarClientes({ tipo: 'recargar_chats', telefono: telOut, control: ctrlActual });
          }
        }

        // Disparar PsicoBot solo para mensajes entrantes de texto (nunca en send.message / fromMe)
        if (!m?.key?.fromMe && ev !== 'send.message') {
          let altReal = altRealFast;
          if (!altReal && rJid.includes('@lid') && resolverJid(rJid).includes('@lid')) {
            await cargarContactosYResolverLids(true);
          }
          const respuestaJid = altReal || resolverJid(rJid) || rJid;
          const from = respuestaJid.includes('@s.whatsapp.net') ? respuestaJid.replace('@s.whatsapp.net','') : '';
          const text = (parsedMsg.tipo === 'text' && parsedMsg.texto) ? parsedMsg.texto : (m?.message?.conversation || m?.message?.extendedTextMessage?.text || '');
          const pushName = esNombreValido(m?.pushName) ? m.pushName.trim() : '';
          if (text && from && esJidIndividual(rJid)) {
            const { procesarMensaje } = require('./agente_ia');
            procesarMensaje(from, text, pushName).catch(e => console.error('PsicoBot error:', e));
          }
        }
      }
    }

    // MESSAGES_SET: volcado inicial de historial al conectar
    if (ev === 'messages.set') {
      const msgs = Array.isArray(data) ? data : (data?.messages || []);
      const insLidPre = db.prepare(`INSERT OR REPLACE INTO jid_lid_map (lid, jid_real, updated_at) VALUES (?, ?, datetime('now'))`);
      for (const m of msgs) {
        const k = m?.key || {};
        const rj = k.remoteJid || m?.remoteJid || '';
        const alt = normalizarJidReal(k.remoteJidAlt || k.participantAlt || k.senderPn || m?.remoteJidAlt || m?.senderPn);
        if (rj && rj.includes('@lid') && alt) {
          try { insLidPre.run(rj, alt); } catch(e) {}
        }
      }
      importarLidsDesdeRedis();
      importarLidsDesdeBaileysFiles();
      for (const m of msgs) {
        persistirMensaje({ data: m }, { skipMensajesWa: true });
      }
      propagarJidRealEnMensajes();
      _evoDbChatsCache = { at: 0, limit: 0, rows: [] };
      console.log(`📥 Historial inicial: ${msgs.length} mensajes guardados`);
      notificarClientes({ tipo: 'recargar_chats' });
    }

    if (ev === 'messages.update') {
      actualizarEstadoMensaje(payload);
      notificarClientes({ tipo: 'mensaje_update', payload });
    }

    // MESSAGES_DELETE: mensaje borrado en el móvil
    if (ev === 'messages.delete') {
      const keys = Array.isArray(data?.keys) ? data.keys : (Array.isArray(data) ? data : (data?.key ? [data.key] : [data]));
      const deletedIds = [];
      let affectedJid = '';
      for (const item of keys) {
        const k = item?.key || item || {};
        const mid = k.id || item?.id || '';
        const rj = k.remoteJid || item?.remoteJid || '';
        if (rj && !affectedJid && esJidIndividual(rj)) affectedJid = rj;
        if (mid) {
          deletedIds.push(mid);
          try { db.prepare(`DELETE FROM mensajes_wa_evo WHERE msg_id = ?`).run(mid); } catch(e) {}
        }
      }
      if (deletedIds.length) {
        _evoDbChatsCache = { at: 0, limit: 0, rows: [] };
        notificarClientes({
          tipo: 'mensaje_eliminado',
          jid: affectedJid,
          jidReal: affectedJid ? (resolverJid(affectedJid) || affectedJid) : '',
          msgIds: deletedIds
        });
      }
    }

    // CHATS_SET / CHATS_UPSERT / CHATS_UPDATE
    if (ev === 'chats.set' || ev === 'chats.upsert' || ev === 'chats.update') {
      const chatItems = Array.isArray(data) ? data : (data?.chats || [data]);
      for (const c of chatItems) {
        if (c?.lastMessage?.key) persistirMensaje({ data: c.lastMessage });
      }
      _evoDbChatsCache = { at: 0, limit: 0, rows: [] };
      notificarClientes({ tipo: 'recargar_chats' });
    }

    // CHATS_DELETE: conversación borrada en el móvil -> borrar en el panel
    if (ev === 'chats.delete') {
      const items = Array.isArray(data) ? data : (data?.chats || [data]);
      for (const c of items) {
        const delJid = typeof c === 'string' ? c : (c?.remoteJid || c?.id || c?.jid || '');
        if (!delJid || !esJidIndividual(delJid)) continue;
        const info = eliminarChatLocal({ jid: delJid });
        notificarClientes({
          tipo: 'chat_eliminado',
          jid: delJid,
          jidReal: info.jid,
          telefono: info.tel,
          sub10: info.sub10
        });
      }
    }

    if (ev === 'presence.update') {
      notificarClientes({ tipo: 'presence_update', data });
    }

    // CONTACTS_SET / CONTACTS_UPSERT / CONTACTS_UPDATE: sincronizar números nuevos/actualizados al instante
    if (ev === 'contacts.set' || ev === 'contacts.upsert' || ev === 'contacts.update') {
      const contactsArr = Array.isArray(data) ? data : (data?.contacts || [data]);
      let savedContacts = 0;
      const insLid = db.prepare(`INSERT OR REPLACE INTO jid_lid_map (lid, jid_real, updated_at) VALUES (?, ?, datetime('now'))`);
      for (const c of contactsArr) {
        const jid = c?.remoteJid || c?.id || '';
        const alt = normalizarJidReal(c?.remoteJidAlt || c?.phoneNumber || c?.pn);
        if (jid && jid.includes('@lid') && alt) {
          try { insLid.run(jid, alt); } catch(e) {}
        }
        const realJid = alt || (jid.includes('@s.whatsapp.net') ? jid : '');
        if (!realJid || !esJidIndividual(realJid)) continue;
        const tel = realJid.split('@')[0].replace(/\D/g, '');
        if (!tel || tel.length < 7) continue;
        const nom = esNombreValido(c?.pushName) ? c.pushName.trim() : (esNombreValido(c?.name) ? c.name.trim() : null);
        const pic = c?.profilePicUrl || null;
        try {
          db.prepare(`
            INSERT INTO contactos_wa (jid, telefono, push_name, profile_pic_url, updated_at)
            VALUES (?, ?, ?, ?, datetime('now'))
            ON CONFLICT(jid) DO UPDATE SET
              telefono = COALESCE(excluded.telefono, contactos_wa.telefono),
              push_name = COALESCE(excluded.push_name, contactos_wa.push_name),
              profile_pic_url = COALESCE(excluded.profile_pic_url, contactos_wa.profile_pic_url),
              updated_at = datetime('now')
          `).run(realJid, tel, nom, pic);
          savedContacts++;
        } catch(e) {}
      }
      if (savedContacts > 0) _lidSyncCache.at = 0;
      notificarClientes({ tipo: 'contactos_actualizados', count: savedContacts });
    }

    // CONNECTION_UPDATE
    if (ev === 'connection.update') {
      if (data?.state === 'open') {
        setTimeout(() => cargarContactosYResolverLids(true).catch(() => {}), 1500);
      }
      notificarClientes({ tipo: 'estado_conexion', event, data });
    }
  } catch (e) {
    console.error('Error Webhook WA:', e.message);
  }
  res.sendStatus(200);
});

// Alias para el webhook nuevo (con sufijo -evo) y eventos por subruta
router.post('/webhook-evo', (req, res, next) => {
  req.url = '/webhook';
  router.handle(req, res, next);
});
router.post('/webhook/:evoEvent', (req, res, next) => {
  req.url = '/webhook';
  router.handle(req, res, next);
});

// ═══════════════════════════════════════════════════════════
//  REGISTRO DEL WEBHOOK EN EVOLUTION API
// ═══════════════════════════════════════════════════════════
async function configurarSettingsEvolution() {
  if (!KEY()) return;
  try {
    await fetchConTimeout(`${BASE()}/settings/set/${INST()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
      body: JSON.stringify({
        rejectCall: false,
        msgCall: '',
        groupsIgnore: false,
        alwaysOnline: false,
        readMessages: false,
        readStatus: false,
        syncFullHistory: true
      })
    }, 5000);
  } catch(e) {}
}

async function registrarWebhook() {
  if (!KEY()) return;
  const port = process.env.PORT || 6548;
  const webhookUrl = (process.env.PUBLIC_URL || `http://host.docker.internal:${port}`) + '/api/whatsapp/webhook';
  try {
    await configurarSettingsEvolution();
    const r = await fetchConTimeout(`${BASE()}/webhook/set/${INST()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
      body: JSON.stringify({
        webhook: {
          enabled: true,
          url: webhookUrl,
          webhookByEvents: false,
          webhookBase64: false,
          events: [
            'MESSAGES_UPSERT',
            'MESSAGES_SET',
            'MESSAGES_UPDATE',
            'MESSAGES_DELETE',
            'SEND_MESSAGE',
            'CHATS_SET',
            'CHATS_UPSERT',
            'CHATS_UPDATE',
            'CHATS_DELETE',
            'PRESENCE_UPDATE',
            'CONTACTS_SET',
            'CONTACTS_UPSERT',
            'CONTACTS_UPDATE',
            'CONNECTION_UPDATE'
          ]
        }
      })
    }, 5000);
    if (!r.ok) return;
    const d = await r.json().catch(() => ({}));
    console.log('✅ Webhook Evolution registrado:', webhookUrl, '→', JSON.stringify(d).slice(0, 120));
  } catch(e) {
    // Evolution API aún no iniciado localmente
  }
}

// Registrar el webhook al iniciar (con delay para que el servidor esté listo)
setTimeout(registrarWebhook, 5000);

let _lidSyncCache = { at: 0, contactMap: {} };

function importarLidsDesdeRedis() {
  try {
    const instRes = db.prepare(`SELECT 1`).get();
    if (!instRes) return;
    const keysRes = spawnSync(
      DOCKER_BIN,
      ['exec', 'evolution-redis', 'redis-cli', '-a', 'evolution_redis_2026', '--no-auth-warning', 'KEYS', 'evolution:instance:*'],
      { encoding: 'utf8', timeout: 3000 }
    );
    if (keysRes.error || keysRes.status !== 0) return;
    const hashKey = String(keysRes.stdout || '').split(/\r?\n/).map(s => s.trim()).find(Boolean);
    if (!hashKey) return;

    const hkeysRes = spawnSync(
      DOCKER_BIN,
      ['exec', 'evolution-redis', 'redis-cli', '-a', 'evolution_redis_2026', '--no-auth-warning', 'HKEYS', hashKey],
      { encoding: 'utf8', timeout: 3500 }
    );
    if (hkeysRes.error || hkeysRes.status !== 0) return;
    const reverseFields = String(hkeysRes.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(f => f.startsWith('lid-mapping-') && f.endsWith('_reverse'));
    const insMap = db.prepare(`INSERT OR REPLACE INTO jid_lid_map (lid, jid_real, updated_at) VALUES (?, ?, datetime('now'))`);

    for (const field of reverseFields) {
      const lidDigits = field.replace('lid-mapping-', '').replace('_reverse', '').replace(/\D/g, '');
      if (!lidDigits) continue;
      const valRes = spawnSync(
        DOCKER_BIN,
        ['exec', 'evolution-redis', 'redis-cli', '-a', 'evolution_redis_2026', '--no-auth-warning', 'HGET', hashKey, field],
        { encoding: 'utf8', timeout: 2500 }
      );
      const pnDigits = String(valRes.stdout || '').replace(/\D/g, '');
      if (pnDigits.length >= 7 && pnDigits.length <= 13) {
        insMap.run(`${lidDigits}@lid`, `${pnDigits}@s.whatsapp.net`);
      }
    }
  } catch(e) {}
}

function importarLidsDesdeBaileysFiles() {
  try {
    const cmd = `for f in /evolution/instances/*/lid-mapping-*_reverse.json; do [ -f "$f" ] && printf '%s|%s\\n' "$f" "$(cat "$f")"; done`;
    const res = spawnSync(
      DOCKER_BIN,
      ['exec', 'evolution_api', 'sh', '-lc', cmd],
      { encoding: 'utf8', timeout: 3500 }
    );
    if (res.error || res.status !== 0 || !res.stdout) return 0;
    const insMap = db.prepare(`INSERT OR REPLACE INTO jid_lid_map (lid, jid_real, updated_at) VALUES (?, ?, datetime('now'))`);
    let count = 0;
    for (const line of String(res.stdout).split(/\r?\n/)) {
      const idx = line.indexOf('|');
      if (idx <= 0) continue;
      const filePart = line.slice(0, idx);
      const valPart = line.slice(idx + 1).trim();
      const m = filePart.match(/lid-mapping-(\d+)_reverse\.json$/);
      if (!m) continue;
      const lidDigits = m[1];
      const pnDigits = valPart.replace(/\D/g, '');
      if (lidDigits && pnDigits.length >= 7 && pnDigits.length <= 13) {
        insMap.run(`${lidDigits}@lid`, `${pnDigits}@s.whatsapp.net`);
        count++;
      }
    }
    return count;
  } catch(e) {
    return 0;
  }
}

async function cargarContactosYResolverLids(forzar = false) {
  if (!forzar && Date.now() - _lidSyncCache.at < 60000 && Object.keys(_lidSyncCache.contactMap).length > 0) {
    return _lidSyncCache.contactMap;
  }

  importarLidsDesdeRedis();
  importarLidsDesdeBaileysFiles();

  const contactMap = {};
  try {
    let ownerJid = '';
    try {
      const ri = await fetchConTimeout(`${BASE()}/instance/fetchInstances`, { headers: { apikey: KEY() } }, 3000);
      if (ri.ok) {
        const instList = await ri.json().catch(() => []);
        const miInst = (Array.isArray(instList) ? instList : []).find(i => i.name === INST()) || instList[0];
        ownerJid = miInst?.ownerJid || '';
      }
    } catch(e) {}

    const r = await fetchConTimeout(`${BASE()}/chat/findContacts/${INST()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
      body: JSON.stringify({})
    }, 6000);
    if (!r.ok) return contactMap;
    const raw = await r.json().catch(() => []);
    const arr = toArray(raw);

    const byNameReal = new Map();
    const byPicReal = new Map();
    const lidsLista = [];

    for (const c of arr) {
      const jid = c.remoteJid || c.id || '';
      if (!jid || !esJidIndividual(jid)) continue;
      const nom = esNombreValido(c.pushName) ? c.pushName.trim() : (esNombreValido(c.name) ? c.name.trim() : '');
      const pic = c.profilePicUrl || null;
      contactMap[jid] = { nombre: nom || null, profilePic: pic };

      if (jid.includes('@s.whatsapp.net')) {
        // Excluir el número propio de la instancia conectada (ownerJid) para evitar colisión de nombre propio
        if (ownerJid && jid === ownerJid) continue;
        if (nom) {
          const k = nom.toLowerCase();
          if (!byNameReal.has(k)) byNameReal.set(k, []);
          byNameReal.get(k).push(jid);
        }
        if (pic) {
          if (!byPicReal.has(pic)) byPicReal.set(pic, []);
          byPicReal.get(pic).push(jid);
        }
        const tel = jid.split('@')[0].replace(/\D/g, '');
        if (tel.length >= 7) {
          try {
            db.prepare(`INSERT INTO contactos_wa (jid, telefono, push_name, profile_pic_url, updated_at) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(jid) DO UPDATE SET telefono=COALESCE(excluded.telefono, contactos_wa.telefono), push_name=COALESCE(excluded.push_name, contactos_wa.push_name), profile_pic_url=COALESCE(excluded.profile_pic_url, contactos_wa.profile_pic_url), updated_at=datetime('now')`)
              .run(jid, tel, nom || null, pic);
          } catch(e) {}
        }
      } else if (jid.includes('@lid')) {
        lidsLista.push({ lid: jid, nom, pic });
      }
    }

    const insMap = db.prepare(`INSERT OR IGNORE INTO jid_lid_map (lid, jid_real, updated_at) VALUES (?, ?, datetime('now'))`);
    for (const item of lidsLista) {
      let realMatch = null;
      if (item.pic && byPicReal.get(item.pic)?.length === 1) {
        realMatch = byPicReal.get(item.pic)[0];
      } else if (item.nom && byNameReal.get(item.nom.toLowerCase())?.length === 1) {
        realMatch = byNameReal.get(item.nom.toLowerCase())[0];
      }
      if (realMatch) {
        insMap.run(item.lid, realMatch);
        try {
          db.prepare(`UPDATE mensajes_wa_evo SET jid_real = ? WHERE jid = ? AND (jid_real IS NULL OR jid_real = '')`).run(realMatch, item.lid);
        } catch(e) {}
      }
    }
    _lidSyncCache = { at: Date.now(), contactMap };
  } catch(e) {}
  return _lidSyncCache.contactMap || contactMap;
}

// ═══════════════════════════════════════════════════════════
//  API: GET /api/whatsapp/chats-evo
//  Lee desde la DB local (historial completo) y complementa con Evolution API
// ═══════════════════════════════════════════════════════════
router.get('/chats-evo', async (req, res) => {
  try {
    const requestedLimit = Math.min(Math.max(parseInt(req.query.limit || '100', 10) || 100, 1), 500);
    const botGlobalActivo = db.prepare(`SELECT valor FROM configuracion WHERE clave='bot_enabled'`).get()?.valor !== 'false';

    // Sincronizar contactos + resolver @lid -> @s.whatsapp.net reales
    const evoContactMap = await cargarContactosYResolverLids(false);

    // 1. Consultar chats activos en Evolution API
    let evoChats = [];
    try {
      const r = await fetchConTimeout(`${BASE()}/chat/findChats/${INST()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
        body: JSON.stringify({})
      }, 6000);
      if (r.ok) {
        const raw = await r.json().catch(() => []);
        evoChats = toArray(raw);
        for (const c of evoChats) {
          if (c.lastMessage && c.lastMessage.id) {
            persistirMensaje({ data: c.lastMessage });
          }
        }
      }
    } catch(e) { /* fallback DB */ }

    // 2. Chats con mensajes en DB local (sin poda heurística sobre "Chat")
    const dbChats = db.prepare(`
      SELECT
        jid,
        jid_real,
        MAX(ts) as last_ts,
        SUM(CASE WHEN from_me=0 AND ts > (strftime('%s','now') - 86400) THEN 1 ELSE 0 END) as unread_approx,
        (SELECT texto FROM mensajes_wa_evo m2 WHERE m2.jid = m.jid ORDER BY ts DESC LIMIT 1) as ultimo_texto,
        (SELECT tipo  FROM mensajes_wa_evo m2 WHERE m2.jid = m.jid ORDER BY ts DESC LIMIT 1) as ultimo_tipo,
        (SELECT push_name FROM mensajes_wa_evo m2 WHERE m2.jid = m.jid AND push_name IS NOT NULL AND push_name NOT IN ('Você','Voce','You','você','') ORDER BY ts DESC LIMIT 1) as push_name,
        (SELECT from_me FROM mensajes_wa_evo m2 WHERE m2.jid = m.jid ORDER BY ts DESC LIMIT 1) as last_from_me
      FROM mensajes_wa_evo m
      WHERE jid NOT LIKE '%broadcast%' AND jid NOT LIKE '%status%' AND jid NOT LIKE '%@g.us%'
      GROUP BY jid
      ORDER BY last_ts DESC
      LIMIT 500
    `).all();

    // 3. Mapa de Evolution
    const evoMap = {};
    for (const c of evoChats) {
      const j = c.remoteJid || c.id || '';
      if (!j) continue;
      const n = esNombreValido(c.pushName) ? c.pushName : (esNombreValido(c.name) ? c.name : null);
      evoMap[j] = {
        nombre: n,
        unread: c.unreadCount || 0,
        profilePic: c.profilePicUrl || null
      };
    }

    function extraerSub10(str) {
      if (!str) return '';
      const digits = String(str).replace(/\D/g, '');
      if (digits.length >= 10) return digits.slice(-10);
      return digits;
    }

    function buscarContactoEnTodo(tel, jid) {
      if (!tel && !jid) return { paciente: null, agenda: null, nombre: null, origen: 'desconocido' };
      const sub10 = extraerSub10(tel || jid);
      if (!sub10 || sub10.length < 7) return { paciente: null, agenda: null, nombre: null, origen: 'desconocido' };

      // 1. Paciente
      const pac = db.prepare(`
        SELECT id, nombre, apellido, cedula, telefono, tipo,
          (SELECT fecha || ' ' || hora FROM citas
           WHERE paciente_id=pacientes.id AND fecha >= date('now') AND estado NOT IN ('cancelada','atendida')
           ORDER BY fecha, hora LIMIT 1) AS proxima_cita
        FROM pacientes
        WHERE replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(', ''),')','') LIKE ?
        LIMIT 1
      `).get('%' + sub10);

      if (pac) {
        return {
          paciente: pac,
          agenda: null,
          nombre: `${pac.nombre} ${pac.apellido || ''}`.trim(),
          origen: 'paciente'
        };
      }

      // 2. Agenda de contactos
      const ag = db.prepare(`
        SELECT nombre, apellido, telefono, paciente_id, origen
        FROM agenda_contactos
        WHERE replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(', ''),')','') LIKE ?
        LIMIT 1
      `).get('%' + sub10);

      if (ag && esNombreValido(`${ag.nombre || ''} ${ag.apellido || ''}`.trim())) {
        return {
          paciente: null,
          agenda: ag,
          nombre: `${ag.nombre} ${ag.apellido || ''}`.trim(),
          origen: 'agenda'
        };
      }

      // 3. Contactos WA
      const cwa = db.prepare(`
        SELECT push_name, name, profile_pic_url
        FROM contactos_wa
        WHERE (jid = ? OR replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(', ''),')','') LIKE ?)
          AND (
            (push_name IS NOT NULL AND push_name NOT IN ('Você','Voce','You','você','null','undefined',''))
            OR (name IS NOT NULL AND name NOT IN ('Você','Voce','You','você','null','undefined',''))
          )
        ORDER BY id DESC
        LIMIT 1
      `).get(jid || '', '%' + sub10);

      if (cwa && esNombreValido(cwa.push_name || cwa.name)) {
        return {
          paciente: null,
          agenda: null,
          nombre: cwa.push_name || cwa.name,
          profilePic: cwa.profile_pic_url,
          origen: 'whatsapp'
        };
      }

      return { paciente: null, agenda: null, nombre: null, origen: 'desconocido' };
    }

    // 4. Mapear y agrupar chats por número telefónico real (evitar duplicados de LID y s.whatsapp.net)
    const mapChats = new Map();

    function registrarChatEnMapa(item) {
      if (!item.jid || !esJidIndividual(item.jid)) return;
      const jidResuelto = (item.jidReal && item.jidReal.includes('@s.whatsapp.net'))
        ? item.jidReal
        : (resolverJid(item.jid) || item.jidReal || item.jid);
      const jidLista = item.jid.includes('@s.whatsapp.net')
        ? item.jid
        : (item.jidReal && item.jidReal.includes('@s.whatsapp.net') ? item.jidReal : (jidResuelto && jidResuelto.includes('@s.whatsapp.net') ? jidResuelto : item.jid));
      const tel = jidLista.includes('@s.whatsapp.net') ? jidLista.split('@')[0].replace(/\D/g, '') : '';
      const lid = item.jid.includes('@lid') ? item.jid : (jidLista.includes('@lid') ? jidLista : '');
      if (!tel && !lid) return;
      const key = tel ? (tel.length >= 7 ? tel.slice(-10) : tel) : lid;

      const contactoInfo = tel ? buscarContactoEnTodo(tel, jidLista) : { paciente: null, agenda: null, nombre: null, origen: 'lid' };
      let nombreFinal = '';
      if (contactoInfo && esNombreValido(contactoInfo.nombre)) {
        nombreFinal = contactoInfo.nombre;
      } else if (esNombreValido(item.nombre)) {
        nombreFinal = item.nombre;
      } else {
        nombreFinal = tel ? `+${tel}` : 'Contacto WhatsApp';
      }

      const tieneMensaje = !!String(item.ultimo || '').trim() || ['image','video','audio','document','sticker','reaction','location'].includes(item.ultimoTipo || '');
      if (!tel && !tieneMensaje) return;

      const itemNormalizado = {
        jid: jidLista,
        jidOriginal: item.jid,
        jidReal: jidResuelto,
        telefono: tel,
        lid,
        canSend: !!tel,
        nombre: nombreFinal.slice(0, 60),
        ultimo: (item.ultimo || '').slice(0, 80),
        ultimoTipo: item.ultimoTipo || 'text',
        fromMe: !!item.fromMe,
        ts: item.ts || null,
        unread: Number(item.unread) || 0,
        profilePic: contactoInfo.profilePic || item.profilePic || null,
        grupo: false,
        paciente: contactoInfo.paciente,
        agenda: contactoInfo.agenda,
        control: getChatControl(tel),
        botGlobalActivo
      };

      if (mapChats.has(key)) {
        const existente = mapChats.get(key);
        const curTs = new Date(itemNormalizado.ts || 0).getTime();
        const exTs = new Date(existente.ts || 0).getTime();
        if (curTs > exTs) {
          existente.ultimo = itemNormalizado.ultimo;
          existente.ultimoTipo = itemNormalizado.ultimoTipo;
          existente.fromMe = itemNormalizado.fromMe;
          existente.ts = itemNormalizado.ts;
        }
        existente.unread = (existente.unread || 0) + itemNormalizado.unread;
        if (itemNormalizado.paciente && !existente.paciente) existente.paciente = itemNormalizado.paciente;
        if (itemNormalizado.agenda && !existente.agenda) existente.agenda = itemNormalizado.agenda;
        if (esNombreValido(itemNormalizado.nombre) && (!esNombreValido(existente.nombre) || existente.nombre.startsWith('+'))) {
          existente.nombre = itemNormalizado.nombre;
        }
      } else {
        mapChats.set(key, itemNormalizado);
      }
    }

    // Procesar chats de DB
    for (const c of dbChats) {
      const evo = evoMap[c.jid] || evoMap[c.jid_real] || {};
      const ctInfo = evoContactMap[c.jid] || evoContactMap[c.jid_real] || evoContactMap[resolverJid(c.jid)] || {};
      let ultimoTexto = c.ultimo_texto || '';
      const tipo = c.ultimo_tipo || 'text';
      if (!ultimoTexto) {
        if (tipo === 'image')    ultimoTexto = '📷 Imagen';
        else if (tipo === 'video')    ultimoTexto = '🎥 Video';
        else if (tipo === 'audio')    ultimoTexto = '🎤 Audio';
        else if (tipo === 'document') ultimoTexto = '📎 Documento';
        else if (tipo === 'sticker')  ultimoTexto = '🎭 Sticker';
        else if (tipo === 'reaction') ultimoTexto = '👍 Reacción';
        else if (tipo === 'location') ultimoTexto = '📍 Ubicación';
      }

      registrarChatEnMapa({
        jid: c.jid,
        jidReal: c.jid_real,
        nombre: ctInfo.nombre || evo.nombre || (esNombreValido(c.push_name) ? c.push_name : null),
        ultimo: ultimoTexto,
        ultimoTipo: tipo,
        fromMe: !!c.last_from_me,
        ts: c.last_ts ? new Date(c.last_ts * 1000).toISOString() : null,
        unread: evo.unread || 0,
        profilePic: evo.profilePic || ctInfo.profilePic || null
      });
    }

    // Procesar chats de Evolution
    for (const c of evoChats) {
      const jid = c.remoteJid || c.id || '';
      if (!jid || !esJidIndividual(jid)) continue;
      const lm = c.lastMessage || {};
      const { texto: lmTexto, tipo: lmTipo } = extraerTextoMensaje(lm.message || {});
      const tsNum = lm.messageTimestamp || c.updatedAt || null;
      const ctInfo = evoContactMap[jid] || {};

      registrarChatEnMapa({
        jid,
        jidReal: lm.key?.remoteJidAlt || lm.key?.participantAlt || null,
        nombre: ctInfo.nombre || (esNombreValido(c.pushName) ? c.pushName : (esNombreValido(c.name) ? c.name : null)),
        ultimo: lmTexto,
        ultimoTipo: lmTipo,
        fromMe: !!lm.key?.fromMe,
        ts: tsNum ? new Date(typeof tsNum === 'number' ? tsNum * 1000 : tsNum).toISOString() : null,
        unread: c.unreadCount || 0,
        profilePic: c.profilePicUrl || ctInfo.profilePic || null
      });
    }

    // Fallback: Evolution API a veces devuelve pocos chats; Postgres interno guarda el historial real.
    if (mapChats.size < requestedLimit) {
      try {
        const dbEvoChats = await consultarChatsEvolutionDb(requestedLimit);
        for (const c of dbEvoChats) {
          const msgInfo = extraerTextoMensaje(c.message || {});
      registrarChatEnMapa({
            jid: c.jid,
            jidReal: c.jidReal,
            nombre: c.pushName,
            ultimo: msgInfo.texto,
            ultimoTipo: msgInfo.tipo || c.messageType || 'text',
            fromMe: !!c.key?.fromMe,
            ts: c.messageTimestamp ? new Date(Number(c.messageTimestamp) * 1000).toISOString() : null,
            unread: c.unread || 0,
            profilePic: null
          });
        }
      } catch(e) {}
    }

    const chats = Array.from(mapChats.values());
    chats.sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
    const topChats = chats.slice(0, requestedLimit);

    await Promise.allSettled(topChats.slice(0, 30).map(c => sincronizarHistorialJid(c.jidOriginal || c.jid, { limit: 1000 })));

    res.json({
      ok: true,
      chats: topChats,
      botGlobalActivo,
      limit: requestedLimit,
      meta: {
        evolutionChats: evoChats.filter(c => esJidIndividual(c.remoteJid || c.id || '')).length,
        panelCacheChats: dbChats.length,
        indexedChats: chats.length
      }
    });

  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

function construirFiltroChat(jid, jidResuelto) {
  const esReal = !!jidResuelto && jidResuelto.includes('@s.whatsapp.net');
  const tel = esReal ? jidResuelto.split('@')[0].replace(/\D/g, '') : '';
  const sub10 = tel.length >= 7 ? tel.slice(-10) : '';

  const matchingLids = sub10
    ? db.prepare(`SELECT lid FROM jid_lid_map WHERE jid_real = ? OR jid_real LIKE ?`).all(jidResuelto, `%${sub10}%`).map(x => x.lid)
    : db.prepare(`SELECT lid FROM jid_lid_map WHERE lid = ? OR jid_real = ?`).all(jid, jidResuelto).map(x => x.lid);

  const conds = ['jid = ?', 'jid_real = ?'];
  const params = [jid, jid];

  if (jidResuelto && jidResuelto !== jid) {
    conds.push('jid = ?', 'jid_real = ?');
    params.push(jidResuelto, jidResuelto);
  }
  if (sub10) {
    conds.push(`(jid LIKE ? AND jid NOT LIKE '%@g.us%')`, `(jid_real LIKE ? AND jid_real NOT LIKE '%@g.us%')`);
    params.push(`%${sub10}%`, `%${sub10}%`);
  }
  if (matchingLids.length > 0) {
    conds.push(`jid IN (${matchingLids.map(() => '?').join(',')})`);
    params.push(...matchingLids);
  }
  return { whereSql: conds.join(' OR '), params };
}

// ═══════════════════════════════════════════════════════════
//  API: GET /api/whatsapp/chats-evo/messages?jid=
// ═══════════════════════════════════════════════════════════
router.get('/chats-evo/messages', async (req, res) => {
  const jid = req.query.jid;
  if (!jid) return res.status(400).json({ error: 'jid requerido' });

  try {
    const jidResuelto = resolverJid(jid) || jid;
    const syncFromEvolution = req.query.sync !== '0';
    const msgLimit = Math.min(Math.max(parseInt(req.query.limit || '1000', 10) || 1000, 1), 1000);
    if (syncFromEvolution) {
      await sincronizarHistorialJid(jid, { force: true, limit: msgLimit });
    }

    const { whereSql, params } = construirFiltroChat(jid, jidResuelto);
    const dbMsgs = db.prepare(`
      SELECT msg_id, jid, from_me, push_name, tipo, texto, media_url, mime_type, caption, ts
      FROM mensajes_wa_evo
      WHERE (${whereSql})
      ORDER BY ts ASC
      LIMIT ?
    `).all(...params, msgLimit);

    res.json({ ok: true, messages: dbMsgs.map(formatMsg) });

  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

function formatMsg(m) {
  return {
    fromMe: !!m.from_me,
    texto: m.texto || '',
    tipo: m.tipo || 'text',
    mediaUrl: m.media_url || null,
    mimeType: m.mime_type || null,
    caption: m.caption || null,
    ts: m.ts ? new Date(m.ts * 1000).toISOString() : null,
    pushName: m.push_name || ''
  };
}

// ═══════════════════════════════════════════════════════════
//  API: GET /api/whatsapp/contactos — Lista de contactos para nuevo chat
// ═══════════════════════════════════════════════════════════
router.get('/contactos', async (req, res) => {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    const totalWaRow = db.prepare(`SELECT COUNT(*) AS c FROM contactos_wa`).get();
    if ((totalWaRow?.c || 0) < 10) {
      await cargarContactosYResolverLids(false).catch(() => {});
    }
    const map = new Map();

    // 1. Pacientes
    const pacs = db.prepare(`SELECT id, nombre, apellido, telefono, cedula FROM pacientes`).all();
    for (const p of pacs) {
      if (!p.telefono) continue;
      const digits = p.telefono.replace(/\D/g, '');
      const sub10 = digits.slice(-10);
      if (!sub10 || sub10.length < 7) continue;
      const telNorm = digits.startsWith('58') ? digits : ('58' + (digits.startsWith('0') ? digits.slice(1) : digits));
      map.set(sub10, {
        jid: telNorm + '@s.whatsapp.net',
        telefono: telNorm,
        nombre: `${p.nombre} ${p.apellido || ''}`.trim(),
        tipo: 'paciente',
        detalle: `Paciente · CI: ${p.cedula || 'S/C'}`
      });
    }

    // 2. Agenda de contactos
    const ags = db.prepare(`SELECT nombre, apellido, telefono FROM agenda_contactos`).all();
    for (const a of ags) {
      if (!a.telefono) continue;
      const digits = a.telefono.replace(/\D/g, '');
      const sub10 = digits.slice(-10);
      if (!sub10 || sub10.length < 7 || map.has(sub10)) continue;
      const telNorm = digits.startsWith('58') ? digits : ('58' + (digits.startsWith('0') ? digits.slice(1) : digits));
      map.set(sub10, {
        jid: telNorm + '@s.whatsapp.net',
        telefono: telNorm,
        nombre: `${a.nombre} ${a.apellido || ''}`.trim(),
        tipo: 'agenda',
        detalle: 'Agenda Telefónica'
      });
    }

    // 3. Contactos WA (todos los números individuales sincronizados desde Evolution API)
    const cwas = db.prepare(`SELECT jid, name, push_name, telefono FROM contactos_wa`).all();
    for (const c of cwas) {
      const jid = c.jid || '';
      if (!esJidIndividual(jid)) continue;
      const digits = (c.telefono || jid).replace(/\D/g, '');
      const sub10 = digits.slice(-10);
      if (!sub10 || sub10.length < 7 || map.has(sub10)) continue;
      const telNorm = normalizarTelefono(digits);
      if (!telNorm || telNorm.length < 7) continue;
      const nom = esNombreValido(c.push_name)
        ? c.push_name.trim()
        : (esNombreValido(c.name) ? c.name.trim() : `+${telNorm}`);
      map.set(sub10, {
        jid: telNorm + '@s.whatsapp.net',
        telefono: telNorm,
        nombre: nom,
        tipo: 'whatsapp',
        detalle: 'Contacto de WhatsApp'
      });
    }

    let contactos = Array.from(map.values());
    if (q) {
      contactos = contactos.filter(c => c.nombre.toLowerCase().includes(q) || c.telefono.includes(q));
    }
    contactos.sort((a, b) => a.nombre.localeCompare(b.nombre));
    res.json({ ok: true, total: contactos.length, contactos: contactos.slice(0, 5000) });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.post('/send', async (req, res) => {
  const { telefono, texto, mensaje, paciente_id } = req.body;
  const contenido = texto || mensaje;
  if (!telefono || !contenido) return res.status(400).json({ error: 'telefono y texto requeridos' });
  try {
    const rawTel = String(telefono).trim();
    if (rawTel.includes('@lid')) {
      return res.status(400).json({ error: 'Este chat no tiene número telefónico resuelto para envío manual' });
    }
    if (!esJidIndividual(rawTel) || rawTel.includes('@g.us') || rawTel.includes('@newsletter')) {
      return res.status(400).json({ error: 'Solo se permite enviar a números de personas individuales' });
    }
    const tel = normalizarTelefono(rawTel);
    if (!tel || tel.length < 8) {
      return res.status(400).json({ error: 'Número de teléfono inválido' });
    }

    const paciente = paciente_id ? { id: paciente_id } : buscarPacientePorTelefono(tel);
    setChatControl({ telefono: tel, estado: 'humano', pause_min: getPauseMinConfig(), tomado_por: 'panel', motivo: 'respuesta manual' });
    registrarEnvioPanel(tel);
    const sent = await enviarMensaje(tel, contenido, { esHumano: true });
    const msgId = extraerMsgIdRespuesta(sent) || ('out_' + Date.now());
    // Guardar el mensaje saliente en mensajes_wa_evo
    const jid = tel + '@s.whatsapp.net';
    db.prepare(`
      INSERT OR IGNORE INTO mensajes_wa_evo (msg_id, jid, jid_real, from_me, tipo, texto, ts)
      VALUES (?, ?, ?, 1, 'text', ?, ?)
    `).run(msgId, jid, jid, contenido, Math.floor(Date.now()/1000));
    // También en mensajes_wa para compatibilidad
    db.prepare(`INSERT INTO mensajes_wa (paciente_id,telefono,direccion,texto) VALUES (?,?,?,?)`)
      .run(paciente?.id || null, tel, 'out', contenido);

    notificarClientes({
      tipo: 'nuevo_mensaje',
      jid,
      jidReal: jid,
      fromMe: true,
      texto: contenido,
      msgId,
      ts: Math.floor(Date.now()/1000)
    });

    res.json({ ok: true, msgId });
  } catch (e) {
    console.error('WhatsApp error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── POST /api/whatsapp/send-media — Enviar imagen, documento o audio ──
router.post('/send-media', async (req, res) => {
  const { telefono, base64, mimeType, caption, fileName, paciente_id } = req.body;
  if (!telefono || !base64) return res.status(400).json({ error: 'telefono y base64 requeridos' });
  try {
    const rawTel = String(telefono).trim();
    if (!esJidIndividual(rawTel) || rawTel.includes('@g.us') || rawTel.includes('@newsletter')) {
      return res.status(400).json({ error: 'Solo se permite enviar a números de personas individuales' });
    }
    const tel = normalizarTelefono(rawTel);
    if (!tel || tel.length < 8) {
      return res.status(400).json({ error: 'Número de teléfono inválido' });
    }
    const paciente = paciente_id ? { id: paciente_id } : buscarPacientePorTelefono(tel);
    setChatControl({ telefono: tel, estado: 'humano', pause_min: getPauseMinConfig(), tomado_por: 'panel', motivo: 'envío multimedia' });
    registrarEnvioPanel(tel);

    let tipo = 'image';
    const mime = (mimeType || 'image/png').toLowerCase();
    if (mime.includes('audio') || mime.includes('ogg') || mime.includes('mp3') || mime.includes('m4a')) tipo = 'audio';
    else if (mime.includes('pdf') || mime.includes('document') || mime.includes('sheet') || mime.includes('msword')) tipo = 'document';
    else if (mime.includes('video')) tipo = 'video';

    const sent = await enviarMedia(tel, base64, mime, caption || '', fileName || ('archivo_' + Date.now()), { esHumano: true });
    const jid = tel + '@s.whatsapp.net';
    const msgId = extraerMsgIdRespuesta(sent) || ('out_' + Date.now());

    db.prepare(`
      INSERT OR IGNORE INTO mensajes_wa_evo (msg_id, jid, jid_real, from_me, tipo, texto, media_url, mime_type, caption, ts)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `).run(msgId, jid, jid, tipo, caption || '', base64.slice(0, 150), mime, caption || '', Math.floor(Date.now()/1000));

    notificarClientes({
      tipo: 'nuevo_mensaje',
      jid,
      jidReal: jid,
      fromMe: true,
      tipoMensaje: tipo,
      caption: caption || '',
      msgId,
      ts: Math.floor(Date.now()/1000)
    });

    res.json({ ok: true, msgId, sent });
  } catch (e) {
    console.error('Error enviando media WA:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── POST /api/whatsapp/marcar-leido — Marcar chat como leído ──
router.post('/marcar-leido', async (req, res) => {
  const { jid } = req.body;
  if (!jid) return res.status(400).json({ error: 'jid requerido' });
  try {
    const jidResuelto = resolverJid(jid) || jid;
    const { whereSql, params } = construirFiltroChat(jid, jidResuelto);
    const rows = db.prepare(`
      SELECT msg_id, jid
      FROM mensajes_wa_evo
      WHERE from_me = 0
        AND msg_id IS NOT NULL
        AND (${whereSql})
      ORDER BY ts DESC
      LIMIT 20
    `).all(...params);
    const readMessages = rows.map(r => ({ id: r.msg_id, remoteJid: r.jid, fromMe: false }));
    if (readMessages.length) {
      await fetchConTimeout(`${BASE()}/chat/markMessageAsRead/${INST()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
        body: JSON.stringify({ readMessages })
      }, 4000).catch(() => {});
    }
    res.json({ ok: true });
  } catch(e) {
    res.json({ ok: false, error: e.message });
  }
});

router.get('/control/:telefono', (req, res) => {
  try {
    res.json({ ok: true, control: getChatControl(req.params.telefono) });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.post('/control', (req, res) => {
  try {
    const control = setChatControl(req.body || {});
    res.json({ ok: true, control });
  } catch(e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

// ═══════════════════════════════════════════════════════════
//  SSE — Notificaciones en tiempo real (polling push al cliente)
// ═══════════════════════════════════════════════════════════
const _sseClients = new Set();

router.get('/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write('data: {"ok":true,"connected":true}\n\n');
  _sseClients.add(res);
  const keepAlive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch(e) { clearInterval(keepAlive); _sseClients.delete(res); }
  }, 25000);
  req.on('close', () => {
    clearInterval(keepAlive);
    _sseClients.delete(res);
  });
});

function notificarClientes(data) {
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  for (const client of _sseClients) {
    try { client.write(msg); } catch(e) { _sseClients.delete(client); }
  }
}

// ═══════════════════════════════════════════════════════════
//  Resto de endpoints (sin cambios)
// ═══════════════════════════════════════════════════════════

router.delete('/chat', async (req, res) => {
  try {
    const jid = String(req.body?.jid || req.query.jid || '').trim();
    const telefono = String(req.body?.telefono || req.query.telefono || '').trim();
    if (!jid && !telefono) return res.status(400).json({ ok: false, error: 'jid o telefono requerido' });
    const result = await eliminarChatBidireccional({ jid, telefono });
    res.json(result);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.post('/create', async (req, res) => {
  try {
    const url = BASE() + '/instance/create';
    const body = {
      instanceName: INST(),
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
      syncFullHistory: true
    };
    const r = await fetchConTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
      body: JSON.stringify(body)
    }, 45000);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (data && (data.message || data.error)) || ('Evolution API ' + r.status);
      return res.status(r.status).json({ error: typeof msg === 'string' ? msg : JSON.stringify(msg) });
    }
    // Re-registrar webhook y syncFullHistory al crear instancia
    await registrarWebhook();
    res.json({ ok: true, data });
  } catch (e) {
    const abort = e && (e.name === 'AbortError' || /aborted/i.test(e.message || ''));
    res.status(500).json({ error: abort ? 'Evolution API no respondio a tiempo.' : e.message });
  }
});

router.get('/status', async (req, res) => {
  try {
    const url = `${BASE()}/instance/connectionState/${INST()}`;
    const r = await fetchConTimeout(url, { headers: { apikey: KEY() } }, 2000);
    if (!r.ok) return res.json({ ok: false, state: 'close', instance: INST() });
    const data = await r.json();
    const state = data?.instance?.state || data?.state || 'close';
    res.json({ ok: state === 'open', state, instance: INST(), raw: data });
  } catch (e) {
    res.json({ ok: false, state: 'close', instance: INST(), error: e.message });
  }
});

router.get('/qr', async (req, res) => {
  try {
    const url = `${BASE()}/instance/connect/${INST()}`;
    let r = await fetchConTimeout(url, { headers: { apikey: KEY() } }, 20000);
    let data = await r.json().catch(() => ({}));

    // Si la instancia aún no existe en Evolution API (404), crearla automáticamente con QR
    if (r.status === 404) {
      const createResp = await fetchConTimeout(`${BASE()}/instance/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: KEY() },
        body: JSON.stringify({
          instanceName: INST(),
          integration: 'WHATSAPP-BAILEYS',
          qrcode: true,
          syncFullHistory: true
        })
      }, 30000);
      data = await createResp.json().catch(() => ({}));
      await registrarWebhook();
      const qrCreated = data.qrcode?.base64 || data.base64 || data.code || null;
      if (!qrCreated) {
        r = await fetchConTimeout(url, { headers: { apikey: KEY() } }, 15000);
        data = await r.json().catch(() => ({}));
      }
    }

    const qrBase64 = data.base64 || data.qrcode?.base64 || data.code || null;
    res.json({ ok: true, qr: qrBase64, pairingCode: data.pairingCode || null, raw: data });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

async function sincronizarContactosEvolution() {
  const url = `${BASE()}/chat/findContacts/${INST()}`;
  const r = await fetchConTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': KEY() },
    body: JSON.stringify({})
  }, 25000);
  if (!r.ok) { const txt = await r.text().catch(() => ''); throw new Error(`Error ${r.status}: ${txt}`); }
  const raw = await r.json().catch(() => []);
  const arr = Array.isArray(raw) ? raw : (raw.contacts || raw.data || []);
  let importados = 0, actualizados = 0, totalDirectos = 0;
  for (const c of arr) {
    const jid = c.remoteJid || c.id || '';
    if (!jid || !jid.includes('@s.whatsapp.net')) continue;
    const tel = jid.replace('@s.whatsapp.net', '').replace(/\D/g, '');
    if (!tel || tel.length < 7) continue;
    totalDirectos++;
    const pic = c.profilePicUrl || null;
    try {
      const exists = db.prepare(`SELECT id FROM contactos_wa WHERE jid=?`).get(jid);
      if (exists) {
        db.prepare(`UPDATE contactos_wa SET telefono=?, push_name=COALESCE(?,push_name), name=COALESCE(?,name), profile_pic_url=COALESCE(?,profile_pic_url), updated_at=datetime('now') WHERE jid=?`)
          .run(tel, c.pushName||null, c.name||null, pic, jid);
        actualizados++;
      } else {
        db.prepare(`INSERT INTO contactos_wa (jid,telefono,push_name,name,profile_pic_url) VALUES (?,?,?,?,?)`)
          .run(jid, tel, c.pushName||null, c.name||null, pic);
        importados++;
      }
    } catch(err) {}
  }
  return { ok: true, totalContactosWA: arr.length, contactosDirectos: totalDirectos, importadosNuevos: importados, actualizados };
}

async function sincronizarBidireccionalWhatsApp() {
  let contactosRes = { ok: false };
  try {
    contactosRes = await sincronizarContactosEvolution();
  } catch(e) {
    contactosRes = { ok: false, error: e.message };
  }

  try { await cargarContactosYResolverLids(true); } catch(e) {}

  const inst = sqlQuote(INST());
  const pgMsgs = await runEvolutionSql(`
WITH inst AS (SELECT id FROM "Instance" WHERE name='${inst}' LIMIT 1)
SELECT coalesce(json_agg(row_to_json(t)), '[]'::json)
FROM (
  SELECT id, key, "pushName", "messageType", message, "messageTimestamp", status
  FROM "Message"
  WHERE "instanceId" = (SELECT id FROM inst)
    AND key->>'remoteJid' NOT LIKE '%@g.us'
    AND key->>'remoteJid' NOT LIKE '%broadcast%'
    AND key->>'remoteJid' NOT LIKE 'status%'
  ORDER BY "messageTimestamp" DESC
  LIMIT 10000
) t;`);

  let guardadosPg = 0;
  for (const m of (Array.isArray(pgMsgs) ? pgMsgs : [])) {
    if (!m?.key?.remoteJid || !esJidIndividual(m.key.remoteJid)) continue;
    persistirMensaje({ data: m }, { skipMensajesWa: true });
    guardadosPg++;
  }

  const jidPropagados = propagarJidRealEnMensajes();
  _evoDbChatsCache = { at: 0, limit: 0, rows: [] };
  notificarClientes({ tipo: 'recargar_chats' });

  return {
    ok: true,
    contactos: contactosRes,
    mensajesPostgres: guardadosPg,
    jidPropagados
  };
}

router.post('/sync-contacts', async (req, res) => {
  try { res.json(await sincronizarContactosEvolution()); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

router.post('/sync-bidi', async (req, res) => {
  try { res.json(await sincronizarBidireccionalWhatsApp()); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

router.get('/historial/:paciente_id', (req, res) => {
  const msgs = db.prepare(`SELECT * FROM mensajes_wa WHERE paciente_id=? ORDER BY created_at DESC LIMIT 50`).all(req.params.paciente_id);
  res.json(msgs);
});

router.get('/mensajes', (req, res) => {
  const since = req.query.since;
  let msgs;
  if (since) {
    msgs = db.prepare('SELECT * FROM mensajes_wa WHERE created_at > ? ORDER BY created_at ASC').all(since);
  } else {
    msgs = db.prepare('SELECT * FROM mensajes_wa ORDER BY created_at DESC LIMIT 50').all();
    msgs.reverse();
  }
  res.json(msgs);
});

module.exports = router;
module.exports.enviarMensaje = enviarMensaje;
module.exports.enviarMedia = enviarMedia;
module.exports.extraerMsgIdRespuesta = extraerMsgIdRespuesta;
module.exports.sincronizarContactosEvolution = sincronizarContactosEvolution;
module.exports.sincronizarBidireccionalWhatsApp = sincronizarBidireccionalWhatsApp;
module.exports.notificarClientes = notificarClientes;
module.exports.normalizarTelefono = normalizarTelefono;
module.exports.buscarPacientePorTelefono = buscarPacientePorTelefono;
module.exports.getChatControl = getChatControl;
module.exports.setChatControl = setChatControl;
