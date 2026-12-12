'use strict';
const router = require('express').Router();
const db     = require('../db');
const {
  sincronizarGoogleContacts,
  sincronizarPacientesHaciaGoogleContacts,
  crearEventoCalendario,
  obtenerOCrearCarpetaRaiz,
  crearCarpetaPaciente,
  getSAAuth,
  getCalendarId,
  cargarTokensDrive
} = require('./google');
const { google } = require('googleapis');
const { sincronizarContactosEvolution } = require('./whatsapp');
const { BASE, KEY, INST, fetchConTimeout, persistirMensaje } = require('../services/whatsappService');

// ══════════════════════════════════════════════════════════════════════════
// 1. Sincronización Bidireccional Google Calendar ↔ Base de Datos Local
// ══════════════════════════════════════════════════════════════════════════
async function sincronizarGoogleCalendarConBD() {
  const auth = getSAAuth();
  if (!auth) return { ok: false, error: 'Google Calendar SA no configurado' };

  try {
    const calendar = google.calendar({ version: 'v3', auth });
    const calId = getCalendarId();

    const timeMin = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const timeMax = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();

    const gRes = await calendar.events.list({
      calendarId: calId,
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 250
    });

    const gEvents = gRes.data.items || [];
    const gEventMap = new Map();
    for (const ev of gEvents) {
      gEventMap.set(ev.id, ev);
    }

    const fechaMin = timeMin.split('T')[0];
    const fechaMax = timeMax.split('T')[0];
    const localCitas = db.prepare(`
      SELECT c.*, p.nombre as pac_nombre, p.apellido as pac_apellido, p.cedula as pac_ci, p.telefono as pac_tel
      FROM citas c
      LEFT JOIN pacientes p ON p.id = c.paciente_id
      WHERE c.fecha >= ? AND c.fecha <= ? AND c.estado NOT IN ('cancelada')
    `).all(fechaMin, fechaMax);

    let creadosEnGoogle = 0, actualizadosLocal = 0;

    for (const c of localCitas) {
      if (c.google_event_id && gEventMap.has(c.google_event_id)) {
        const ev = gEventMap.get(c.google_event_id);
        const evStart = ev.start?.dateTime || ev.start?.date || '';
        if (evStart) {
          const [evFecha, evHoraRest] = evStart.split('T');
          const evHora = evHoraRest ? evHoraRest.slice(0, 5) : '';
          if (evFecha && evHora && (evFecha !== c.fecha || evHora !== c.hora)) {
            db.prepare(`UPDATE citas SET fecha = ?, hora = ? WHERE id = ?`).run(evFecha, evHora, c.id);
            actualizadosLocal++;
          }
        }
      } else if (!c.google_event_id && c.paciente_id) {
        try {
          const pacienteObj = {
            id: c.paciente_id,
            nombre: c.pac_nombre || 'Paciente',
            apellido: c.pac_apellido || '',
            cedula: c.pac_ci || '',
            telefono: c.pac_tel || ''
          };
          const nuevoEv = await crearEventoCalendario(c, pacienteObj);
          if (nuevoEv && nuevoEv.id) {
            db.prepare(`UPDATE citas SET google_event_id = ? WHERE id = ?`).run(nuevoEv.id, c.id);
            creadosEnGoogle++;
          }
        } catch(errEv) {
          console.warn('[Sync Calendar] Error creando evento faltante:', errEv.message);
        }
      }
    }

    return {
      ok: true,
      eventosGoogle: gEvents.length,
      citasLocales: localCitas.length,
      creadosEnGoogle,
      actualizadosLocal
    };
  } catch(e) {
    console.error('[Sync Calendar] Error:', e.message);
    return { ok: false, error: e.message };
  }
}

// ══════════════════════════════════════════════════════════════════════════
// 2. Verificación de Integridad de Google Drive (Estructura y Carpetas)
// ══════════════════════════════════════════════════════════════════════════
async function verificarIntegridadGoogleDrive() {
  if (!cargarTokensDrive()) return { ok: false, conectado: false, razon: 'OAuth no configurado' };

  try {
    const raizId = await obtenerOCrearCarpetaRaiz();
    const pacientes = db.prepare(`SELECT id, cedula, nombre, apellido, drive_folder_id FROM pacientes`).all();
    let carpetasVerificadas = 0, carpetasCreadas = 0;

    for (const pac of pacientes) {
      if (!pac.drive_folder_id) {
        try {
          const folder = await crearCarpetaPaciente(pac.cedula || ('ID_' + pac.id), `${pac.nombre} ${pac.apellido || ''}`.trim());
          if (folder && folder.id) {
            db.prepare('UPDATE pacientes SET drive_folder_id = ?, drive_url = ? WHERE id = ?')
              .run(folder.id, folder.webViewLink || ('https://drive.google.com/drive/folders/' + folder.id), pac.id);
            carpetasCreadas++;
          }
        } catch(eFold) {}
      } else {
        carpetasVerificadas++;
      }
    }

    return {
      ok: true,
      conectado: true,
      raizId,
      totalPacientes: pacientes.length,
      carpetasVerificadas,
      carpetasCreadas
    };
  } catch(e) {
    return { ok: false, error: e.message };
  }
}

// ══════════════════════════════════════════════════════════════════════════
// 3. Sincronización en Vivo de WhatsApp (Conversaciones + Mensajes Recientes)
// ══════════════════════════════════════════════════════════════════════════
async function sincronizarWhatsAppEnVivo() {
  try {
    const waRoutes = require('./whatsapp');
    if (typeof waRoutes.sincronizarBidireccionalWhatsApp === 'function') {
      return await waRoutes.sincronizarBidireccionalWhatsApp();
    }
    return { ok: false, error: 'sincronizarBidireccionalWhatsApp no disponible' };
  } catch(e) {
    return { ok: false, error: e.message };
  }
}

// ══════════════════════════════════════════════════════════════════════════
// 4. Sincronización Master Global (Comprobación en Tiempo Real al Iniciar)
// ══════════════════════════════════════════════════════════════════════════
async function sincronizarTodoElSistema() {
  console.log('[Sync Global] 🔄 Comprobando y sincronizando Google Calendar, Drive, Contactos y WhatsApp...');
  const inicio = Date.now();

  const [resContactosGg, resPacientesGg, resContactosWa, resCalendar, resDrive, resWaLive] = await Promise.allSettled([
    sincronizarGoogleContacts(),
    sincronizarPacientesHaciaGoogleContacts(),
    sincronizarContactosEvolution(),
    sincronizarGoogleCalendarConBD(),
    verificarIntegridadGoogleDrive(),
    sincronizarWhatsAppEnVivo()
  ]);

  const contactosGg = resContactosGg.status === 'fulfilled' ? resContactosGg.value : { ok: false, error: resContactosGg.reason?.message };
  const pacientesGg = resPacientesGg.status === 'fulfilled' ? resPacientesGg.value : { ok: false, error: resPacientesGg.reason?.message };
  const contactosWa = resContactosWa.status === 'fulfilled' ? resContactosWa.value : { ok: false, error: resContactosWa.reason?.message };
  const calendar    = resCalendar.status === 'fulfilled' ? resCalendar.value : { ok: false, error: resCalendar.reason?.message };
  const drive       = resDrive.status === 'fulfilled' ? resDrive.value : { ok: false, error: resDrive.reason?.message };
  const waLive      = resWaLive.status === 'fulfilled' ? resWaLive.value : { ok: false, error: resWaLive.reason?.message };

  const duracionMs = Date.now() - inicio;
  console.log(`[Sync Global] ✓ Sincronización completa en ${duracionMs}ms.`);

  return {
    ok: true,
    duracionMs,
    ts: new Date().toISOString(),
    servicios: {
      google_calendar: calendar,
      google_drive: drive,
      google_contactos_in: contactosGg,
      google_contactos_out: pacientesGg,
      whatsapp_contactos: contactosWa,
      whatsapp_conversaciones: waLive
    }
  };
}

// ══════════════════════════════════════════════════════════════════════════
// Rutas de API
// ══════════════════════════════════════════════════════════════════════════
router.post('/sincronizar-todo', async (req, res) => {
  try {
    const resultado = await sincronizarTodoElSistema();
    res.json(resultado);
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.get('/estado-global', async (req, res) => {
  try {
    const totalPacientes = db.prepare(`SELECT COUNT(*) as c FROM pacientes`).get()?.c || 0;
    const totalAgenda    = db.prepare(`SELECT COUNT(*) as c FROM agenda_contactos`).get()?.c || 0;
    const totalContactosWA = db.prepare(`SELECT COUNT(*) as c FROM contactos_wa`).get()?.c || 0;
    const totalCitas     = db.prepare(`SELECT COUNT(*) as c FROM citas WHERE fecha >= date('now') AND estado NOT IN ('cancelada')`).get()?.c || 0;

    res.json({
      ok: true,
      metricas: {
        pacientes: totalPacientes,
        agenda: totalAgenda,
        contactosWA: totalContactosWA,
        citasProximas: totalCitas
      }
    });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

module.exports = {
  router,
  sincronizarTodoElSistema,
  sincronizarGoogleCalendarConBD,
  verificarIntegridadGoogleDrive,
  sincronizarWhatsAppEnVivo
};
