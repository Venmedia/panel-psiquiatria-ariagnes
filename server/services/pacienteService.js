'use strict';
const db = require('../db');

function normalizarTelefono(v) {
  return String(v || '').replace(/\D/g, '');
}

function normalizarTelefonoWhatsApp(v) {
  const d = normalizarTelefono(v);
  if (/^0\d{10}$/.test(d)) return '58' + d.slice(1);
  return d;
}

function telefonoDeJid(jid) {
  return normalizarTelefono(String(jid || '').split('@')[0]);
}

function extraerSub10(tel) {
  return normalizarTelefono(tel).slice(-10);
}

function buscarPacientePorTelefono(telefono) {
  const tel = normalizarTelefono(telefono);
  if (!tel) return null;
  const sub10 = tel.slice(-10);
  return db.prepare(`
    SELECT id, nombre, apellido, cedula, telefono, tipo, edad,
      (SELECT fecha || ' ' || hora FROM citas
       WHERE paciente_id=pacientes.id AND fecha >= date('now') AND estado NOT IN ('cancelada','atendida')
       ORDER BY fecha, hora LIMIT 1) AS proxima_cita
    FROM pacientes
    WHERE replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(', ''),')','') LIKE ?
       OR telefono LIKE ?
    LIMIT 1
  `).get('%' + sub10, '%' + sub10);
}

function identificarContactoCompleto(telefono, jid = '') {
  const tel = normalizarTelefono(telefono);
  const sub10 = tel ? tel.slice(-10) : '';

  // 1. Paciente registrado
  const pac = buscarPacientePorTelefono(telefono);
  if (pac) {
    return {
      encontrado: true,
      tipo: 'paciente',
      paciente: pac,
      nombre: `${pac.nombre} ${pac.apellido || ''}`.trim(),
      nombreCorto: pac.nombre,
      telefono: pac.telefono || tel,
      cedula: pac.cedula || null,
      proxima_cita: pac.proxima_cita || null,
      origen: 'pacientes'
    };
  }

  // 2. Agenda de contactos (Google / manual)
  if (sub10) {
    const ag = db.prepare(`
      SELECT nombre, apellido, telefono, paciente_id, origen
      FROM agenda_contactos
      WHERE replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(', ''),')','') LIKE ?
      LIMIT 1
    `).get('%' + sub10);

    if (ag && ag.nombre) {
      const fullNom = `${ag.nombre} ${ag.apellido || ''}`.trim();
      return {
        encontrado: true,
        tipo: 'agenda',
        agenda: ag,
        nombre: fullNom,
        nombreCorto: ag.nombre,
        telefono: ag.telefono || tel,
        origen: 'agenda_contactos'
      };
    }

    // 3. Contactos WhatsApp (Evolution / Baileys)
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

    if (cwa) {
      const validName = (cwa.name && !['você','voce','you'].includes(cwa.name.toLowerCase())) ? cwa.name : cwa.push_name;
      if (validName) {
        return {
          encontrado: true,
          tipo: 'wa',
          nombre: validName,
          nombreCorto: validName.split(' ')[0],
          telefono: tel,
          profilePic: cwa.profile_pic_url,
          origen: 'contactos_wa'
        };
      }
    }
  }

  return {
    encontrado: false,
    tipo: 'desconocido',
    nombre: tel ? `+${tel}` : 'Paciente',
    nombreCorto: 'Paciente',
    telefono: tel
  };
}

module.exports = {
  normalizarTelefono,
  normalizarTelefonoWhatsApp,
  telefonoDeJid,
  extraerSub10,
  buscarPacientePorTelefono,
  identificarContactoCompleto
};
