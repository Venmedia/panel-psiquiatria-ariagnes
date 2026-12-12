'use strict';
const db = require('../db');

const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

/**
 * Horario predeterminado que gestiona el Bot:
 *  - Lunes: 2:00 PM a 5:00 PM (14:00 - 17:00)
 *  - Miércoles: 2:00 PM a 5:00 PM (14:00 - 17:00)
 *  - Jueves: 9:00 AM a 1:00 PM (09:00 - 13:00)
 * El resto de días/horarios queda disponible para gestión manual del administrador/secretaria.
 */
const DEFAULT_HORARIO_BOT = [
  { dow: 1, dia: 'Lunes',     activo: true,  bloques: [{ inicio: '14:00', fin: '17:00' }] },
  { dow: 2, dia: 'Martes',    activo: false, bloques: [{ inicio: '14:00', fin: '17:00' }] },
  { dow: 3, dia: 'Miércoles', activo: true,  bloques: [{ inicio: '14:00', fin: '17:00' }] },
  { dow: 4, dia: 'Jueves',    activo: true,  bloques: [{ inicio: '09:00', fin: '13:00' }] },
  { dow: 5, dia: 'Viernes',   activo: false, bloques: [{ inicio: '09:00', fin: '13:00' }] },
  { dow: 6, dia: 'Sábado',    activo: false, bloques: [{ inicio: '09:00', fin: '13:00' }] },
  { dow: 0, dia: 'Domingo',   activo: false, bloques: [{ inicio: '09:00', fin: '13:00' }] }
];

function cloneDefaultHorarioBot() {
  return JSON.parse(JSON.stringify(DEFAULT_HORARIO_BOT));
}

function normalizarHoraHHMM(val) {
  const m = String(val || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function aMinutos(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return h * 60 + (m || 0);
}

function formatearHora12(hhmm) {
  const norm = normalizarHoraHHMM(hhmm);
  if (!norm) return String(hhmm || '');
  const [h24, m] = norm.split(':').map(Number);
  const suf = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suf}`;
}

function normalizarHorarioBot(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch(e) { parsed = null; }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return cloneDefaultHorarioBot();
  }

  const porDow = new Map();
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    let dow = Number(item.dow);
    if (Number.isNaN(dow)) {
      const diaLower = String(item.dia || '').toLowerCase();
      dow = DIAS_SEMANA.findIndex(n => n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === diaLower.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    }
    if (dow < 0 || dow > 6) continue;

    const bloquesRaw = Array.isArray(item.bloques) && item.bloques.length
      ? item.bloques
      : (item.inicio && item.fin ? [{ inicio: item.inicio, fin: item.fin }] : []);

    const bloques = [];
    for (const b of bloquesRaw) {
      const ini = normalizarHoraHHMM(b?.inicio);
      const fin = normalizarHoraHHMM(b?.fin);
      if (ini && fin && aMinutos(fin) - aMinutos(ini) >= 60) {
        bloques.push({ inicio: ini, fin });
      }
    }

    porDow.set(dow, {
      dow,
      dia: DIAS_SEMANA[dow],
      activo: !!item.activo && bloques.length > 0,
      bloques: bloques.length ? bloques : [{ inicio: '09:00', fin: '13:00' }]
    });
  }

  return cloneDefaultHorarioBot().map(def => porDow.get(def.dow) || def);
}

function getHorarioBot() {
  try {
    const row = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'horario_bot'`).get();
    if (row && row.valor) {
      return normalizarHorarioBot(row.valor);
    }
  } catch(e) {}
  return cloneDefaultHorarioBot();
}

function isBotHorarioRestringido() {
  return true;
}

function generarResumenHorarioBot(horarioInput = null) {
  const horario = horarioInput ? normalizarHorarioBot(horarioInput) : getHorarioBot();
  const activos = horario.filter(d => d.activo && Array.isArray(d.bloques) && d.bloques.length);
  if (!activos.length) {
    return 'Lunes 2:00 PM a 5:00 PM · Miércoles 2:00 PM a 5:00 PM · Jueves 9:00 AM a 1:00 PM';
  }
  return activos.map(d => {
    const rangos = d.bloques.map(b => `${formatearHora12(b.inicio)} a ${formatearHora12(b.fin)}`).join(' y ');
    return `${d.dia} ${rangos}`;
  }).join(' · ');
}

/**
 * Devuelve los turnos de 1 hora estrictamente habilitados según el horario del panel (`horario_bot`).
 * Los días marcados como inactivos (ej. Martes, Viernes, Sábado, Domingo) devuelven habilitadoBot: false.
 */
function obtenerTurnosBotParaFecha(fechaISO, horarioInput = null) {
  const str = String(fechaISO || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return { habilitadoBot: false, diaNombre: '', dow: -1, bloques: [], turnos: [] };
  }
  const dow = new Date(`${str}T12:00:00-04:00`).getDay();
  const diaNombre = DIAS_SEMANA[dow] || '';

  const horario = horarioInput ? normalizarHorarioBot(horarioInput) : getHorarioBot();
  const diaCfg = horario.find(d => d.dow === dow);

  if (!diaCfg || !diaCfg.activo || !Array.isArray(diaCfg.bloques) || !diaCfg.bloques.length) {
    return { habilitadoBot: false, modo24_7: false, diaNombre, dow, bloques: [], turnos: [] };
  }

  const vistos = new Set();
  const turnos = [];
  for (const b of diaCfg.bloques) {
    const iniMin = aMinutos(b.inicio);
    const finMin = aMinutos(b.fin);
    for (let m = iniMin; m + 60 <= finMin; m += 60) {
      const hIni = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const hFin = `${String(Math.floor((m + 60) / 60)).padStart(2, '0')}:${String((m + 60) % 60).padStart(2, '0')}`;
      if (!vistos.has(hIni)) {
        vistos.add(hIni);
        turnos.push({
          hora: hIni,
          fin: hFin,
          etiqueta: `${formatearHora12(hIni)} a ${formatearHora12(hFin)}`
        });
      }
    }
  }
  turnos.sort((a, b) => a.hora.localeCompare(b.hora));

  return {
    habilitadoBot: turnos.length > 0,
    modo24_7: false,
    diaNombre,
    dow,
    bloques: diaCfg.bloques,
    turnos
  };
}

module.exports = {
  DIAS_SEMANA,
  DEFAULT_HORARIO_BOT,
  cloneDefaultHorarioBot,
  normalizarHorarioBot,
  getHorarioBot,
  generarResumenHorarioBot,
  obtenerTurnosBotParaFecha,
  isBotHorarioRestringido,
  formatearHora12
};
