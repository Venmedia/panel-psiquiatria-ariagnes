'use strict';
const crypto = require('crypto');
const db = require('../db');

const OMIT_KEYS = new Set(['password', 'token', 'authorization', 'data', 'imagen_data', 'odontodiagrama_base64', 'recipe_base64']);

function limpiar(obj) {
  if (!obj || typeof obj !== 'object') return obj ?? null;
  if (Array.isArray(obj)) return obj.map(limpiar);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (OMIT_KEYS.has(k)) out[k] = '[omitido]';
    else if (typeof v === 'string' && v.length > 2000) out[k] = v.slice(0, 2000) + '...';
    else out[k] = limpiar(v);
  }
  return out;
}

function actorDeReq(req) {
  if (!req) return 'sistema:interno';
  if (req.user?.nombre) return req.user.nombre;
  if (req.user?.doctor_id) return `doctor:${req.user.doctor_id}`;
  if (req.tokenHash) return `panel:${req.tokenHash}`;
  const raw = (req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim() || (req.query && (req.query.token || req.query.auth || req.query.t));
  if (raw) {
    const tokenHash = crypto.createHash('sha256').update(String(raw)).digest('hex').slice(0, 12);
    return `panel:${tokenHash}`;
  }
  return 'sistema:interno';
}

function registrarAuditoria(req, { entidad, entidad_id, accion, paciente_id = null, antes = null, despues = null, detalle = null }) {
  try {
    db.prepare(`
      INSERT INTO auditoria_clinica
        (entidad, entidad_id, accion, paciente_id, actor, ip, user_agent, antes, despues, detalle)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entidad,
      entidad_id == null ? null : String(entidad_id),
      accion,
      paciente_id || null,
      actorDeReq(req),
      req.ip || req.connection?.remoteAddress || null,
      req.headers['user-agent'] || null,
      antes == null ? null : JSON.stringify(limpiar(antes)),
      despues == null ? null : JSON.stringify(limpiar(despues)),
      detalle || null
    );
  } catch(e) {
    console.error('[auditoria] error:', e.message);
  }
}

module.exports = { registrarAuditoria, actorDeReq };
