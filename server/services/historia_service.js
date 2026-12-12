'use strict';
const path = require('path');
const fs   = require('fs');
const db   = require('../db');
const { DocPDF } = require('../pdf');

const PACIENTES_ROOT = path.join(__dirname, '..', '..', 'Pacientes');
if (!fs.existsSync(PACIENTES_ROOT)) {
  fs.mkdirSync(PACIENTES_ROOT, { recursive: true });
}

function sanitizarTexto(t) {
  return (t || '').toString().trim().replace(/[/\\?%*:|"<>]/g, '_');
}

function obtenerCarpetaPaciente(paciente) {
  const ci = sanitizarTexto(paciente.cedula || 'SIN_CI').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const nom = sanitizarTexto(paciente.nombre || 'PACIENTE').replace(/\s+/g, '_').toUpperCase();
  const ape = sanitizarTexto(paciente.apellido || '').replace(/\s+/g, '_').toUpperCase();
  const dirName = `${ci}_${nom}${ape ? '_' + ape : ''}`;
  const fullPath = path.join(PACIENTES_ROOT, dirName);

  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
    fs.mkdirSync(path.join(fullPath, 'Visitas'), { recursive: true });
  }
  return { dirName, fullPath };
}

function formatearFechaEspanol(isoDate) {
  if (!isoDate) return '—';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const mesNombres = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const dia = parseInt(parts[2], 10);
  const mes = mesNombres[parseInt(parts[1], 10) - 1] || parts[1];
  return `${dia} de ${mes} de ${parts[0]}`;
}

function calcularEdad(fechaNac) {
  if (!fechaNac) return null;
  const b = new Date(fechaNac + 'T12:00:00');
  if (isNaN(b.getTime())) return null;
  const t = new Date();
  let age = t.getFullYear() - b.getFullYear();
  const m = t.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && t.getDate() < b.getDate())) age--;
  return age >= 0 ? age : null;
}

function obtenerDoctorNombre(docId) {
  try {
    const r = db.prepare(`SELECT nombre FROM doctores WHERE id=?`).get(docId || 'ac');
    if (r && r.nombre) return r.nombre;
  } catch(e) {}
  return 'Dra. Ariagnes Corona';
}

function obtenerInfoClinica() {
  const getC = (k, d) => db.prepare(`SELECT valor FROM configuracion WHERE clave=?`).get(k)?.valor || d;
  return {
    nombre: getC('clinica_nombre', process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas'),
    subtitulo: getC('clinica_subtitulo', process.env.CLINIC_SUBTITLE || 'Dra. Ariagnes Corona · Médico Psiquiatra'),
    ciudad: getC('clinica_ciudad', process.env.CLINIC_CITY || 'Maturín'),
    telefono: getC('clinica_telefono', process.env.CLINIC_PHONE || '')
  };
}

function renderExamenMentalHtml(examenRaw) {
  let em = {};
  try {
    em = typeof examenRaw === 'string' ? JSON.parse(examenRaw || '{}') : (examenRaw || {});
  } catch(e) { em = {}; }
  const campos = [
    ['Apariencia y Actitud', em.apariencia],
    ['Conciencia y Orientación', em.conciencia],
    ['Ánimo y Afecto', em.afecto],
    ['Curso y Contenido del Pensamiento', em.pensamiento],
    ['Sensopercepción', em.sensopercepcion],
    ['Atención, Memoria y Cognición', em.cognicion],
    ['Juicio e Introspección (Insight)', em.juicio],
    ['Sueño y Apetito', em.sueno_apetito]
  ].filter(x => x[1] && String(x[1]).trim());

  if (!campos.length) return '';
  return `
    <div class="section-title">EXAMEN DEL ESTADO MENTAL (MSE)</div>
    <div class="card">
      <div class="grid2">
        ${campos.map(([k, v]) => `<div><div class="label">${k}</div><div class="val" style="font-weight:500;">${v}</div></div>`).join('')}
      </div>
    </div>
  `;
}

// ── GENERAR HTML DE BITÁCORA DE VISITA PSIQUIÁTRICA ────────────
function generarHtmlHistoriaVisita(paciente, visita, procs = [], _unused = null, recipeRel = null, adjuntos = []) {
  const edad = calcularEdad(paciente.fecha_nacimiento) || paciente.edad || '—';
  const fechaLarga = formatearFechaEspanol(visita.fecha);
  const doctor = obtenerDoctorNombre(visita.doc_id);
  const clinica = obtenerInfoClinica();

  const recipeImgHtml = recipeRel ? `
    <div style="margin-top:20px; page-break-inside:avoid;">
      <h3 style="color:#4f46e5; font-size:15px; border-bottom:2px solid #4f46e5; padding-bottom:4px; margin-bottom:10px;">RÉCIPE MÉDICO EMITIDO</h3>
      <div style="text-align:center; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px;">
        <img src="${recipeRel}" style="max-width:100%; max-height:480px; border-radius:6px;" alt="Récipe Médico">
      </div>
    </div>
  ` : '';

  const riesgoColor = (visita.nivel_riesgo || '').toLowerCase().includes('alto') ? '#b91c1c'
    : (visita.nivel_riesgo || '').toLowerCase().includes('moderado') ? '#b45309' : '#047857';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Bitácora Psiquiátrica - Visita ${visita.fecha} - ${paciente.nombre} ${paciente.apellido}</title>
<style>
  @page { size: letter; margin: 15mm; }
  @media print { .no-print { display: none !important; } }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; color: #1f2937; line-height: 1.45; margin: 0; padding: 20px; background: #fff; font-size: 13px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 16px; }
  .title { font-size: 20px; font-weight: 700; color: #1e1b4b; margin: 0; }
  .subtitle { font-size: 12px; color: #4b5563; margin-top: 3px; }
  .card { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
  .label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; color: #6b7280; margin-bottom: 2px; }
  .val { font-size: 13px; font-weight: 600; color: #111827; }
  .alert-box { background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 8px 12px; color: #991b1b; font-size: 12px; font-weight: 600; margin-bottom: 12px; }
  .section-title { font-size: 14px; font-weight: 700; color: #4338ca; border-bottom: 1.5px solid #e2e8f0; padding-bottom: 4px; margin: 16px 0 8px; }
</style>
</head>
<body>

<div class="no-print" style="display:flex;justify-content:flex-end;margin-bottom:12px;">
  <button onclick="window.print()" style="padding:6px 14px;background:#4f46e5;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">🖨️ Imprimir / Guardar PDF</button>
</div>

<div class="header">
  <div>
    <div class="title">🩺 ${clinica.nombre}</div>
    <div class="subtitle">${clinica.subtitulo}<br>${clinica.ciudad}${clinica.telefono ? ' · Tel: ' + clinica.telefono : ''}</div>
  </div>
  <div style="text-align:right;">
    <div style="font-size:16px; font-weight:700; color:#4f46e5;">BITÁCORA DE ATENCIÓN PSIQUIÁTRICA</div>
    <div style="font-size:12px; font-weight:600; color:#374151;">Fecha: ${fechaLarga}</div>
    <div style="font-size:11px; color:#6b7280;">Especialista: ${doctor}</div>
  </div>
</div>

${paciente.alergias && paciente.alergias !== 'Ninguna conocida' && paciente.alergias !== 'Ninguna' ? `
  <div class="alert-box">⚠️ <b>ALERGIAS DEL PACIENTE:</b> ${paciente.alergias}</div>
` : ''}

<div class="card">
  <div class="grid3">
    <div><div class="label">Paciente</div><div class="val">${paciente.nombre} ${paciente.apellido}</div></div>
    <div><div class="label">Cédula de Identidad</div><div class="val">${paciente.cedula || 'Sin C.I.'}</div></div>
    <div><div class="label">Edad / Fecha Nac.</div><div class="val">${edad} años ${paciente.fecha_nacimiento ? '(' + paciente.fecha_nacimiento + ')' : ''}</div></div>
  </div>
  <div class="grid3" style="margin-top:8px;">
    <div><div class="label">Teléfono</div><div class="val">${paciente.telefono || '—'}</div></div>
    <div><div class="label">Antecedentes Médicos</div><div class="val">${paciente.enfermedades_preexistentes || 'Ninguna'}</div></div>
    <div><div class="label">Medicación Actual</div><div class="val">${paciente.medicacion_actual || 'Ninguna'}</div></div>
  </div>
</div>

<div class="grid2">
  <div class="card" style="margin-bottom:0;">
    <div class="label">Motivo de Consulta</div>
    <div class="val" style="font-weight:500;">${visita.motivo || 'Consulta psiquiátrica'}</div>
  </div>
  <div class="card" style="margin-bottom:0;">
    <div class="label">Impresión Diagnóstica (CIE-10 / DSM-5)</div>
    <div class="val" style="font-weight:600; color:#1e1b4b;">${visita.diagnostico || 'Evaluación clínica'}</div>
  </div>
</div>

<div class="grid2" style="margin-top:10px;">
  <div class="card" style="margin-bottom:0;">
    <div class="label">Nivel de Riesgo Clínico</div>
    <div class="val" style="color:${riesgoColor};">${visita.nivel_riesgo || 'Bajo / Sin riesgo'}</div>
  </div>
  <div class="card" style="margin-bottom:0;">
    <div class="label">Escalas Psicométricas</div>
    <div class="val" style="font-weight:500;">${visita.escalas_resumen || 'No aplicadas en esta sesión'}</div>
  </div>
</div>

${renderExamenMentalHtml(visita.examen_mental)}

<div class="section-title">BITÁCORA CLÍNICA DE LA SESIÓN Y EVOLUCIÓN</div>
<div class="card" style="background:#ffffff; border:1px solid #cbd5e1; white-space:pre-wrap; font-size:12.5px; line-height:1.55;">${visita.bitacora || 'Sin notas registradas.'}</div>

${visita.plan_terapeutico ? `
  <div class="section-title">PLAN TERAPÉUTICO Y PSICOFARMACOLOGÍA</div>
  <div class="card" style="white-space:pre-wrap; font-size:12.5px; line-height:1.5;">${visita.plan_terapeutico}</div>
` : ''}

${(visita.indicaciones || visita.medicamentos) ? `
  <div class="section-title">INDICACIONES AL PACIENTE</div>
  <div class="card" style="white-space:pre-wrap; font-size:12.5px; line-height:1.5;">${visita.indicaciones || visita.medicamentos}</div>
` : ''}

<div class="grid2" style="margin-top:10px;">
  <div class="card">
    <div class="label">Próximo Control Sugerido</div>
    <div class="val">${visita.proximo_control || visita.prox_control ? formatearFechaEspanol(visita.proximo_control || visita.prox_control) : 'Según evolución / cita previa'}</div>
  </div>
  <div class="card">
    <div class="label">Abono / Honorarios</div>
    <div class="val" style="color:#059669;">$${visita.abono || 0} USD (Costo: $${visita.costo || 0} USD)</div>
  </div>
</div>

${recipeImgHtml}

${(adjuntos && adjuntos.length > 0) ? `
  <div style="margin-top:20px;">
    <div class="section-title">ANEXO DE ESTUDIOS E INFORMES (${adjuntos.length})</div>
    <div class="grid2">
      ${adjuntos.map(a => `
        <div class="card">
          <div class="label">${a.tipo || 'Adjunto'}</div>
          <div class="val">${a.descripcion || a.n || 'Documento'}</div>
        </div>
      `).join('')}
    </div>
  </div>
` : ''}

<div style="margin-top:30px; padding-top:12px; border-top:1px solid #e5e7eb; text-align:center; font-size:11px; color:#9ca3af;">
  Documento clínico confidencial · ${clinica.nombre} (${clinica.subtitulo}).
</div>

</body>
</html>`;
}

// ── GENERAR HTML DE HISTORIA CLÍNICA GENERAL ACUMULATIVA ─────
function generarHtmlHistoriaGeneral(paciente, todasLasVisitas = []) {
  const edad = calcularEdad(paciente.fecha_nacimiento) || paciente.edad || '—';
  const fechaHoy = formatearFechaEspanol(new Date().toISOString().split('T')[0]);
  const clinica = obtenerInfoClinica();
  const visitasOrdenadas = [...todasLasVisitas].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));

  let escalasRows = [];
  try {
    escalasRows = db.prepare(`SELECT * FROM escalas_psicometricas WHERE paciente_id=? ORDER BY fecha DESC, id DESC`).all(paciente.id);
  } catch(e) {}

  let informesRows = [];
  try {
    informesRows = db.prepare(`SELECT * FROM informes_medicos WHERE paciente_id=? ORDER BY fecha DESC, id DESC`).all(paciente.id);
  } catch(e) {}

  const filasVisitasHtml = visitasOrdenadas.length > 0
    ? visitasOrdenadas.map(v => `
      <tr style="border-bottom:1px solid #e5e7eb;">
        <td style="padding:10px 8px; font-weight:700; color:#1e1b4b;">${v.fecha || '—'}</td>
        <td style="padding:10px 8px;"><span style="font-size:11px; padding:2px 6px; background:#ede9fe; color:#4338ca; border-radius:4px; font-weight:600;">${obtenerDoctorNombre(v.doc_id)}</span></td>
        <td style="padding:10px 8px; font-weight:600;">${v.motivo || 'Consulta'}</td>
        <td style="padding:10px 8px; color:#374151;">${v.diagnostico || 'Evaluación'}</td>
        <td style="padding:10px 8px; font-size:12px; color:#4b5563; max-width:280px;">${(v.bitacora || '—').substring(0, 140)}${(v.bitacora && v.bitacora.length > 140) ? '...' : ''}</td>
        <td style="padding:10px 8px; text-align:center; font-size:11.5px; color:#059669; font-weight:600;">${v.prox_control || v.proximo_control || '—'}</td>
      </tr>
    `).join('')
    : '<tr><td colspan="6" style="padding:20px; text-align:center; color:#6b7280;">No hay sesiones registradas aún para este paciente.</td></tr>';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Historia Clínica Psiquiátrica - ${paciente.nombre} ${paciente.apellido}</title>
<style>
  @page { size: letter; margin: 15mm; }
  @media print { .no-print { display: none !important; } }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; color: #1f2937; line-height: 1.45; margin: 0; padding: 20px; background: #fff; font-size: 13px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 16px; }
  .title { font-size: 20px; font-weight: 700; color: #1e1b4b; margin: 0; }
  .subtitle { font-size: 12px; color: #4b5563; margin-top: 3px; }
  .card { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
  .label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; color: #6b7280; margin-bottom: 2px; }
  .val { font-size: 13px; font-weight: 600; color: #111827; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12.5px; }
  th { background: #f3f4f6; color: #374151; font-weight: 700; text-align: left; padding: 8px; border-bottom: 2px solid #d1d5db; font-size: 11px; text-transform: uppercase; }
  .section-title { font-size: 14px; font-weight: 700; color: #4338ca; border-bottom: 1.5px solid #e2e8f0; padding-bottom: 4px; margin: 18px 0 8px; }
</style>
</head>
<body>
<div class="no-print" style="display:flex;justify-content:flex-end;margin-bottom:12px;">
  <button onclick="window.print()" style="padding:6px 14px;background:#4f46e5;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600;font-size:12px;">🖨️ Imprimir / Guardar PDF</button>
</div>
<div class="header">
  <div>
    <div class="title">🩺 ${clinica.nombre}</div>
    <div class="subtitle">${clinica.subtitulo} · ${clinica.ciudad}</div>
  </div>
  <div style="text-align:right;">
    <div style="font-size:15px; font-weight:700; color:#4f46e5;">HISTORIA CLÍNICA PSIQUIÁTRICA</div>
    <div style="font-size:11.5px; color:#6b7280;">Emitida el ${fechaHoy}</div>
  </div>
</div>

<div class="card">
  <div class="grid3">
    <div><div class="label">Paciente</div><div class="val">${paciente.nombre} ${paciente.apellido}</div></div>
    <div><div class="label">Cédula</div><div class="val">${paciente.cedula || 'Sin CI'}</div></div>
    <div><div class="label">Edad</div><div class="val">${edad} años</div></div>
  </div>
  <div class="grid3" style="margin-top:8px;">
    <div><div class="label">Teléfono</div><div class="val">${paciente.telefono || '—'}</div></div>
    <div><div class="label">Red de Apoyo / Emergencia</div><div class="val">${paciente.red_apoyo || paciente.contacto_emergencia || '—'}</div></div>
    <div><div class="label">Alergias</div><div class="val" style="color:${paciente.alergias && paciente.alergias !== 'Ninguna conocida' ? '#b91c1c' : '#111827'}">${paciente.alergias || 'Ninguna conocida'}</div></div>
  </div>
</div>

<div class="section-title">ANAMNESIS PSIQUIÁTRICA Y ANTECEDENTES</div>
<div class="grid2">
  <div class="card"><div class="label">Antecedentes Psiquiátricos Personales</div><div class="val" style="font-weight:500;">${paciente.antecedentes_psiquiatricos || paciente.antecedentes || 'Ninguno referido'}</div></div>
  <div class="card"><div class="label">Antecedentes Familiares de Salud Mental</div><div class="val" style="font-weight:500;">${paciente.antecedentes_familiares || 'Ninguno referido'}</div></div>
  <div class="card"><div class="label">Historia Psicofarmacológica / Medicación Actual</div><div class="val" style="font-weight:500;">${paciente.historia_farmacologica || paciente.medicacion_actual || 'Ninguna'}</div></div>
  <div class="card"><div class="label">Enfermedades Médicas y Hábitos</div><div class="val" style="font-weight:500;">${paciente.enfermedades_preexistentes || 'Ninguna'} · Hábitos: ${paciente.habitos || 'Ninguno'}</div></div>
</div>

${escalasRows.length ? `
  <div class="section-title">SEGUIMIENTO DE ESCALAS PSICOMÉTRICAS (PHQ-9 / GAD-7)</div>
  <table>
    <thead><tr><th>Fecha</th><th>Escala</th><th>Puntaje</th><th>Severidad</th><th>Observaciones</th></tr></thead>
    <tbody>
      ${escalasRows.map(e => `<tr style="border-bottom:1px solid #e5e7eb;"><td style="padding:6px 8px;">${e.fecha}</td><td style="padding:6px 8px;font-weight:700;">${e.escala}</td><td style="padding:6px 8px;">${e.puntaje}</td><td style="padding:6px 8px;">${e.severidad || '—'}</td><td style="padding:6px 8px;">${e.observaciones || '—'}</td></tr>`).join('')}
    </tbody>
  </table>
` : ''}

<div class="section-title">CRONOLOGÍA DE CONSULTAS Y BITÁCORAS</div>
<table>
  <thead>
    <tr><th>Fecha</th><th>Especialista</th><th>Motivo</th><th>Diagnóstico</th><th>Bitácora de Atención</th><th>Próx. Control</th></tr>
  </thead>
  <tbody>${filasVisitasHtml}</tbody>
</table>

${informesRows.length ? `
  <div class="section-title">INFORMES MÉDICOS PSIQUIÁTRICOS EMITIDOS</div>
  <table>
    <thead><tr><th>Fecha</th><th>Tipo</th><th>Destino / Institución</th><th>Diagnóstico (CIE-10)</th><th>Recomendaciones / Conclusiones</th></tr></thead>
    <tbody>
      ${informesRows.map(inf => `<tr style="border-bottom:1px solid #e5e7eb;">
        <td style="padding:6px 8px;font-weight:700;">${inf.fecha || '—'}</td>
        <td style="padding:6px 8px;">${inf.tipo_informe || 'general'}</td>
        <td style="padding:6px 8px;">${inf.institucion_destino || inf.dirigido_a || '—'}</td>
        <td style="padding:6px 8px;">${[inf.codigo_cie10, inf.diagnostico].filter(Boolean).join(' · ') || '—'}</td>
        <td style="padding:6px 8px;">${(inf.recomendaciones || inf.conclusiones || '—').substring(0, 160)}</td>
      </tr>`).join('')}
    </tbody>
  </table>
` : ''}

<div style="margin-top:26px; padding-top:10px; border-top:1px solid #e5e7eb; text-align:center; font-size:11px; color:#9ca3af;">
  Historia Clínica Psiquiátrica Confidencial · ${clinica.nombre} — ${clinica.subtitulo}.
</div>
</body>
</html>`;
}

// ── GUARDAR DOCUMENTOS DE VISITA ──────────────────────────────
async function guardarDocumentosVisita({ pacienteId, visitaId, visitaData, recipeBase64, adjuntos = [] }) {
  const pac = db.prepare('SELECT * FROM pacientes WHERE id = ?').get(pacienteId);
  if (!pac) throw new Error('Paciente no encontrado');

  const { fullPath } = obtenerCarpetaPaciente(pac);
  const fecha = visitaData.fecha || new Date().toISOString().split('T')[0];
  const visitaDir = path.join(fullPath, 'Visitas', `Visita_${fecha}`);
  const adjuntosDir = path.join(visitaDir, 'Adjuntos');

  if (!fs.existsSync(visitaDir)) fs.mkdirSync(visitaDir, { recursive: true });
  if (!fs.existsSync(adjuntosDir)) fs.mkdirSync(adjuntosDir, { recursive: true });

  let recipeRel = null;
  if (recipeBase64 && recipeBase64.includes('base64')) {
    const cleanRec = recipeBase64.replace(/^data:image\/\w+;base64,/, '');
    fs.writeFileSync(path.join(visitaDir, `Recipe_${fecha}.png`), Buffer.from(cleanRec, 'base64'));
    recipeRel = `Recipe_${fecha}.png`;
  }

  const adjuntosGuardados = [];
  if (Array.isArray(adjuntos) && adjuntos.length) {
    adjuntos.forEach((adj, idx) => {
      const rawData = adj.data || adj.base64 || '';
      const desc = adj.descripcion || adj.t || `Adjunto_${idx + 1}`;
      const ext = adj.n && adj.n.includes('.') ? adj.n.split('.').pop() : 'png';
      const cleanDesc = sanitizarTexto(desc).replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
      const cleanFileName = `${cleanDesc}_${fecha}_${idx + 1}.${ext}`;
      const filePath = path.join(adjuntosDir, cleanFileName);

      if (rawData && rawData.includes('base64')) {
        const cleanBase64 = rawData.replace(/^data:[^;]+;base64,/, '');
        fs.writeFileSync(filePath, Buffer.from(cleanBase64, 'base64'));
        adjuntosGuardados.push({ n: cleanFileName, descripcion: desc, tipo: adj.tipo || 'Estudio', rel: `Adjuntos/${cleanFileName}`, url: `Adjuntos/${cleanFileName}`, base64: rawData });
      }
    });
  }

  const procs = visitaData.procs || [];
  const htmlVisita = generarHtmlHistoriaVisita(pac, visitaData, procs, null, recipeRel, adjuntosGuardados);
  const htmlVisitaPath = path.join(visitaDir, `Historia_Visita_${fecha}.html`);
  fs.writeFileSync(htmlVisitaPath, htmlVisita, 'utf8');

  const todasLasVisitas = db.prepare('SELECT * FROM visitas WHERE paciente_id = ? ORDER BY fecha DESC').all(pacienteId);
  const htmlGeneral = generarHtmlHistoriaGeneral(pac, todasLasVisitas);
  fs.writeFileSync(path.join(fullPath, 'Historia_Clinica_General.html'), htmlGeneral, 'utf8');

  return {
    ok: true,
    carpetaPaciente: fullPath,
    carpetaVisita: visitaDir,
    historiaVisitaHtml: htmlVisitaPath,
    historiaGeneralHtml: path.join(fullPath, 'Historia_Clinica_General.html')
  };
}

// ── GENERAR PDF DE HISTORIA CLÍNICA GENERAL ───────────────────
function generarPdfHistoriaGeneral(paciente, todasLasVisitas = [], recetas = []) {
  const doc = new DocPDF({ margen: 40 });
  const edad = calcularEdad(paciente.fecha_nacimiento) || paciente.edad || '—';
  const fechaHoy = new Date().toISOString().split('T')[0];
  const clinica = obtenerInfoClinica();

  doc.titulo(`${clinica.nombre.toUpperCase()} · HISTORIA CLINICA PSIQUIATRICA`);
  doc.subtitulo(`${clinica.subtitulo} · ${clinica.ciudad}`);
  doc.espacio(4);

  doc.campo('Paciente', `${paciente.nombre || ''} ${paciente.apellido || ''}`);
  doc.campo('Cedula / ID', paciente.cedula || 'Sin CI');
  doc.campo('Edad / Nac.', `${edad} anos ${paciente.fecha_nacimiento ? '(' + paciente.fecha_nacimiento + ')' : ''}`);
  doc.campo('Telefono', paciente.telefono || '—');
  doc.campo('Especialista', obtenerDoctorNombre(paciente.doc_id));
  if (paciente.alergias && paciente.alergias !== 'Ninguna conocida' && paciente.alergias !== 'Ninguna') {
    doc.campo('ALERGIAS (ALERTA)', paciente.alergias);
  }
  doc.campo('Antecedentes Psiquiatricos', paciente.antecedentes_psiquiatricos || paciente.antecedentes || 'Ninguno referido');
  doc.campo('Antecedentes Familiares', paciente.antecedentes_familiares || 'Ninguno referido');
  doc.campo('Medicacion Actual', paciente.medicacion_actual || 'Ninguna');

  doc.sep();
  doc.subtitulo('CRONOLOGIA DE CONSULTAS Y BITACORAS');

  const visitasOrdenadas = [...todasLasVisitas].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  if (!visitasOrdenadas.length) {
    doc.linea('No se registran consultas para este paciente.');
  } else {
    visitasOrdenadas.forEach((v, idx) => {
      doc.campo(`Sesion ${visitasOrdenadas.length - idx} (${v.fecha || '—'})`, `Especialista: ${obtenerDoctorNombre(v.doc_id)}`);
      if (v.motivo) doc.campo('  Motivo', v.motivo);
      if (v.diagnostico) doc.campo('  Diagnostico', v.diagnostico);
      if (v.nivel_riesgo) doc.campo('  Nivel de Riesgo', v.nivel_riesgo);
      if (v.escalas_resumen) doc.campo('  Escalas', v.escalas_resumen);
      if (v.bitacora) doc.campo('  Bitacora', v.bitacora);
      if (v.plan_terapeutico) doc.campo('  Plan Terapeutico', v.plan_terapeutico);
      if (v.indicaciones) doc.campo('  Indicaciones', v.indicaciones);
      if (v.prox_control) doc.campo('  Prox. Control', v.prox_control);
      doc.espacio(6);
    });
  }

  if (recetas && recetas.length) {
    doc.sep();
    doc.subtitulo('RECIPES MEDICOS EMITIDOS');
    recetas.forEach(r => {
      doc.campo(`Recipe (${r.fecha || '—'})`, `Prescripcion: ${r.medicamentos || '—'}`);
      if (r.indicaciones) doc.campo('  Indicaciones', r.indicaciones);
      doc.espacio(4);
    });
  }

  let informesPdf = [];
  try {
    if (paciente.id) {
      informesPdf = db.prepare(`SELECT * FROM informes_medicos WHERE paciente_id=? ORDER BY fecha DESC, id DESC`).all(paciente.id);
    }
  } catch(e) {}
  if (informesPdf.length) {
    doc.sep();
    doc.subtitulo('INFORMES MEDICOS PSIQUIATRICOS EMITIDOS');
    informesPdf.forEach(inf => {
      const dest = [inf.tipo_informe, inf.institucion_destino || inf.dirigido_a].filter(Boolean).join(' - ');
      doc.campo(`Informe (${inf.fecha || '-'})`, dest || 'General');
      if (inf.codigo_cie10 || inf.diagnostico) doc.campo('  Diagnostico', [inf.codigo_cie10, inf.diagnostico].filter(Boolean).join(' '));
      if (inf.conclusiones) doc.campo('  Conclusiones', inf.conclusiones);
      if (inf.recomendaciones) doc.campo('  Recomendaciones', inf.recomendaciones);
      doc.espacio(4);
    });
  }

  doc.sep();
  doc.nota(`Documento confidencial emitido por ${clinica.nombre} el ${fechaHoy}.`);
  return doc.buffer();
}

module.exports = {
  PACIENTES_ROOT,
  obtenerCarpetaPaciente,
  generarHtmlHistoriaVisita,
  generarHtmlHistoriaGeneral,
  generarPdfHistoriaGeneral,
  guardarDocumentosVisita
};
