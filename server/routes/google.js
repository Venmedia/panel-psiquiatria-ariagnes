'use strict';
const path       = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
require('dotenv').config({ path: path.join(__dirname, '../.env') });
require('dotenv').config();
const router     = require('express').Router();
const fs         = require('fs');
const { google } = require('googleapis');
const db         = require('../db');

// ══════════════════════════════════════════════════════════════
//  AUTENTICACIÓN GOOGLE (OAuth2 cuenta enlazada + fallback Service Account)
// ══════════════════════════════════════════════════════════════

// ─── SERVICE ACCOUNT (opcional para Calendar) ───
const SA_PATH = path.join(__dirname, '../service_account.json');
let _saAuth = null;

function getSAAuth() {
  if (_saAuth) return _saAuth;
  if (!fs.existsSync(SA_PATH)) return null;
  try {
    _saAuth = new google.auth.GoogleAuth({
      keyFile: SA_PATH,
      scopes: ['https://www.googleapis.com/auth/calendar']
    });
    return _saAuth;
  } catch(e) {
    console.error('[Google SA] Error cargando service account:', e.message);
    return null;
  }
}

function getCalendarAuth() {
  if (cargarTokensDrive()) {
    const creds = oauth2Client.credentials || {};
    const scopeStr = String(creds.scope || '');
    if (scopeStr.includes('calendar') || !fs.existsSync(SA_PATH)) {
      return { auth: oauth2Client, via: 'oauth2_panel' };
    }
  }
  const sa = getSAAuth();
  if (sa) return { auth: sa, via: 'service_account' };
  return null;
}

// ─── OAUTH2 Desktop App — solo Drive ───
const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI || 'urn:ietf:wg:oauth:2.0:oob'
);

function getDoctorNombre(docId, corto = false) {
  try {
    const d = db.prepare(`SELECT nombre, nombre_corto FROM doctores WHERE id = ?`).get(docId);
    if (d) return corto ? (d.nombre_corto || d.nombre) : d.nombre;
  } catch(e) {}
  if (!docId || docId === 'ac') return corto ? 'Dra. Ariagnes' : 'Dra. Ariagnes Corona';
  return docId || 'Dra. Ariagnes Corona';
}

// Auto-guardar cuando googleapis renueva el access_token
oauth2Client.on('tokens', (nuevosTokens) => {
  try {
    const actual = db.prepare(`SELECT valor FROM configuracion WHERE clave='google_tokens'`).get();
    const base = actual ? JSON.parse(actual.valor) : {};
    const merged = { ...base, ...nuevosTokens };
    if (!merged.refresh_token && base.refresh_token) merged.refresh_token = base.refresh_token;
    db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('google_tokens', ?)`).run(JSON.stringify(merged));
    oauth2Client.setCredentials(merged);
    console.log('[Google OAuth] ✓ Token Drive renovado automáticamente');
  } catch(e) { console.error('[Google OAuth] Error guardando token:', e.message); }
});

function cargarTokensDrive() {
  const t = db.prepare(`SELECT valor FROM configuracion WHERE clave='google_tokens'`).get();
  if (t) {
    try { oauth2Client.setCredentials(JSON.parse(t.valor)); return true; } catch(e) {}
  }
  return false;
}
cargarTokensDrive();

// ─── Estado en memoria ───
let _calendarOk = false;  // SA
let _driveOk    = false;  // OAuth

// ─── KEEPALIVE Calendar (OAuth2 panel o SA) — cada 20 min ───
async function keepaliveCalendar() {
  const calAuth = getCalendarAuth();
  if (!calAuth) { _calendarOk = false; return; }
  try {
    const cal = google.calendar({ version: 'v3', auth: calAuth.auth });
    await cal.events.list({ calendarId: getCalendarId(), maxResults: 1, timeMin: new Date().toISOString() });
    _calendarOk = true;
    console.log(`[Google Calendar (${calAuth.via})] ✓ OK —`, new Date().toLocaleTimeString('es-VE', { timeZone: 'America/Caracas' }));
  } catch(e) {
    _calendarOk = false;
    console.error('[Google Calendar] keepalive falló:', e.message);
  }
}

// ─── KEEPALIVE Drive (OAuth) — cada 20 min ───
async function keepaliveDrive() {
  if (!cargarTokensDrive()) { _driveOk = false; return; }
  try {
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    await drive.about.get({ fields: 'user' });
    _driveOk = true;
    db.prepare(`INSERT OR REPLACE INTO configuracion (clave,valor) VALUES ('google_last_ok',?)`).run(new Date().toISOString());
    console.log('[Google OAuth] ✓ Drive OK —', new Date().toLocaleTimeString('es-VE', { timeZone: 'America/Caracas' }));
  } catch(e) {
    _driveOk = false;
    if (e.message?.includes('invalid_grant')) {
      try { db.prepare(`INSERT OR REPLACE INTO configuracion (clave,valor) VALUES ('google_token_invalido','true')`).run(); } catch(e2) {}
    }
    console.error('[Google OAuth] Drive keepalive falló:', e.message);
  }
}

// ─── KEEPALIVE Google Contacts (OAuth) — cada 15 min ───
async function sincronizarGoogleContacts() {
  if (!cargarTokensDrive()) return { ok: false, error: 'Google OAuth no conectado' };
  try {
    const people = google.people({ version: 'v1', auth: oauth2Client });
    const res = await people.people.connections.list({
      resourceName: 'people/me',
      personFields: 'names,phoneNumbers,photos',
      pageSize: 1000
    });
    const connections = res.data.connections || [];
    let importados = 0, actualizados = 0;

    for (const p of connections) {
      const nameObj = (p.names && p.names[0]) || {};
      const displayName = nameObj.displayName || `${nameObj.givenName || ''} ${nameObj.familyName || ''}`.trim();
      const phones = p.phoneNumbers || [];

      for (const ph of phones) {
        const rawVal = ph.value || '';
        const digits = rawVal.replace(/\D/g, '');
        if (digits.length < 7) continue;
        const sub10 = digits.slice(-10);
        const telNorm = digits.startsWith('58') ? digits : ('58' + (digits.startsWith('0') ? digits.slice(1) : digits));
        const jid = `${telNorm}@s.whatsapp.net`;

        // Check if patient exists
        const pac = db.prepare(`SELECT id FROM pacientes WHERE replace(replace(replace(replace(replace(COALESCE(telefono,''),'+',''),'-',''),' ',''),'(', ''),')','') LIKE ?`).get('%' + sub10);

        // Upsert into agenda_contactos
        const exAg = db.prepare(`SELECT telefono FROM agenda_contactos WHERE telefono = ? OR telefono LIKE ?`).get(telNorm, '%' + sub10);
        if (exAg) {
          db.prepare(`UPDATE agenda_contactos SET nombre = ?, apellido = ?, paciente_id = ?, origen = 'google', updated_at = datetime('now') WHERE telefono = ?`)
            .run(nameObj.givenName || displayName || 'Contacto', nameObj.familyName || '', pac?.id || null, exAg.telefono);
          actualizados++;
        } else {
          db.prepare(`INSERT INTO agenda_contactos (telefono, paciente_id, nombre, apellido, origen, updated_at) VALUES (?, ?, ?, ?, 'google', datetime('now'))`)
            .run(telNorm, pac?.id || null, nameObj.givenName || displayName || 'Contacto', nameObj.familyName || '');
          importados++;
        }

        // Also ensure in contactos_wa
        const exCwa = db.prepare(`SELECT id FROM contactos_wa WHERE jid = ? OR telefono LIKE ?`).get(jid, '%' + sub10);
        if (exCwa) {
          if (displayName && (!exCwa.push_name || exCwa.push_name.toLowerCase() === 'você')) {
            db.prepare(`UPDATE contactos_wa SET push_name = ?, name = ?, updated_at = datetime('now') WHERE id = ?`).run(displayName, displayName, exCwa.id);
          }
        } else {
          db.prepare(`INSERT INTO contactos_wa (jid, telefono, push_name, name, updated_at) VALUES (?, ?, ?, ?, datetime('now'))`).run(jid, telNorm, displayName || null, displayName || null);
        }
      }
    }

    console.log(`[Google Contacts] ✓ Sincronizados ${connections.length} contactos de Google`);
    return { ok: true, total: connections.length, importados, actualizados };
  } catch(e) {
    if (!e.message?.includes('insufficient authentication scopes')) {
      console.warn('[Google Contacts] Nota:', e.message);
    }
    return { ok: false, error: e.message };
  }
}

setTimeout(() => { keepaliveCalendar(); keepaliveDrive(); sincronizarGoogleContacts(); }, 15000);
setInterval(keepaliveCalendar, 20 * 60 * 1000);
setInterval(keepaliveDrive,    20 * 60 * 1000);
setInterval(sincronizarGoogleContacts, 15 * 60 * 1000);

// ─── ID del calendario ───
function getCalendarId() {
  const r = db.prepare(`SELECT valor FROM configuracion WHERE clave='google_calendar_id'`).get();
  return r ? r.valor : 'primary';
}

// ══════════════════════════════════════════════════════════════
//  FUNCIONES EXPORTADAS
// ══════════════════════════════════════════════════════════════

// ─── Calendar: crear evento (cuenta Google enlazada o SA) ───
async function crearEventoCalendario(cita, pacienteExtra = null) {
  const calAuth = getCalendarAuth();
  if (!calAuth) throw new Error('Google Calendar no configurado (enlaza tu cuenta Google en Configuración)');
  const calendar = google.calendar({ version: 'v3', auth: calAuth.auth });

  const horaStr = (cita.hora || '08:00').slice(0, 5);
  const [startH, startM] = horaStr.split(':').map(Number);
  const duracion = Number(cita.duracion || cita.trat_min || 60);
  const totalFinMin = (startH * 60 + startM) + duracion;
  const endH = Math.floor(totalFinMin / 60);
  const endM = totalFinMin % 60;
  const pad = n => String(n).padStart(2, '0');

  const startDateTime = `${cita.fecha}T${pad(startH)}:${pad(startM)}:00-04:00`;
  const endDateTime = `${cita.fecha}T${pad(endH)}:${pad(endM)}:00-04:00`;
  const docNombres = { [cita.doc_id || 'ac']: getDoctorNombre(cita.doc_id || 'ac', true), ac: 'Dra. Ariagnes' };

  let nomPaciente = (cita.paciente || '').trim();
  if (!nomPaciente && (cita.pac_nombre || pacienteExtra?.nombre)) {
    nomPaciente = `${cita.pac_nombre || pacienteExtra.nombre} ${cita.pac_apellido || pacienteExtra.apellido || ''}`.trim();
  }
  if (!nomPaciente && cita.paciente_id) {
    try {
      const pRow = db.prepare('SELECT nombre, apellido, telefono FROM pacientes WHERE id=?').get(cita.paciente_id);
      if (pRow) {
        nomPaciente = `${pRow.nombre} ${pRow.apellido || ''}`.trim();
        if (!cita.telefono) cita.telefono = pRow.telefono;
      }
    } catch(e) {}
  }
  if (!nomPaciente) nomPaciente = 'Paciente';

  let nomTratamiento = cita.tratamiento || cita.trat_nombre || cita.nota || 'Consulta y valoración';
  let telPaciente = cita.telefono || cita.pac_tel || pacienteExtra?.telefono || '';

  const event = {
    summary: `Psiquiatría: ${nomPaciente} - ${nomTratamiento}`,
    description: `Paciente: ${nomPaciente}\nTeléfono: ${telPaciente}\nEspecialista: ${docNombres[cita.doc_id || 'ac'] || cita.doc_id || 'Dra. Ariagnes Corona'}\nMotivo / Servicio: ${nomTratamiento}`,
    start: { dateTime: startDateTime, timeZone: 'America/Caracas' },
    end:   { dateTime: endDateTime,   timeZone: 'America/Caracas' },
    colorId: '9'
  };
  const res = await calendar.events.insert({ calendarId: getCalendarId(), resource: event });
  return res.data;
}

// ─── Calendar: modificar evento ───
async function modificarEventoCalendario(eventId, cita) {
  const calAuth = getCalendarAuth();
  if (!calAuth) throw new Error('Google Calendar no configurado');
  const calendar = google.calendar({ version: 'v3', auth: calAuth.auth });

  const horaStr = (cita.hora || '08:00').slice(0, 5);
  const [startH, startM] = horaStr.split(':').map(Number);
  const duracion = Number(cita.duracion || 60);
  const totalFinMin = (startH * 60 + startM) + duracion;
  const endH = Math.floor(totalFinMin / 60);
  const endM = totalFinMin % 60;
  const pad = n => String(n).padStart(2, '0');

  const startDateTime = `${cita.fecha}T${pad(startH)}:${pad(startM)}:00-04:00`;
  const endDateTime = `${cita.fecha}T${pad(endH)}:${pad(endM)}:00-04:00`;

  const res = await calendar.events.patch({
    calendarId: getCalendarId(), eventId,
    resource: { start: { dateTime: startDateTime, timeZone: 'America/Caracas' }, end: { dateTime: endDateTime, timeZone: 'America/Caracas' } }
  });
  return res.data;
}

// ─── Calendar: eliminar evento ───
async function eliminarEventoCalendario(eventId) {
  const calAuth = getCalendarAuth();
  if (!calAuth) throw new Error('Google Calendar no configurado');
  const calendar = google.calendar({ version: 'v3', auth: calAuth.auth });
  await calendar.events.delete({ calendarId: getCalendarId(), eventId });
}

// ─── Gmail: enviar correo (OAuth) ───
async function enviarCorreo(destinatario, asunto, cuerpo) {
  if (!cargarTokensDrive()) { console.warn('[Gmail] Drive OAuth no configurado, correo omitido'); return; }
  const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
  const emailLines = [
    `To: ${destinatario}`,
    `Subject: =?utf-8?B?${Buffer.from(asunto).toString('base64')}?=`,
    `Content-Type: text/html; charset=utf-8`, '', cuerpo
  ];
  const base64 = Buffer.from(emailLines.join('\r\n')).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
  await gmail.users.messages.send({ userId: 'me', requestBody: { raw: base64 } });
}

// ─── Drive: obtener o crear carpeta raíz (OAuth) ───
async function obtenerOCrearCarpetaRaiz() {
  if (!cargarTokensDrive()) throw new Error('Drive OAuth no configurado');
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const q = "mimeType='application/vnd.google-apps.folder' and name='Psiquiatria Dra. Ariagnes - Historias' and trashed=false";
  const res = await drive.files.list({ q, fields: 'files(id)', spaces: 'drive' });
  if (res.data.files.length > 0) return res.data.files[0].id;
  const folder = await drive.files.create({
    resource: { name: 'Psiquiatria Dra. Ariagnes - Historias', mimeType: 'application/vnd.google-apps.folder' },
    fields: 'id'
  });
  return folder.data.id;
}

// ─── Drive: crear carpeta de paciente (OAuth) ───
async function crearCarpetaPaciente(cedula, nombre) {
  if (!cargarTokensDrive()) return null;
  try {
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    const raizId = await obtenerOCrearCarpetaRaiz();
    const ciLabel = (cedula && !String(cedula).startsWith('SIN-CI-')) ? String(cedula).trim() : (cedula ? `CI_PENDIENTE_${String(cedula).slice(-6)}` : 'CI_PENDIENTE');
    const folderName = `${ciLabel} - ${(nombre || 'Paciente').trim()}`;
    const q = `mimeType='application/vnd.google-apps.folder' and name='${folderName.replace(/'/g,"\\'")}' and '${raizId}' in parents and trashed=false`;
    const res = await drive.files.list({ q, fields: 'files(id, webViewLink)', spaces: 'drive' });
    if (res.data.files.length > 0) {
      try { await asegurarEstructuraExpedienteDrive(res.data.files[0].id); } catch(e) {}
      return res.data.files[0];
    }
    const folder = await drive.files.create({
      resource: { name: folderName, mimeType: 'application/vnd.google-apps.folder', parents: [raizId] },
      fields: 'id, webViewLink'
    });
    try { await asegurarEstructuraExpedienteDrive(folder.data.id); } catch(e) {}
    return folder.data;
  } catch(e) { console.error('[Drive OAuth] crearCarpetaPaciente:', e.message); return null; }
}

// ─── Drive: asegurar subcarpeta (OAuth) ───
async function asegurarSubcarpeta(padreId, nombre) {
  if (!cargarTokensDrive()) return null;
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const nombreQ = String(nombre).replace(/'/g, "\\'");
  const q = `mimeType='application/vnd.google-apps.folder' and name='${nombreQ}' and '${padreId}' in parents and trashed=false`;
  const res = await drive.files.list({ q, fields: 'files(id, webViewLink)', spaces: 'drive' });
  if (res.data.files.length > 0) return res.data.files[0];
  const folder = await drive.files.create({
    resource: { name: nombre, mimeType: 'application/vnd.google-apps.folder', parents: [padreId] },
    fields: 'id, webViewLink'
  });
  return folder.data;
}

async function asegurarEstructuraExpedienteDrive(folderId) {
  if (!folderId) return null;
  const base = {};
  for (const nombre of ['Historias_Generales', 'Visitas', 'Adjuntos', 'Recipes', 'Informes_Medicos']) {
    base[nombre] = await asegurarSubcarpeta(folderId, nombre);
  }
  return base;
}

// ─── Drive: subir o actualizar archivo (OAuth) ───
async function subirArchivoDrive(padreId, nombre, mimeType, contenido) {
  if (!cargarTokensDrive()) throw new Error('Drive OAuth no configurado');
  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  const { Readable } = require('stream');
  const buffer = Buffer.isBuffer(contenido) ? contenido : Buffer.from(String(contenido), 'utf8');
  const media = { mimeType, body: Readable.from(buffer) };
  const nombreQ = String(nombre).replace(/'/g, "\\'");
  const q = `name='${nombreQ}' and '${padreId}' in parents and trashed=false`;
  const res = await drive.files.list({ q, fields: 'files(id, webViewLink)', spaces: 'drive' });
  if (res.data.files.length > 0) {
    const upd = await drive.files.update({ fileId: res.data.files[0].id, media, fields: 'id, webViewLink' });
    return upd.data;
  }
  const cre = await drive.files.create({ resource: { name: nombre, parents: [padreId] }, media, fields: 'id, webViewLink' });
  return cre.data;
}

// ─── Drive: subir resumen de visita con subcarpeta por fecha y actualización de Historia General (OAuth) ───
async function subirResumenVisita(paciente, visita) {
  if (!cargarTokensDrive()) return null;
  try {
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    
    // 1. Asegurar carpeta raíz del paciente
    let rootFolderId = paciente.drive_folder_id;
    if (!rootFolderId) {
      const folder = await crearCarpetaPaciente(paciente.cedula, (paciente.nombre + ' ' + (paciente.apellido || '')).trim());
      if (folder && folder.id) {
        rootFolderId = folder.id;
        db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink || ('https://drive.google.com/drive/folders/' + folder.id), paciente.id);
        paciente.drive_folder_id = folder.id;
      }
    }
    if (!rootFolderId) return null;

    const estructura = await asegurarEstructuraExpedienteDrive(rootFolderId);

    // 2. Crear subcarpeta de la visita dentro de Visitas: "YYYY-MM-DD - Visita X"
    const subfolderName = `${visita.fecha || 'Sin_Fecha'} - Visita ${visita.id || ''}`.trim();
    const visitaFolder = await asegurarSubcarpeta(estructura?.Visitas?.id || rootFolderId, subfolderName);
    const targetFolderId = visitaFolder?.id || estructura?.Visitas?.id || rootFolderId;

    // 3. Subir resumen de la visita en la subcarpeta
    const procedimientosTexto = (visita.procedimientos || [])
      .map(p => `  - Pieza ${p.pieza || 'N/A'}: ${p.tratamiento} (${p.estado || 'Realizado'})`).join('\n') || '  Sin procedimientos tabulados';
    const clinicaNombre = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_nombre'`).get()?.valor || process.env.CLINIC_NAME || 'Consultorio Odontológico';
    const contenido = [
      `${clinicaNombre} — Historia Clínica de Visita`, `================================`,
      `Paciente : ${paciente.nombre} ${paciente.apellido || ''}`,
      `Cédula   : ${paciente.cedula || 'Sin CI'}`,
      `Fecha    : ${visita.fecha} ${visita.hora || ''}`,
      `Doctor   : ${getDoctorNombre(visita.doc_id)}`,
      ``, `MOTIVO DE CONSULTA:\n${visita.motivo || 'No especificado'}`,
      ``, `DIAGNÓSTICO:\n${visita.diagnostico || 'No especificado'}`,
      ``, `TRATAMIENTOS / PROCEDIMIENTOS:\n${procedimientosTexto}`,
      ``, `BITÁCORA CLÍNICA:\n${visita.bitacora || 'Sin notas'}`,
      ``, `INDICACIONES:\n${visita.indicaciones || 'Ninguna'}`,
      ``, `PRÓXIMO CONTROL:\n${visita.prox_control || visita.proximo_control || 'No especificado'}`,
      ``, `Costo: $${visita.costo || 0} USD | Abonado: $${visita.abono || 0} USD`,
      ``, `Generado por ${clinicaNombre} — ${new Date().toLocaleString('es-VE', { timeZone: 'America/Caracas' })}`
    ].join('\n');

    await subirArchivoDrive(targetFolderId, `Resumen_Visita_${visita.fecha}.txt`, 'text/plain; charset=utf-8', contenido);
    console.log(`[Drive OAuth] ✓ Subcarpeta "${subfolderName}" actualizada con Resumen_Visita.txt`);

    // 3b. Subir fotografías y adjuntos de la visita a Drive
    try {
      let adjuntosVisita = [];
      try {
        adjuntosVisita = db.prepare('SELECT * FROM visita_adjuntos WHERE visita_id = ?').all(visita.id || 0);
      } catch(e) {}

      const adjuntosAProcesar = (adjuntosVisita && adjuntosVisita.length) ? adjuntosVisita : (visita.adjuntos || []);
      
      if (adjuntosAProcesar && adjuntosAProcesar.length) {
        // Subcarpeta de Adjuntos de la visita específica
        const adjVisitaFolder = await asegurarSubcarpeta(targetFolderId, 'Adjuntos');
        const adjVisitaTargetId = adjVisitaFolder?.id || targetFolderId;
        // Carpeta general de Adjuntos del paciente
        const adjGeneralFolder = estructura?.Adjuntos?.id ? estructura.Adjuntos : await asegurarSubcarpeta(rootFolderId, 'Adjuntos');
        const adjGeneralTargetId = adjGeneralFolder?.id || rootFolderId;

        const fechaVisita = visita.fecha || new Date().toISOString().split('T')[0];

        for (let idx = 0; idx < adjuntosAProcesar.length; idx++) {
          const a = adjuntosAProcesar[idx];
          const rawData = a.data || a.base64 || '';
          const desc = a.descripcion || a.t || a.nombre || `Foto_${idx + 1}`;
          const ext = (a.nombre && a.nombre.includes('.')) ? a.nombre.split('.').pop() : (a.n && a.n.includes('.')) ? a.n.split('.').pop() : 'jpg';
          
          // Formato solicitado: Descripción legible + fecha de la visita + extensión
          const sanitizedDesc = (desc || 'Foto_Clinica')
            .replace(/[/\\?%*:|"<>]/g, '_')
            .replace(/\s+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_|_$/g, '');
          const cleanName = `${sanitizedDesc}_${fechaVisita}_${idx + 1}.${ext}`;
          let mime = ext === 'png' ? 'image/png' : ext === 'pdf' ? 'application/pdf' : 'image/jpeg';

          let buf = null;
          if (rawData && rawData.includes('base64')) {
            const cleanBase64 = rawData.replace(/^data:[^;]+;base64,/, '');
            buf = Buffer.from(cleanBase64, 'base64');
          } else if (rawData.startsWith('http') === false && a.n) {
            // Intentar leer de disco local si solo hay ruta relativa
            try {
              const { obtenerCarpetaPaciente } = require('../services/historia_service');
              const { fullPath } = obtenerCarpetaPaciente(paciente);
              const localPath = path.join(fullPath, 'Visitas', `Visita_${fechaVisita}`, 'Adjuntos', a.n);
              if (fs.existsSync(localPath)) {
                buf = fs.readFileSync(localPath);
              }
            } catch(eFs) {}
          }

          if (buf) {
            // Subir a la carpeta Adjuntos de la visita
            const driveFile = await subirArchivoDrive(adjVisitaTargetId, cleanName, mime, buf);
            // También asegurar copia en la carpeta principal Adjuntos del expediente del paciente
            try {
              if (adjGeneralTargetId && adjGeneralTargetId !== adjVisitaTargetId) {
                await subirArchivoDrive(adjGeneralTargetId, cleanName, mime, buf);
              }
            } catch(eGen) {}

            if (driveFile && driveFile.webViewLink && a.id) {
              try {
                db.prepare('UPDATE visita_adjuntos SET url=? WHERE id=?').run(driveFile.webViewLink, a.id);
              } catch(e) {}
            }
            console.log(`[Drive OAuth] ✓ Fotografía "${cleanName}" subida a Drive (${buf.length} bytes)`);
          }
        }
      }
    } catch(eAdj) {
      console.error('[Drive OAuth] Error subiendo adjuntos a Drive:', eAdj.message);
    }

    // 4. Si hay recetas asociadas a la visita o fecha, subirlas también en la subcarpeta
    try {
      const recetas = db.prepare('SELECT * FROM recipes WHERE paciente_id=? AND (visita_id=? OR fecha=?)').all(paciente.id, visita.id, visita.fecha);
      for (const rec of recetas) {
        const clinicaNombre = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_nombre'`).get()?.valor || process.env.CLINIC_NAME || 'Consultorio Odontológico';
        const txtRec = [
          `${clinicaNombre} — Récipe Médico Oficial`, `================================`,
          `Paciente : ${paciente.nombre} ${paciente.apellido || ''} (CI: ${paciente.cedula || 'Sin CI'})`,
          `Fecha    : ${rec.fecha || visita.fecha}`,
          `Doctor   : ${getDoctorNombre(rec.doctor_id)}`,
          ``, `MEDICAMENTOS:\n${rec.medicamentos || '—'}`,
          ``, `INDICACIONES:\n${rec.indicaciones || 'Ninguna'}`,
          ``, `Emitido por ${clinicaNombre}`
        ].join('\n');
        await subirArchivoDrive(estructura?.Recipes?.id || targetFolderId, `Recipe_${rec.fecha || visita.fecha}_${rec.id}.txt`, 'text/plain; charset=utf-8', txtRec);
      }
    } catch(eRec) {}

    // 5. Regenerar y subir Historia Clínica General PDF en la raíz de la carpeta del paciente
    try {
      const { generarPdfHistoriaGeneral } = require('../services/historia_service');
      const todasLasVisitas = db.prepare('SELECT * FROM visitas WHERE paciente_id = ? ORDER BY fecha DESC').all(paciente.id);
      todasLasVisitas.forEach(v => {
        v.procedimientos = db.prepare('SELECT * FROM procedimientos WHERE visita_id=?').all(v.id);
      });
      const todasRecetas = db.prepare('SELECT * FROM recipes WHERE paciente_id = ? ORDER BY fecha DESC').all(paciente.id);
      const pdfBuf = generarPdfHistoriaGeneral(paciente, todasLasVisitas, todasRecetas);
      await subirArchivoDrive(estructura?.Historias_Generales?.id || rootFolderId, `Historia_Clinica_General_${paciente.cedula || paciente.id}.pdf`, 'application/pdf', pdfBuf);
      console.log(`[Drive OAuth] ✓ Historia_Clinica_General.pdf actualizada en raíz de Drive`);
    } catch(ePdf) {
      console.error('[Drive OAuth] Error actualizando PDF general:', ePdf.message);
    }

    return true;
  } catch(e) {
    console.error('[Drive OAuth] Error en subirResumenVisita:', e.message);
    return null;
  }
}

// Sincronizar todas las visitas y documentos de un paciente a Google Drive
async function sincronizarExpedientePacienteDrive(pacienteId) {
  const pac = db.prepare('SELECT * FROM pacientes WHERE id=?').get(pacienteId);
  if (!pac) return { ok: false, error: 'Paciente no encontrado' };
  const visitas = db.prepare('SELECT * FROM visitas WHERE paciente_id=? ORDER BY fecha ASC').all(pacienteId);
  visitas.forEach(v => {
    v.procedimientos = db.prepare('SELECT * FROM procedimientos WHERE visita_id=?').all(v.id);
  });
  
  for (const v of visitas) {
    await subirResumenVisita(pac, v);
  }

  try {
    const { generarPdfInformeMedico, generarHtmlInformeMedico } = require('../services/informe_service');
    const informes = db.prepare('SELECT * FROM informes_medicos WHERE paciente_id=? ORDER BY fecha ASC').all(pacienteId);
    for (const inf of informes) {
      const pdfBuf = generarPdfInformeMedico(inf, pac);
      const htmlStr = generarHtmlInformeMedico(inf, pac);
      await subirInformeDrive(pac, inf, pdfBuf, htmlStr);
    }
  } catch (eInf) {}

  return { ok: true, totalVisitas: visitas.length };
}

// ─── Drive: subir informe médico psiquiátrico (PDF + actualizar Historia General) ───
async function subirInformeDrive(paciente, informe, pdfBuffer, htmlString = null) {
  if (!cargarTokensDrive()) return { ok: false, reason: 'Drive OAuth no conectado' };
  try {
    const pacNombreFull = (paciente.nombre + ' ' + (paciente.apellido || '')).trim();
    let rootFolderId = paciente.drive_folder_id;
    if (!rootFolderId) {
      const folder = await crearCarpetaPaciente(paciente.cedula || 'S_C', pacNombreFull || 'Paciente');
      if (folder && folder.id) {
        rootFolderId = folder.id;
        if (paciente.id) {
          db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?')
            .run(folder.id, folder.webViewLink || ('https://drive.google.com/drive/folders/' + folder.id), paciente.id);
          paciente.drive_folder_id = folder.id;
          paciente.drive_url = folder.webViewLink || ('https://drive.google.com/drive/folders/' + folder.id);
        }
      }
    }
    if (!rootFolderId) return { ok: false, reason: 'No se pudo obtener carpeta Drive' };

    const estructura = await asegurarEstructuraExpedienteDrive(rootFolderId);
    const informesFolderId = estructura?.Informes_Medicos?.id || rootFolderId;
    const historiasFolderId = estructura?.Historias_Generales?.id || rootFolderId;

    const fechaStr = informe.fecha || new Date().toISOString().split('T')[0];
    const tipoStr = (informe.tipo_informe || 'general').replace(/[^a-z0-9_-]/gi, '');
    const pacNom = (pacNombreFull || 'Paciente').replace(/\s+/g, '_').replace(/[/\\?%*:|"<>]/g, '');
    const pdfName = `Informe_Medico_${tipoStr}_${fechaStr}_${pacNom}_${informe.id}.pdf`;

    const uploadedPdf = await subirArchivoDrive(informesFolderId, pdfName, 'application/pdf', pdfBuffer);
    if (htmlString) {
      const htmlName = `Informe_Medico_${tipoStr}_${fechaStr}_${pacNom}_${informe.id}.html`;
      await subirArchivoDrive(informesFolderId, htmlName, 'text/html; charset=utf-8', htmlString).catch(() => {});
    }

    // Actualizar Historia Clínica General junto con el informe en Historias_Generales
    if (paciente.id) {
      try {
        const { generarPdfHistoriaGeneral } = require('../services/historia_service');
        const todasLasVisitas = db.prepare('SELECT * FROM visitas WHERE paciente_id = ? ORDER BY fecha DESC').all(paciente.id);
        todasLasVisitas.forEach(v => {
          v.procedimientos = db.prepare('SELECT * FROM procedimientos WHERE visita_id=?').all(v.id);
        });
        const todasRecetas = db.prepare('SELECT * FROM recipes WHERE paciente_id = ? ORDER BY fecha DESC').all(paciente.id);
        const historiaPdf = generarPdfHistoriaGeneral(paciente, todasLasVisitas, todasRecetas);
        await subirArchivoDrive(historiasFolderId, `Historia_Clinica_General_${paciente.cedula || paciente.id}.pdf`, 'application/pdf', historiaPdf);
      } catch (eHist) {}
    }

    return {
      ok: true,
      fileId: uploadedPdf?.id || null,
      webViewLink: uploadedPdf?.webViewLink || estructura?.Informes_Medicos?.webViewLink || paciente.drive_url || null,
      folderUrl: estructura?.Informes_Medicos?.webViewLink || paciente.drive_url || null
    };
  } catch (e) {
    console.error('[Drive OAuth] Error subiendo informe médico a Google Drive:', e.message);
    return { ok: false, reason: e.message };
  }
}

// ─── Drive: subir récipe e indicaciones oficiales en imagen PNG a Google Drive ───
async function subirRecipeDrive(paciente, recipeId, fecha, bufferRp, bufferInd) {
  if (!cargarTokensDrive()) return null;
  try {
    let rootFolderId = paciente.drive_folder_id;
    if (!rootFolderId) {
      const folder = await crearCarpetaPaciente(paciente.cedula || 'S_C', (paciente.nombre + ' ' + (paciente.apellido || '')).trim());
      if (folder && folder.id) {
        rootFolderId = folder.id;
        if (paciente.id) {
          db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink || ('https://drive.google.com/drive/folders/' + folder.id), paciente.id);
          paciente.drive_folder_id = folder.id;
        }
      }
    }
    if (!rootFolderId) return null;

    const estructura = await asegurarEstructuraExpedienteDrive(rootFolderId);
    const recipesFolderId = estructura?.Recipes?.id || rootFolderId;
    const fechaStr = fecha || new Date().toISOString().split('T')[0];
    const pacNom = (paciente.nombre + '_' + (paciente.apellido || '')).trim().replace(/\s+/g, '_');

    if (bufferRp) {
      const fileNameRp = `Recipe_Rp_${fechaStr}_${pacNom}_${recipeId}.png`;
      await subirArchivoDrive(recipesFolderId, fileNameRp, 'image/png', bufferRp);
      console.log(`[Drive OAuth] ✓ ${fileNameRp} subido a la carpeta Recipes de Google Drive`);
    }

    if (bufferInd) {
      const fileNameInd = `Indicaciones_${fechaStr}_${pacNom}_${recipeId}.png`;
      await subirArchivoDrive(recipesFolderId, fileNameInd, 'image/png', bufferInd);
      console.log(`[Drive OAuth] ✓ ${fileNameInd} subido a la carpeta Recipes de Google Drive`);
    }

    return true;
  } catch(e) {
    console.error('[Drive OAuth] Error subiendo récipe a Google Drive:', e.message);
    return null;
  }
}


// ─── Calendar: obtener eventos ───
async function obtenerEventosGoogle(timeMin, timeMax) {
  const calAuth = getCalendarAuth();
  if (!calAuth) return [];
  try {
    const cal = google.calendar({ version: 'v3', auth: calAuth.auth });
    const res = await cal.events.list({ calendarId: getCalendarId(), timeMin, timeMax, singleEvents: true, orderBy: 'startTime' });
    return res.data.items || [];
  } catch(e) { console.error('[Google Calendar] obtenerEventos:', e.message); return []; }
}

// ─── Contacts: crear o actualizar contacto en Google Contacts (OAuth) ───
async function crearOActualizarContactoGoogle({ nombre, apellido, telefono, correo, cedula, resourceName = null }) {
  if (!cargarTokensDrive()) return { ok: false, error: 'Google OAuth no conectado' };
  try {
    const people = google.people({ version: 'v1', auth: oauth2Client });
    
    // Normalizar datos
    const nom = (nombre || '').trim();
    const ape = (apellido || '').trim();
    const tel = (telefono || '').trim();
    const email = (correo || '').trim();
    const ci = (cedula || '').trim();

    const requestBody = {
      names: [{ givenName: nom || 'Paciente', familyName: ape || '' }],
      organizations: [{ name: 'Consultorio Dra. Ariagnes Corona', title: 'Paciente' }]
    };
    if (tel) {
      requestBody.phoneNumbers = [{ value: tel, type: 'mobile' }];
    }
    if (email && email.includes('@')) {
      requestBody.emailAddresses = [{ value: email, type: 'home' }];
    }
    if (ci) {
      requestBody.userDefined = [{ key: 'Cédula', value: ci }];
    }

    // 1. Si tenemos resourceName previo, intentar actualizar directamente
    if (resourceName) {
      try {
        const getRes = await people.people.get({ resourceName, personFields: 'names,metadata' });
        if (getRes.data && getRes.data.etag) {
          requestBody.etag = getRes.data.etag;
          const upd = await people.people.updateContact({
            resourceName,
            updatePersonFields: 'names,phoneNumbers,emailAddresses,organizations,userDefined',
            requestBody
          });
          console.log(`[Google Contacts] ✓ Contacto actualizado: ${nom} ${ape} (${resourceName})`);
          return { ok: true, resourceName, accion: 'actualizado', data: upd.data };
        }
      } catch(eGet) {
        console.warn(`[Google Contacts] No se pudo obtener contacto ${resourceName}, buscando/creando nuevo:`, eGet.message);
      }
    }

    // 2. Si no tenemos resourceName o falló, buscar si ya existe por teléfono en Google Contacts para no duplicar
    if (tel) {
      const telClean = tel.replace(/\D/g, '');
      const sub8 = telClean.slice(-8);
      if (sub8.length >= 7) {
        try {
          const listRes = await people.people.connections.list({
            resourceName: 'people/me',
            personFields: 'names,phoneNumbers,metadata',
            pageSize: 500
          });
          const match = (listRes.data.connections || []).find(c => {
            return (c.phoneNumbers || []).some(ph => (ph.value || '').replace(/\D/g, '').includes(sub8));
          });
          if (match && match.resourceName && match.etag) {
            requestBody.etag = match.etag;
            const upd = await people.people.updateContact({
              resourceName: match.resourceName,
              updatePersonFields: 'names,phoneNumbers,emailAddresses,organizations,userDefined',
              requestBody
            });
            console.log(`[Google Contacts] ✓ Contacto existente actualizado por coincidencia telefónica: ${nom} ${ape} (${match.resourceName})`);
            return { ok: true, resourceName: match.resourceName, accion: 'actualizado', data: upd.data };
          }
        } catch(eSearch) {}
      }
    }

    // 3. Si no existe, crear contacto nuevo
    const cre = await people.people.createContact({ requestBody });
    const nuevoResourceName = cre.data.resourceName;
    console.log(`[Google Contacts] ✓ Contacto creado exitosamente: ${nom} ${ape} (${nuevoResourceName})`);
    return { ok: true, resourceName: nuevoResourceName, accion: 'creado', data: cre.data };
  } catch(e) {
    console.error('[Google Contacts] Error en crearOActualizarContactoGoogle:', e.message);
    return { ok: false, error: e.message };
  }
}

// ─── Contacts: sincronizar todos los pacientes locales hacia Google Contacts ───
async function sincronizarPacientesHaciaGoogleContacts() {
  if (!cargarTokensDrive()) return { ok: false, error: 'Google OAuth no conectado' };
  try {
    const pacs = db.prepare(`SELECT id, nombre, apellido, telefono, correo, cedula, google_contact_id FROM pacientes`).all();
    let creados = 0, actualizados = 0, fallidos = 0;

    for (const p of pacs) {
      if (!p.telefono && !p.nombre) continue;
      const res = await crearOActualizarContactoGoogle({
        nombre: p.nombre,
        apellido: p.apellido,
        telefono: p.telefono,
        correo: p.correo,
        cedula: p.cedula,
        resourceName: p.google_contact_id
      });
      if (res.ok && res.resourceName) {
        if (res.accion === 'creado') creados++;
        if (res.accion === 'actualizado') actualizados++;
        if (p.google_contact_id !== res.resourceName) {
          db.prepare(`UPDATE pacientes SET google_contact_id = ? WHERE id = ?`).run(res.resourceName, p.id);
        }
      } else {
        fallidos++;
      }
    }

    console.log(`[Google Contacts] ✓ Sincronización pacientes → Google Contacts: ${creados} creados, ${actualizados} actualizados, ${fallidos} fallidos.`);
    return { ok: true, total: pacs.length, creados, actualizados, fallidos };
  } catch(e) {
    console.error('[Google Contacts] Error en sincronizarPacientesHaciaGoogleContacts:', e.message);
    return { ok: false, error: e.message };
  }
}

// ─── Drive: guardar constancia de cita en la carpeta del paciente ───
async function guardarConstanciaCitaDrive(paciente, cita, tratNombre, docNombre) {
  if (!cargarTokensDrive()) return null;
  try {
    let rootFolderId = paciente.drive_folder_id;
    if (!rootFolderId) {
      const folder = await crearCarpetaPaciente(paciente.cedula, (paciente.nombre + ' ' + (paciente.apellido || '')).trim());
      if (folder && folder.id) {
        rootFolderId = folder.id;
        if (paciente.id) {
          db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink || ('https://drive.google.com/drive/folders/' + folder.id), paciente.id);
          paciente.drive_folder_id = folder.id;
        }
      }
    }
    if (!rootFolderId) return null;

    const estructura = await asegurarEstructuraExpedienteDrive(rootFolderId);
    const targetFolderId = estructura?.Visitas?.id || rootFolderId;

    const fechaStr = cita.fecha || new Date().toISOString().slice(0, 10);
    const horaStr = (cita.hora || '00:00').replace(':', '');
    const doctorDisplay = docNombre || getDoctorNombre(cita.doc_id);
    const tratamientoDisplay = tratNombre || cita.tratamiento || cita.nota || 'Consulta y valoración';
    const clinicaNombre = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_nombre'`).get()?.valor || process.env.CLINIC_NAME || 'Consultorio Odontológico';
    const clinicaDir = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_direccion'`).get()?.valor || process.env.CLINIC_ADDRESS || '';
    const clinicaTel = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_telefono'`).get()?.valor || process.env.CLINIC_PHONE || '';

    const contenido = [
      `${clinicaNombre} — Constancia de Agendamiento de Cita`,
      `==============================================`,
      `Paciente : ${paciente.nombre} ${paciente.apellido || ''}`,
      `Cédula   : ${paciente.cedula || 'Sin CI'}`,
      `Teléfono : ${paciente.telefono || 'No especificado'}`,
      `Correo   : ${paciente.correo || 'No especificado'}`,
      ``,
      `DETALLES DE LA CITA:`,
      `Fecha    : ${cita.fecha}`,
      `Hora     : ${cita.hora} (Duración estimada: ${cita.duracion || 60} minutos)`,
      `Doctor   : ${doctorDisplay}`,
      `Tratamiento / Motivo : ${tratamientoDisplay}`,
      `Estado   : ${cita.estado || 'Pendiente'}`,
      ``,
      `Ubicación:`,
      `${clinicaNombre}`,
      `${clinicaDir || 'Consultorio Odontológico'}`,
      `Teléfono(s): ${clinicaTel || 'No especificado'}`,
      ``,
      `Constancia generada automáticamente — ${new Date().toLocaleString('es-VE', { timeZone: 'America/Caracas' })}`
    ].join('\n');

    const fileName = `Constancia_Cita_${fechaStr}_${horaStr}.txt`;
    const resArchivo = await subirArchivoDrive(targetFolderId, fileName, 'text/plain; charset=utf-8', contenido);
    console.log(`[Drive OAuth] ✓ Constancia de cita guardada en Drive: ${fileName}`);
    return resArchivo;
  } catch(e) {
    console.error('[Drive OAuth] Error en guardarConstanciaCitaDrive:', e.message);
    return null;
  }
}

// ─── Gmail: enviar correo de confirmación de cita ───
async function enviarCorreoConfirmacionCita(paciente, cita, tratNombre, docNombre) {
  if (!paciente?.correo || !paciente.correo.includes('@')) return false;
  try {
    const doctorDisplay = docNombre || getDoctorNombre(cita.doc_id || 'ac');
    const tratamientoDisplay = tratNombre || cita.tratamiento || cita.nota || 'Evaluación Psiquiátrica Inicial';
    const clinicaNombre = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_nombre'`).get()?.valor || process.env.CLINIC_NAME || 'Consultorio Psiquiátrico Dra. Ariagnes Corona';
    const clinicaDir = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_direccion'`).get()?.valor || process.env.CLINIC_ADDRESS || '';
    const clinicaTel = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_telefono'`).get()?.valor || process.env.CLINIC_PHONE || '';
    const asunto = `Confirmación de Cita Psiquiátrica — ${clinicaNombre} (${cita.fecha} ${cita.hora})`;
    
    const html = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"></head>
    <body style="font-family: Arial, sans-serif; background-color: #0d1b2a; color: #e0e6ed; margin: 0; padding: 24px;">
      <div style="max-width: 580px; margin: 0 auto; background-color: #112240; border-radius: 12px; border: 1px solid #1e3a5f; overflow: hidden; box-shadow: 0 8px 30px rgba(0,0,0,0.4);">
        <div style="background: linear-gradient(135deg, #0d9488 0%, #0f766e 100%); padding: 24px; text-align: center;">
          <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700;">🧠 ${clinicaNombre}</h1>
          <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 14px;">Gestión de Consultas Psiquiátricas · Atención Especializada</p>
        </div>
        <div style="padding: 28px;">
          <h2 style="color: #ffffff; font-size: 18px; margin-top: 0;">¡Hola, ${paciente.nombre}!</h2>
          <p style="color: #94a3b8; font-size: 15px; line-height: 1.5;">Tu cita de atención psiquiátrica ha sido agendada con éxito. A continuación encontrarás los detalles:</p>
          
          <div style="background-color: #0a192f; border-left: 4px solid #14b8a6; padding: 16px; border-radius: 6px; margin: 20px 0;">
            <p style="margin: 6px 0; color: #f8fafc;"><strong>📅 Fecha:</strong> ${cita.fecha}</p>
            <p style="margin: 6px 0; color: #f8fafc;"><strong>⏰ Hora:</strong> ${cita.hora} (Duración estimada: ${cita.duracion || 50} min)</p>
            <p style="margin: 6px 0; color: #f8fafc;"><strong>👩‍⚕️ Especialista:</strong> ${doctorDisplay}</p>
            <p style="margin: 6px 0; color: #f8fafc;"><strong>📋 Motivo / Servicio:</strong> ${tratamientoDisplay}</p>
          </div>

          <h3 style="color: #2dd4bf; font-size: 15px; margin-top: 24px;">Indicaciones importantes:</h3>
          <ul style="color: #cbd5e1; font-size: 14px; line-height: 1.6; padding-left: 20px;">
            <li>Te recomendamos llegar <strong>10 minutos antes</strong> (o conectarte puntualmente si es teleconsulta).</li>
            <li>Si tomas medicación actual o cuentas con informes previos, tenlos a mano para la consulta.</li>
            <li>Si requieres reprogramar o cancelar, por favor avísanos con anticipación a través de nuestro WhatsApp.</li>
          </ul>

          <div style="margin-top: 28px; padding-top: 20px; border-top: 1px solid #1e3a5f; text-align: center;">
            ${clinicaDir ? `<p style="color: #94a3b8; font-size: 13px; margin: 4px 0;"><strong>📍 Ubicación:</strong> ${clinicaDir}</p>` : ''}
            ${clinicaTel ? `<p style="color: #94a3b8; font-size: 13px; margin: 4px 0;"><strong>📞 WhatsApp:</strong> ${clinicaTel}</p>` : ''}
          </div>
        </div>
        <div style="background-color: #0a192f; padding: 14px; text-align: center; font-size: 12px; color: #64748b;">
          © ${new Date().getFullYear()} ${clinicaNombre} · Confidencialidad y cuidado integral
        </div>
      </div>
    </body>
    </html>
    `;

    await enviarCorreo(paciente.correo, asunto, html);
    console.log(`[Gmail] ✓ Correo de confirmación de cita enviado a ${paciente.correo}`);
    return true;
  } catch(e) {
    console.error('[Gmail] Error enviando correo confirmación cita:', e.message);
    return false;
  }
}

// ─── Gmail: enviar correo de bienvenida al paciente ───
async function enviarCorreoBienvenidaPaciente(paciente) {
  if (!paciente?.correo || !paciente.correo.includes('@')) return false;
  try {
    const clinicaNombre = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_nombre'`).get()?.valor || process.env.CLINIC_NAME || 'Consultorio Psiquiátrico Dra. Ariagnes Corona';
    const clinicaDir = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_direccion'`).get()?.valor || process.env.CLINIC_ADDRESS || '';
    const asunto = `¡Bienvenido(a) a ${clinicaNombre}! — Tu Salud Mental en las Mejores Manos`;
    const html = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"></head>
    <body style="font-family: Arial, sans-serif; background-color: #0d1b2a; color: #e0e6ed; margin: 0; padding: 24px;">
      <div style="max-width: 580px; margin: 0 auto; background-color: #112240; border-radius: 12px; border: 1px solid #1e3a5f; overflow: hidden; box-shadow: 0 8px 30px rgba(0,0,0,0.4);">
        <div style="background: linear-gradient(135deg, #0d9488 0%, #0f766e 100%); padding: 24px; text-align: center;">
          <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700;">🧠 ${clinicaNombre}</h1>
          <p style="color: #ccfbf1; margin: 6px 0 0 0; font-size: 14px;">Gestión de Consultas Psiquiátricas</p>
        </div>
        <div style="padding: 28px;">
          <h2 style="color: #ffffff; font-size: 18px; margin-top: 0;">¡Bienvenido(a), ${paciente.nombre}!</h2>
          <p style="color: #94a3b8; font-size: 15px; line-height: 1.5;">Tu expediente clínico confidencial ha sido creado exitosamente en el consultorio de la <strong>Dra. Ariagnes Corona</strong>.</p>
          
          <div style="background-color: #0a192f; border-left: 4px solid #14b8a6; padding: 16px; border-radius: 6px; margin: 20px 0;">
            <p style="margin: 4px 0; color: #f8fafc;"><strong>👤 Paciente:</strong> ${paciente.nombre} ${paciente.apellido || ''}</p>
            <p style="margin: 4px 0; color: #f8fafc;"><strong>🪪 Cédula:</strong> ${paciente.cedula || 'Pendiente'}</p>
            <p style="margin: 4px 0; color: #f8fafc;"><strong>📱 Teléfono:</strong> ${paciente.telefono || 'No registrado'}</p>
          </div>

          <h3 style="color: #2dd4bf; font-size: 15px; margin-top: 24px;">Especialista Tratante:</h3>
          <p style="color: #cbd5e1; font-size: 14px; margin: 4px 0;">• <strong>Dra. Ariagnes Corona</strong> — Médico Psiquiatra · Evaluación, Psicoterapia y Psicofarmacología</p>

          <div style="margin-top: 28px; padding-top: 20px; border-top: 1px solid #1e3a5f; text-align: center;">
            ${clinicaDir ? `<p style="color: #94a3b8; font-size: 13px; margin: 4px 0;"><strong>📍 Ubicación:</strong> ${clinicaDir}</p>` : ''}
            <p style="color: #94a3b8; font-size: 13px; margin: 4px 0;"><strong>💬 WhatsApp:</strong> Atención automatizada para citas e información 24/7</p>
          </div>
        </div>
        <div style="background-color: #0a192f; padding: 14px; text-align: center; font-size: 12px; color: #64748b;">
          © ${new Date().getFullYear()} ${clinicaNombre} · Confidencialidad y cuidado integral
        </div>
      </div>
    </body>
    </html>
    `;

    await enviarCorreo(paciente.correo, asunto, html);
    console.log(`[Gmail] ✓ Correo de bienvenida enviado a ${paciente.correo}`);
    return true;
  } catch(e) {
    console.error('[Gmail] Error enviando correo bienvenida:', e.message);
    return false;
  }
}

// ══════════════════════════════════════════════════════════════
//  RUTAS HTTP
// ══════════════════════════════════════════════════════════════

// GET /api/google/status
router.get('/api/google/status', (req, res) => {
  let lastOk = null, minsSinceOk = null, invalido = false;
  try {
    const lok = db.prepare(`SELECT valor FROM configuracion WHERE clave='google_last_ok'`).get();
    lastOk = lok ? lok.valor : null;
    minsSinceOk = lastOk ? Math.floor((Date.now() - new Date(lastOk).getTime()) / 60000) : null;
    const inv = db.prepare(`SELECT valor FROM configuracion WHERE clave='google_token_invalido'`).get();
    invalido = !!(inv && inv.valor === 'true');
  } catch(e) {}

  const driveTokens = cargarTokensDrive();
  res.json({
    conectado: _calendarOk || _driveOk,
    tokenOk: _driveOk,
    calendarOk: _calendarOk,
    driveOk: _driveOk,
    invalido,
    lastOk, minsSinceOk,
    tipo: 'hibrido',
    razon: invalido ? 'Token Drive revocado — reconectar en Configuración'
         : (_calendarOk && _driveOk) ? 'Calendar (SA) + Drive (OAuth) OK ✓'
         : _calendarOk ? 'Calendar OK (Drive pendiente de autorización)'
         : 'Verificando...'
  });
});

// GET /api/google/test
router.get('/api/google/test', async (req, res) => {
  const out = { tipo: 'oauth2_y_sa', calendar: null, drive: null };
  try {
    const calAuth = getCalendarAuth();
    if (!calAuth) throw new Error('Google Calendar no configurado');
    const cal = google.calendar({ version: 'v3', auth: calAuth.auth });
    const r = await cal.events.list({ calendarId: getCalendarId(), maxResults: 1, timeMin: new Date().toISOString() });
    out.calendar = { ok: true, via: calAuth.via, calendarId: getCalendarId(), eventos: r.data.items?.length || 0 };
  } catch(e) { out.calendar = { ok: false, error: e.message }; }
  try {
    if (!cargarTokensDrive()) throw new Error('Sin tokens OAuth');
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    const r = await drive.about.get({ fields: 'user' });
    out.drive = { ok: true, via: 'oauth2_desktop', email: r.data.user?.emailAddress };
  } catch(e) { out.drive = { ok: false, error: e.message }; }
  res.json(out);
});

// POST /api/google/calendar-id
router.post('/api/google/calendar-id', (req, res) => {
  const { calendarId } = req.body;
  if (!calendarId) return res.status(400).json({ ok: false, error: 'Falta calendarId' });
  try {
    db.prepare(`INSERT OR REPLACE INTO configuracion (clave,valor) VALUES ('google_calendar_id',?)`).run(calendarId);
    res.json({ ok: true, calendarId });
  } catch(e) { res.status(500).json({ ok: false, error: e.message }); }
});

// GET /api/google/eventos
router.get('/api/google/eventos', async (req, res) => {
  try {
    const calAuth = getCalendarAuth();
    if (!calAuth) return res.json({ ok: false, error: 'Google Calendar no conectado' });
    const cal = google.calendar({ version: 'v3', auth: calAuth.auth });
    const desde = req.query.desde, hasta = req.query.hasta;
    const timeMin = desde ? new Date(desde + 'T00:00:00') : new Date();
    const timeMax = hasta ? new Date(hasta + 'T23:59:59') : new Date(Date.now() + 30 * 864e5);
    const r = await cal.events.list({ calendarId: getCalendarId(), timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 250 });
    res.json({ ok: true, eventos: (r.data.items || []).map(e => ({
      id: e.id, titulo: e.summary || '(sin titulo)',
      fecha: String((e.start && (e.start.dateTime || e.start.date)) || '').slice(0, 10),
      hora: e.start?.dateTime ? e.start.dateTime.slice(11, 16) : '',
      fin: e.end?.dateTime ? e.end.dateTime.slice(11, 16) : '',
      descripcion: e.description || '', link: e.htmlLink || ''
    })) });
  } catch(e) { res.json({ ok: false, error: e.message }); }
});

// ─── Auth OAuth para Drive, Calendar, Gmail y Contacts ───
router.get('/auth/google', (req, res) => {
  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline', prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/calendar',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/contacts'
    ]
  });
  if (req.headers.accept?.includes('application/json')) return res.json({ ok: true, url });
  res.redirect(url);
});

router.post('/auth/google/code', async (req, res) => {
  const { code } = req.body;
  if (!code) return res.status(400).json({ ok: false, error: 'Falta el código' });
  try {
    const { tokens } = await oauth2Client.getToken(code.trim());
    oauth2Client.setCredentials(tokens);
    db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('google_tokens', ?)`).run(JSON.stringify(tokens));
    db.prepare(`DELETE FROM configuracion WHERE clave='google_token_invalido'`).run();
    db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('google_last_ok', ?)`).run(new Date().toISOString());
    _driveOk = true;
    console.log('[Google OAuth] ✅ Drive reconectado con Desktop App OAuth');
    res.json({ ok: true, mensaje: 'Google Drive conectado correctamente.' });
  } catch(e) {
    res.status(500).json({ ok: false, error: 'Código inválido: ' + e.message });
  }
});

router.get('/auth/google/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error) return res.send(`<h2>❌ ${error}</h2>`);
  if (code) {
    try {
      const { tokens } = await oauth2Client.getToken(code);
      oauth2Client.setCredentials(tokens);
      db.prepare(`INSERT OR REPLACE INTO configuracion (clave, valor) VALUES ('google_tokens', ?)`).run(JSON.stringify(tokens));
      db.prepare(`DELETE FROM configuracion WHERE clave='google_token_invalido'`).run();
      _driveOk = true;
      return res.send('<h1>✅ Google Drive conectado</h1><script>setTimeout(()=>window.close(),2000)</script>');
    } catch(e) { return res.send(`<h2>Error: ${e.message}</h2>`); }
  }
  res.send('<h2>Sin código.</h2>');
});

// POST /api/google/contacts/sync — Sincronizar Google Contacts manualmente
router.post('/api/google/contacts/sync', async (req, res) => {
  try {
    const r = await sincronizarGoogleContacts();
    res.json(r);
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/google/contacts/sync-pacientes — Sincronizar pacientes hacia Google Contacts
router.post('/api/google/contacts/sync-pacientes', async (req, res) => {
  try {
    const r = await sincronizarPacientesHaciaGoogleContacts();
    res.json(r);
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = {
  router,
  crearEventoCalendario, modificarEventoCalendario, eliminarEventoCalendario,
  enviarCorreo, enviarCorreoConfirmacionCita, enviarCorreoBienvenidaPaciente,
  crearCarpetaPaciente, subirResumenVisita, guardarConstanciaCitaDrive,
  asegurarSubcarpeta, subirArchivoDrive, obtenerEventosGoogle,
  asegurarEstructuraExpedienteDrive, sincronizarExpedientePacienteDrive,
  subirRecipeDrive, subirInformeDrive, sincronizarGoogleContacts,
  crearOActualizarContactoGoogle, sincronizarPacientesHaciaGoogleContacts,
  getSAAuth, getCalendarAuth, getCalendarId, cargarTokensDrive, obtenerOCrearCarpetaRaiz
};
