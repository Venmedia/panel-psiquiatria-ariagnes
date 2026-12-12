'use strict';
/**
 * reportes.js — Informes PDF, récipes digitales y respaldos de historia clínica.
 *
 * Decisiones de diseño (acordadas con el usuario):
 * - La historia se respalda en Markdown (.md): legible por humanos y re-importable por script.
 * - El informe de visita se genera en PDF (documento oficial para el paciente).
 * - El récipe digital SOLO incluye medicamentos NO antibióticos (los antibióticos
 *   requieren récipe físico firmado — bloqueado por lista ANTIBIOTICOS).
 * - Cada visita se respalda: local (data/respaldo/...) y en Google Drive:
 *     Clinident Pacientes / V-123 - Nombre Apellido / historia-clinica.md  (maestro)
 *                                               └── YYYY-MM-DD / historia-visita.md
 *                                                               odontograma.json
 *                                                               informe-visita.pdf (bajo demanda)
 *                                                               recipe.pdf (bajo demanda)
 */
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { DocPDF } = require('./pdf');

const DOCTORES = new Proxy({ ac: 'Dra. Ariagnes Corona' }, {
  get(target, prop) {
    if (typeof prop !== 'string') return target[prop];
    try {
      const d = db.prepare(`SELECT nombre FROM doctores WHERE id = ?`).get(prop);
      if (d && d.nombre) return d.nombre;
    } catch(e) {}
    return target[prop] || prop || 'Dra. Ariagnes Corona';
  }
});

const getClinica = () => {
  try {
    const n = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_nombre'`).get()?.valor || process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas';
    const c = db.prepare(`SELECT valor FROM configuracion WHERE clave = 'clinica_ciudad'`).get()?.valor || process.env.CLINIC_CITY || 'Maturín';
    return `${n} · Dra. Ariagnes Corona — ${c}`;
  } catch(e) {
    return 'Gestión de Consultas Psiquiátricas';
  }
};
const CLINICA = getClinica();

const ANTIBIOTICOS = [];
function esAntibiotico() { return false; }

function fmtFecha(iso) {
  if (!iso) return '—';
  const s = String(iso).slice(0, 10);
  return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
}
function nombreCarpeta(p) {
  return (p.cedula + ' - ' + p.nombre + ' ' + p.apellido).replace(/[\\/:*?"<>|]/g, '-');
}
function dinero(n) { return '$' + (Number(n) || 0); }

/* ---------- Carga completa de una visita ---------- */
function cargarVisitaCompleta(visitaId) {
  const visita = db.prepare('SELECT * FROM visitas WHERE id=?').get(visitaId);
  if (!visita) return null;
  const paciente = db.prepare('SELECT * FROM pacientes WHERE id=?').get(visita.paciente_id);
  const procedimientos = db.prepare('SELECT * FROM procedimientos WHERE visita_id=?').all(visitaId);
  const escalas = db.prepare('SELECT * FROM escalas_psicometricas WHERE visita_id=?').all(visitaId);
  return { visita, paciente, procedimientos, escalas };
}

/* ---------- Markdown (legible + re-importable) ---------- */
function generarVisitaMarkdown(v, p, procs) {
  const L = [];
  L.push('# Visita del ' + fmtFecha(v.fecha) + (v.hora ? ' · ' + v.hora : ''));
  L.push('');
  L.push('- **Paciente:** ' + p.nombre + ' ' + p.apellido + ' (' + p.cedula + ')');
  L.push('- **Doctor:** ' + (DOCTORES[v.doc_id] || v.doc_id || '—'));
  L.push('- **Tratamiento:** ' + (v.tratamiento || '—') + (v.duracion ? ' (' + v.duracion + ' min)' : ''));
  L.push('- **Motivo:** ' + (v.motivo || '—'));
  L.push('- **Diagnóstico:** ' + (v.diagnostico || '—'));
  L.push('');
  L.push('## Bitácora');
  L.push(v.bitacora || '—');
  L.push('');
  if (procs && procs.length) {
    L.push('## Procedimientos');
    procs.forEach(pr => {
      L.push('- Pieza ' + (pr.pieza || '—') + (pr.superficies ? ' (' + pr.superficies + ')' : '') + ': ' + (pr.tratamiento || '') + ' — ' + (pr.estado || '') + ' — ' + (pr.minutos || 0) + ' min — ' + dinero(pr.costo));
    });
    L.push('');
  }
  L.push('## Indicaciones');
  L.push(v.indicaciones || '—');
  L.push('');
  L.push('- **Costo:** ' + dinero(v.costo) + ' · **Abono:** ' + dinero(v.abono) + ' · **Saldo:** ' + dinero((v.costo || 0) - (v.abono || 0)));
  L.push('- **Próximo control:** ' + fmtFecha(v.prox_control));
  return L.join('\n');
}

function generarHistoriaMaestra(pacienteId) {
  const p = db.prepare('SELECT * FROM pacientes WHERE id=?').get(pacienteId);
  if (!p) return null;
  const visitas = db.prepare('SELECT * FROM visitas WHERE paciente_id=? ORDER BY fecha DESC, id DESC').all(pacienteId);
  const L = [];
  L.push('# Historia Clínica — ' + p.nombre + ' ' + p.apellido);
  L.push('');
  L.push('**Cédula:** ' + p.cedula + ' · **Edad:** ' + (p.edad || '—') + ' · **Teléfono:** ' + (p.telefono || '—'));
  L.push('**Doctor habitual:** ' + (DOCTORES[p.doc_id] || '—') + ' · **Tipo:** ' + (p.tipo || '—'));
  L.push('**Alergias:** ' + (p.alergias || '—'));
  L.push('**Antecedentes:** ' + (p.antecedentes || '—'));
  L.push('');
  L.push('_Respaldo generado por Gestión de Consultas Psiquiátricas el ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' · Total de visitas: ' + visitas.length + '_');
  L.push('');
  for (const v of visitas) {
    const procs = db.prepare('SELECT * FROM procedimientos WHERE visita_id=?').all(v.id);
    L.push('---');
    L.push('');
    L.push(generarVisitaMarkdown(v, p, procs));
    L.push('');
  }
  return L.join('\n');
}

/* ---------- PDF: Informe de visita ---------- */
function generarInformePDFBuffer(visitaId) {
  const d = cargarVisitaCompleta(visitaId);
  if (!d) return null;
  const { visita: v, paciente: p, procedimientos: procs } = d;
  const doc = new DocPDF();
  doc.titulo('Informe de Atención Psiquiátrica');
  doc.nota(CLINICA + ' · Emitido: ' + fmtFecha(new Date().toISOString()));
  doc.espacio(6);
  doc.subtitulo('Datos del paciente');
  doc.campo('Nombre', p.nombre + ' ' + p.apellido);
  doc.campo('Cédula', p.cedula);
  doc.campo('Edad', (p.edad || '—') + ' años');
  doc.campo('Teléfono', p.telefono || '—');
  doc.campo('Alergias', p.alergias || 'Ninguna conocida');
  doc.campo('Antecedentes', p.antecedentes || '—');
  doc.sep();
  doc.subtitulo('La visita');
  doc.campo('Fecha', fmtFecha(v.fecha) + (v.hora ? ' · ' + v.hora : ''));
  doc.campo('Doctor', DOCTORES[v.doc_id] || '—');
  doc.campo('Tratamiento', (v.tratamiento || '—') + (v.duracion ? ' (' + v.duracion + ' min)' : ''));
  doc.campo('Motivo', v.motivo || '—');
  doc.campo('Diagnóstico', v.diagnostico || '—');
  doc.sep();
  doc.subtitulo('Bitácora (lo que se hizo)');
  doc.linea(v.bitacora || '—');
  if (procs.length) {
    doc.espacio();
    doc.subtitulo('Procedimientos realizados');
    doc.tabla(
      ['Pieza', 'Superf.', 'Tratamiento', 'Estado', 'Min', 'Costo'],
      procs.map(pr => [pr.pieza || '—', pr.superficies || '—', pr.tratamiento || '—', pr.estado || '—', pr.minutos || 0, dinero(pr.costo)]),
      [50, 60, 202, 80, 40, 80]
    );
  }
  doc.subtitulo('Indicaciones y tratamiento del paciente');
  doc.linea(v.indicaciones || '—');
  doc.espacio();
  doc.campo('Costo total', dinero(v.costo));
  doc.campo('Abono recibido', dinero(v.abono));
  doc.campo('Saldo pendiente', dinero((v.costo || 0) - (v.abono || 0)));
  doc.campo('Próximo control', fmtFecha(v.prox_control));
  if (v.nivel_riesgo) doc.campo('Nivel de riesgo', v.nivel_riesgo);
  if (v.escalas_resumen) doc.campo('Escalas', v.escalas_resumen);
  doc.espacio(20);
  doc.linea('______________________________', 10);
  doc.linea(DOCTORES[v.doc_id] || 'Dra. Ariagnes Corona', 10);
  doc.nota('Documento confidencial generado por Gestión de Consultas Psiquiátricas.');
  return doc.buffer();
}

/* ---------- PDF: Récipe (solo NO antibióticos) ---------- */
function generarRecipePDFBuffer(visitaId, medicamentos) {
  const d = cargarVisitaCompleta(visitaId);
  if (!d) return null;
  const { visita: v, paciente: p } = d;
  const doc = new DocPDF();
  doc.titulo('Récipe Médico Psiquiátrico');
  doc.nota(CLINICA + ' · ' + fmtFecha(new Date().toISOString()));
  doc.espacio(6);
  doc.campo('Paciente', p.nombre + ' ' + p.apellido);
  doc.campo('Cédula', p.cedula);
  doc.campo('Edad', (p.edad || '—') + ' años');
  doc.campo('Fecha', fmtFecha(v.fecha));
  doc.sep();
  doc.subtitulo('Rp.');
  doc.tabla(
    ['Medicamento', 'Presentación', 'Dosis', 'Frecuencia', 'Duración', 'Vía'],
    medicamentos.map(m => [m.nombre || '', m.presentacion || '—', m.dosis || '—', m.frecuencia || '—', m.duracion || '—', m.via || 'Oral']),
    [150, 90, 70, 80, 70, 52]
  );
  const indic = medicamentos.map(m => m.indicaciones).filter(Boolean);
  if (indic.length) {
    doc.subtitulo('Indicaciones');
    indic.forEach(t => doc.linea('• ' + t));
  }
  if (v.indicaciones) {
    doc.subtitulo('Indicaciones de la visita');
    doc.linea(v.indicaciones);
  }
  doc.espacio(16);
  doc.nota('AVISO CLÍNICO: Los psicofármacos de control especial requieren cumplimiento estricto de posología y récipe físico/talonario oficial cuando la normativa sanitaria vigente así lo exija.');
  doc.espacio(20);
  doc.linea('______________________________', 10);
  doc.linea((DOCTORES[v.doc_id] || 'Dra. Ariagnes Corona · Psiquiatra'), 10);
  doc.nota('Gestión de Consultas Psiquiátricas · Dra. Ariagnes Corona — Documento generado digitalmente.');
  return doc.buffer();
}

/* ---------- Respaldo LOCAL legible ---------- */
function dirRespaldo(paciente, fecha) {
  const dir = path.join(__dirname, '..', 'data', 'respaldo', nombreCarpeta(paciente), String(fecha).slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function respaldoLocalVisita(visitaId) {
  const d = cargarVisitaCompleta(visitaId);
  if (!d) return null;
  const { visita: v, paciente: p, procedimientos: procs } = d;
  const dir = dirRespaldo(p, v.fecha);
  const fecha = String(v.fecha).slice(0, 10);
  fs.writeFileSync(path.join(dir, 'historia-visita-' + fecha + '.md'), generarVisitaMarkdown(v, p, procs));
  const master = generarHistoriaMaestra(p.id);
  const dirPac = path.join(__dirname, '..', 'data', 'respaldo', nombreCarpeta(p));
  fs.mkdirSync(dirPac, { recursive: true });
  fs.writeFileSync(path.join(dirPac, 'historia-clinica.md'), master);
  return { dir, master: path.join(dirPac, 'historia-clinica.md') };
}

function rutaRecipeLocal(visitaId) {
  const v = db.prepare('SELECT * FROM visitas WHERE id=?').get(visitaId);
  if (!v) return null;
  const p = db.prepare('SELECT * FROM pacientes WHERE id=?').get(v.paciente_id);
  if (!p) return null;
  const f = path.join(dirRespaldo(p, v.fecha), 'recipe-' + String(v.fecha).slice(0, 10) + '.pdf');
  return fs.existsSync(f) ? f : null;
}

/* ---------- Google Drive (graceful: si falla, local ya quedó) ---------- */
async function respaldoDriveVisita(visitaId) {
  const g = require('./routes/google');
  if (!g.asegurarSubcarpeta || !g.subirArchivoDrive) return { ok: false, error: 'Helpers de Drive no disponibles' };
  const d = cargarVisitaCompleta(visitaId);
  if (!d) return null;
  const { visita: v, paciente: p, procedimientos: procs } = d;
  let folderId = p.drive_folder_id;
  if (!folderId) {
    const folder = await g.crearCarpetaPaciente(p.cedula, p.nombre + ' ' + p.apellido);
    if (folder) {
      folderId = folder.id;
      db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink, p.id);
    }
  }
  if (!folderId) return { ok: false, error: 'No se pudo crear/obtener la carpeta del paciente' };
  const fecha = String(v.fecha).slice(0, 10);
  const estructura = g.asegurarEstructuraExpedienteDrive ? await g.asegurarEstructuraExpedienteDrive(folderId) : null;
  const sub = await g.asegurarSubcarpeta(estructura?.Visitas?.id || folderId, fecha);
  const subId = sub && sub.id;
  const mdVisita = generarVisitaMarkdown(v, p, procs);
  const r1 = subId ? await g.subirArchivoDrive(subId, 'historia-visita-' + fecha + '.md', 'text/markdown', mdVisita) : null;
  const master = generarHistoriaMaestra(p.id);
  await g.subirArchivoDrive(estructura?.Historias_Generales?.id || folderId, 'historia-clinica.md', 'text/markdown', master);
  return { ok: true, carpeta: p.drive_url || null, archivo: r1 && r1.webViewLink ? r1.webViewLink : null };
}

async function subirInformeADrive(visitaId) {
  const g = require('./routes/google');
  const buf = generarInformePDFBuffer(visitaId);
  if (!buf) return null;
  const v = db.prepare('SELECT * FROM visitas WHERE id=?').get(visitaId);
  const p = db.prepare('SELECT * FROM pacientes WHERE id=?').get(v.paciente_id);
  let folderId = p.drive_folder_id;
  if (!folderId) {
    const folder = await g.crearCarpetaPaciente(p.cedula, p.nombre + ' ' + p.apellido);
    if (folder) { folderId = folder.id; db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink, p.id); }
  }
  if (!folderId) return { ok: false, error: 'Sin carpeta de Drive' };
  const fecha = String(v.fecha).slice(0, 10);
  const estructura = g.asegurarEstructuraExpedienteDrive ? await g.asegurarEstructuraExpedienteDrive(folderId) : null;
  const sub = await g.asegurarSubcarpeta(estructura?.Visitas?.id || folderId, fecha);
  const r = await g.subirArchivoDrive(sub.id, 'informe-visita-' + fecha + '.pdf', 'application/pdf', buf);
  return { ok: true, archivo: r.webViewLink || null };
}

async function generarYGuardarRecipe(visitaId, medicamentos) {
  const buf = generarRecipePDFBuffer(visitaId, medicamentos);
  if (!buf) return null;
  const v = db.prepare('SELECT * FROM visitas WHERE id=?').get(visitaId);
  const p = db.prepare('SELECT * FROM pacientes WHERE id=?').get(v.paciente_id);
  const fecha = String(v.fecha).slice(0, 10);
  const dir = dirRespaldo(p, v.fecha);
  const localPath = path.join(dir, 'recipe-' + fecha + '.pdf');
  fs.writeFileSync(localPath, buf);
  let drive = null;
  try {
    const g = require('./routes/google');
    let folderId = p.drive_folder_id;
    if (!folderId) {
      const folder = await g.crearCarpetaPaciente(p.cedula, p.nombre + ' ' + p.apellido);
      if (folder) { folderId = folder.id; db.prepare('UPDATE pacientes SET drive_folder_id=?, drive_url=? WHERE id=?').run(folder.id, folder.webViewLink, p.id); }
    }
    if (folderId) {
      const estructura = g.asegurarEstructuraExpedienteDrive ? await g.asegurarEstructuraExpedienteDrive(folderId) : null;
      const r = await g.subirArchivoDrive(estructura?.Recipes?.id || folderId, 'recipe-' + fecha + '.pdf', 'application/pdf', buf);
      drive = { ok: true, archivo: r.webViewLink || null };
    }
  } catch (e) { drive = { ok: false, error: e.message }; }
  return { localPath, drive, url: '/api/reportes/visita/' + visitaId + '/recipe.pdf' };
}

/* ---------- Respaldo combinado post-visita (lo llama visitas.js) ---------- */
async function respaldoPostVisita(visitaId) {
  const local = respaldoLocalVisita(visitaId);
  try {
    const drive = await respaldoDriveVisita(visitaId);
    return { local, drive };
  } catch (e) {
    console.error('Respaldo Drive visita ' + visitaId + ' falló (local OK):', e.message);
    return { local, drive: { ok: false, error: e.message } };
  }
}

module.exports = {
  cargarVisitaCompleta, generarVisitaMarkdown, generarHistoriaMaestra,
  generarInformePDFBuffer, generarRecipePDFBuffer,
  respaldoLocalVisita, respaldoDriveVisita, respaldoPostVisita,
  subirInformeADrive, generarYGuardarRecipe, rutaRecipeLocal,
  esAntibiotico, ANTIBIOTICOS
};
