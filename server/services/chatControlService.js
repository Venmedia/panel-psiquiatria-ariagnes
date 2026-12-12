'use strict';
const db = require('../db');
const { normalizarTelefono } = require('./pacienteService');

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_control (
      telefono     TEXT PRIMARY KEY,
      estado       TEXT NOT NULL DEFAULT 'bot',
      pausado_hasta TEXT,
      tomado_por   TEXT,
      motivo       TEXT,
      updated_at   TEXT DEFAULT (datetime('now'))
    );
  `);
} catch(e) { console.error('Schema chat_control:', e.message); }

function parsearFechaUtcMs(str) {
  if (!str) return NaN;
  let iso = String(str).trim().replace(' ', 'T');
  if (!/[zZ]$|[+-]\d{2}:?\d{2}$/.test(iso)) iso += 'Z';
  return new Date(iso).getTime();
}

function getPauseMinConfig() {
  try {
    const val = parseInt(db.prepare(`SELECT valor FROM configuracion WHERE clave='pause_min'`).get()?.valor || '60', 10);
    return (Number.isFinite(val) && val > 0) ? val : 60;
  } catch (e) {
    return 60;
  }
}

function getChatControl(telefono) {
  const tel = normalizarTelefono(telefono);
  if (!tel) return { telefono: '', estado: 'bot', pausado: false };
  const row = db.prepare(`SELECT * FROM chat_control WHERE telefono=?`).get(tel);
  if (!row) return { telefono: tel, estado: 'bot', pausado: false };
  const hastaMs = row.pausado_hasta ? parsearFechaUtcMs(row.pausado_hasta) : NaN;
  const pausado = row.estado === 'humano' && (!row.pausado_hasta || (Number.isFinite(hastaMs) && hastaMs > Date.now()));
  if (row.estado === 'humano' && row.pausado_hasta && !pausado) {
    db.prepare(`UPDATE chat_control SET estado='bot', pausado_hasta=NULL, updated_at=datetime('now') WHERE telefono=?`).run(tel);
    return { ...row, estado: 'bot', pausado: false, pausado_hasta: null };
  }
  return { ...row, pausado };
}

function setChatControl({ telefono, estado = 'bot', pause_min, tomado_por = null, motivo = null }) {
  const tel = normalizarTelefono(telefono);
  if (!tel) throw new Error('telefono requerido');
  const mins = Number(pause_min) > 0 ? Number(pause_min) : getPauseMinConfig();
  const estadoFinal = estado === 'humano' ? 'humano' : 'bot';
  const pausadoHasta = estadoFinal === 'humano'
    ? new Date(Date.now() + mins * 60000).toISOString()
    : null;
  db.prepare(`
    INSERT INTO chat_control (telefono, estado, pausado_hasta, tomado_por, motivo, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(telefono) DO UPDATE SET
      estado=excluded.estado,
      pausado_hasta=excluded.pausado_hasta,
      tomado_por=excluded.tomado_por,
      motivo=excluded.motivo,
      updated_at=datetime('now')
  `).run(tel, estadoFinal, pausadoHasta, tomado_por, motivo);
  return getChatControl(tel);
}

module.exports = { getChatControl, setChatControl, getPauseMinConfig };
