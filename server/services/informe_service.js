'use strict';
const path = require('path');
const fs   = require('fs');
const db   = require('../db');
const { DocPDF } = require('../pdf');
const { obtenerCarpetaPaciente } = require('./historia_service');

const TIPOS_INFORME = {
  escolar:    'Informe Médico-Psiquiátrico Escolar y Psicopedagógico',
  seguro:     'Informe Médico Psiquiátrico para Seguro / Reembolso',
  general:    'Informe Médico Psiquiátrico Institucional',
  constancia: 'Constancia e Informe Psiquiátrico Familiar'
};

function normalizarWinAnsi(t) {
  return String(t || '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, '...');
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatearFechaLarga(isoDate) {
  if (!isoDate) isoDate = new Date().toISOString().split('T')[0];
  const parts = String(isoDate).split('-');
  if (parts.length !== 3) return isoDate;
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const dia = parseInt(parts[2], 10);
  const mes = meses[parseInt(parts[1], 10) - 1] || parts[1];
  return `${dia} de ${mes} de ${parts[0]}`;
}

function calcularEdadTexto(fechaNac, edadManual) {
  if (edadManual && String(edadManual).trim()) return String(edadManual).trim();
  if (!fechaNac) return '—';
  const b = new Date(fechaNac + 'T12:00:00');
  if (isNaN(b.getTime())) return '—';
  const hoy = new Date();
  let años = hoy.getFullYear() - b.getFullYear();
  let meses = hoy.getMonth() - b.getMonth();
  if (meses < 0 || (meses === 0 && hoy.getDate() < b.getDate())) {
    años--;
    meses += 12;
  }
  if (años <= 0) return `${Math.max(0, meses)} meses`;
  return `${años} años`;
}

function obtenerDatosClinicaYDoctor(doctorId) {
  const getC = (k, d) => db.prepare(`SELECT valor FROM configuracion WHERE clave = ?`).get(k)?.valor || d;
  let docRow = null;
  try {
    docRow = db.prepare(`SELECT * FROM doctores WHERE id = ?`).get(doctorId || 'ac');
    if (!docRow) docRow = db.prepare(`SELECT * FROM doctores ORDER BY rowid ASC LIMIT 1`).get();
  } catch (e) {}

  return {
    clinica: {
      nombre: getC('clinica_nombre', process.env.CLINIC_NAME || 'Gestión de Consultas Psiquiátricas'),
      subtitulo: getC('clinica_subtitulo', process.env.CLINIC_SUBTITLE || 'Atención Especializada en Salud Mental y Psiquiatría'),
      ciudad: getC('clinica_ciudad', process.env.CLINIC_CITY || 'Maturín'),
      direccion: getC('clinica_direccion', ''),
      telefono: getC('clinica_telefono', '')
    },
    doctor: {
      id: docRow?.id || 'ac',
      nombre: docRow?.nombre || 'Dra. Ariagnes Corona',
      especialidad: docRow?.especialidad || 'Médico Psiquiatra',
      colegio: docRow?.colegio_odontologico || '',
      rif: docRow?.rif || '',
      correo: docRow?.correo || '',
      telefono: docRow?.telefono || ''
    }
  };
}

function escribirParrafosPdf(doc, texto, size = 10) {
  const lineasCrudas = String(texto || '').split(/\r?\n/);
  for (const linea of lineasCrudas) {
    const clean = normalizarWinAnsi(linea).trim();
    if (!clean) {
      doc.espacio(4);
      continue;
    }
    doc.linea(clean, size);
  }
}

function agregarSeccionPdf(doc, numero, titulo, texto) {
  const val = String(texto || '').trim();
  if (!val) return;
  doc.espacio(4);
  doc.subtitulo(normalizarWinAnsi(`${numero}. ${titulo}`));
  escribirParrafosPdf(doc, val, 10);
}

function generarPdfInformeMedico(informe, paciente = null) {
  const doc = new DocPDF({ margen: 45 });
  const { clinica, doctor } = obtenerDatosClinicaYDoctor(informe.doctor_id);
  const tipoLabel = TIPOS_INFORME[informe.tipo_informe] || TIPOS_INFORME.general;
  const nombrePac = informe.paciente_nombre || (paciente ? `${paciente.nombre || ''} ${paciente.apellido || ''}`.trim() : 'Paciente');
  const cedulaPac = informe.paciente_cedula || paciente?.cedula || 'No registrada';
  const fechaNac = informe.fecha_nacimiento || paciente?.fecha_nacimiento || '';
  const edadTxt = calcularEdadTexto(fechaNac, informe.edad_texto || paciente?.edad);
  const fechaLarga = formatearFechaLarga(informe.fecha);

  doc.titulo(normalizarWinAnsi(clinica.nombre.toUpperCase()));
  doc.linea(normalizarWinAnsi(`${doctor.nombre} - ${doctor.especialidad}`), 10);
  const creds = [doctor.colegio ? `MPPS / Col. Med.: ${doctor.colegio}` : '', doctor.rif ? `RIF: ${doctor.rif}` : ''].filter(Boolean).join('  |  ');
  if (creds) doc.linea(normalizarWinAnsi(creds), 9);
  doc.sep();

  doc.subtitulo(normalizarWinAnsi(tipoLabel.toUpperCase()));
  doc.campo('Lugar y Fecha', normalizarWinAnsi(`${clinica.ciudad}, ${fechaLarga}`));
  if (informe.dirigido_a) doc.campo('A la atencion de', normalizarWinAnsi(informe.dirigido_a));
  if (informe.institucion_destino) doc.campo('Institucion / Entidad', normalizarWinAnsi(informe.institucion_destino));
  doc.espacio(4);

  doc.subtitulo('IDENTIFICACION DEL PACIENTE');
  doc.campo('Nombre completo', normalizarWinAnsi(nombrePac));
  doc.campo('Cedula / ID', normalizarWinAnsi(cedulaPac));
  doc.campo('Fecha Nac. / Edad', normalizarWinAnsi(`${fechaNac ? fechaNac + ' ' : ''}(${edadTxt})`));
  if (informe.representante) doc.campo('Representante legal', normalizarWinAnsi(informe.representante));
  if (informe.grado_escolar) doc.campo(informe.tipo_informe === 'seguro' ? 'Poliza / Ocupacion' : 'Grado / Ano escolar', normalizarWinAnsi(informe.grado_escolar));
  doc.sep();

  let sec = 1;
  agregarSeccionPdf(doc, sec++, 'MOTIVO DE CONSULTA Y PROPOSITO DEL INFORME', informe.motivo);
  agregarSeccionPdf(doc, sec++, 'ANTECEDENTES Y METODOLOGIA CLINICA', informe.antecedentes);
  agregarSeccionPdf(doc, sec++, 'EVALUACION PSIQUIATRICA Y ESTADO MENTAL ACTUAL', informe.examen_mental);

  if (informe.codigo_cie10 || informe.diagnostico) {
    const dxLinea = [informe.codigo_cie10 ? `[CIE-10: ${informe.codigo_cie10}]` : '', informe.diagnostico || ''].filter(Boolean).join(' ');
    agregarSeccionPdf(doc, sec++, 'IMPRESION DIAGNOSTICA (CIE-10 / DSM-5)', dxLinea);
  }

  if (Number(informe.incluir_tratamiento) !== 0 && informe.tratamiento_actual) {
    agregarSeccionPdf(doc, sec++, 'TRATAMIENTO Y MANEJO TERAPEUTICO ACTUAL', informe.tratamiento_actual);
  }

  agregarSeccionPdf(doc, sec++, 'CONCLUSIONES CLINICAS', informe.conclusiones);
  agregarSeccionPdf(doc, sec++, 'RECOMENDACIONES Y ADAPTACIONES SOLICITADAS', informe.recomendaciones);
  if (informe.vigencia) {
    agregarSeccionPdf(doc, sec++, 'VIGENCIA Y SEGUIMIENTO', informe.vigencia);
  }

  doc.espacio(18);
  doc.sep();
  doc.linea(normalizarWinAnsi(`Atentamente,`), 10);
  doc.espacio(18);
  doc.linea(normalizarWinAnsi(`_____________________________________________`), 10);
  doc.linea(normalizarWinAnsi(doctor.nombre), 11);
  doc.linea(normalizarWinAnsi(`${doctor.especialidad}${creds ? ' · ' + creds : ''}`), 9);
  doc.linea('Firma y Sello Humedo', 8);
  doc.espacio(6);
  doc.nota(normalizarWinAnsi(`Documento clinico confidencial (secreto medico profesional). Uso exclusivo del destinatario autorizado por el paciente o su representante legal. ${clinica.ciudad}${clinica.telefono ? ' - Tel: ' + clinica.telefono : ''}.`));

  return doc.buffer();
}

function generarHtmlInformeMedico(informe, paciente = null) {
  const { clinica, doctor } = obtenerDatosClinicaYDoctor(informe.doctor_id);
  const tipoLabel = TIPOS_INFORME[informe.tipo_informe] || TIPOS_INFORME.general;
  const nombrePac = informe.paciente_nombre || (paciente ? `${paciente.nombre || ''} ${paciente.apellido || ''}`.trim() : 'Paciente');
  const cedulaPac = informe.paciente_cedula || paciente?.cedula || 'No registrada';
  const fechaNac = informe.fecha_nacimiento || paciente?.fecha_nacimiento || '';
  const edadTxt = calcularEdadTexto(fechaNac, informe.edad_texto || paciente?.edad);
  const fechaLarga = formatearFechaLarga(informe.fecha);
  const creds = [doctor.colegio ? `MPPS / C.M.: ${doctor.colegio}` : '', doctor.rif ? `RIF: ${doctor.rif}` : ''].filter(Boolean).join(' · ');

  let sec = 1;
  const seccionHtml = (titulo, body) => {
    const val = String(body || '').trim();
    if (!val) return '';
    return `
      <div class="sec">
        <div class="sec-t">${sec++}. ${escapeHtml(titulo)}</div>
        <div class="sec-b">${escapeHtml(val).replace(/\n/g, '<br>')}</div>
      </div>`;
  };

  const dxBloque = (informe.codigo_cie10 || informe.diagnostico)
    ? `<div class="sec">
        <div class="sec-t">${sec++}. IMPRESIÓN DIAGNÓSTICA (CIE-10 / DSM-5)</div>
        <div class="dx-box">
          ${informe.codigo_cie10 ? `<span class="cie">${escapeHtml(informe.codigo_cie10)}</span>` : ''}
          <span>${escapeHtml(informe.diagnostico || '').replace(/\n/g, '<br>')}</span>
        </div>
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Informe Médico - ${escapeHtml(nombrePac)}</title>
<style>
  @page { size: letter; margin: 14mm 16mm; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; margin: 0; padding: 24px 32px; background: #fff; font-size: 13px; line-height: 1.55; }
  .top-bar { height: 6px; background: #5b4bff; margin: -24px -32px 18px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 16px; gap: 16px; }
  .clin-name { font-size: 16px; font-weight: 800; letter-spacing: 0.3px; color: #0f172a; text-transform: uppercase; }
  .clin-sub { font-size: 11.5px; color: #475569; margin-top: 2px; }
  .doc-col { text-align: right; }
  .doc-name { font-size: 15px; font-weight: 800; color: #5b4bff; }
  .doc-esp { font-size: 12px; font-weight: 600; color: #334155; }
  .doc-creds { font-size: 11px; color: #64748b; }
  .doc-title { text-align: center; font-size: 15px; font-weight: 800; color: #0f172a; background: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #5b4bff; padding: 8px 12px; border-radius: 6px; margin-bottom: 14px; text-transform: uppercase; }
  .meta-line { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 12.5px; margin-bottom: 12px; color: #334155; }
  .id-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; font-size: 12.5px; }
  .id-box b { color: #475569; font-size: 11px; text-transform: uppercase; display: inline-block; min-width: 118px; }
  .sec { margin-bottom: 13px; page-break-inside: avoid; }
  .sec-t { font-size: 12px; font-weight: 800; color: #4f46e5; text-transform: uppercase; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; margin-bottom: 6px; }
  .sec-b { font-size: 13px; color: #1e293b; text-align: justify; }
  .dx-box { background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 6px; padding: 8px 12px; font-weight: 600; color: #1e1b4b; }
  .cie { display: inline-block; background: #4f46e5; color: #fff; font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 4px; margin-right: 8px; }
  .sign-wrap { margin-top: 34px; display: flex; justify-content: flex-end; page-break-inside: avoid; }
  .sign-box { text-align: center; width: 310px; border-top: 1.5px solid #475569; padding-top: 6px; }
  .footer { margin-top: 24px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 10.5px; color: #64748b; text-align: center; }
  @media print { body { padding: 0; } .top-bar { margin: 0 0 14px; } }
</style>
</head>
<body>
  <div class="top-bar"></div>
  <div class="header">
    <div>
      <div class="clin-name">${escapeHtml(clinica.nombre)}</div>
      <div class="clin-sub">${escapeHtml(clinica.subtitulo)}</div>
      ${clinica.direccion || clinica.telefono ? `<div class="clin-sub">${escapeHtml([clinica.direccion, clinica.ciudad, clinica.telefono ? 'Tel: ' + clinica.telefono : ''].filter(Boolean).join(' · '))}</div>` : ''}
    </div>
    <div class="doc-col">
      <div class="doc-name">${escapeHtml(doctor.nombre)}</div>
      <div class="doc-esp">${escapeHtml(doctor.especialidad)}</div>
      ${creds ? `<div class="doc-creds">${escapeHtml(creds)}</div>` : ''}
    </div>
  </div>

  <div class="doc-title">${escapeHtml(tipoLabel)}</div>

  <div class="meta-line">
    <div><b>Lugar y Fecha:</b> ${escapeHtml(clinica.ciudad)}, ${escapeHtml(fechaLarga)}</div>
    ${informe.institucion_destino ? `<div><b>Institución / Entidad:</b> ${escapeHtml(informe.institucion_destino)}</div>` : ''}
  </div>
  ${informe.dirigido_a ? `<div style="font-size:12.5px;margin-bottom:12px;"><b>A la atención de:</b> ${escapeHtml(informe.dirigido_a)}</div>` : ''}

  <div class="id-box">
    <div><b>Paciente:</b> ${escapeHtml(nombrePac)}</div>
    <div><b>Cédula / ID:</b> ${escapeHtml(cedulaPac)}</div>
    <div><b>Nac. / Edad:</b> ${escapeHtml(fechaNac ? `${fechaNac} (${edadTxt})` : edadTxt)}</div>
    ${informe.representante ? `<div><b>Representante:</b> ${escapeHtml(informe.representante)}</div>` : '<div></div>'}
    ${informe.grado_escolar ? `<div><b>${informe.tipo_informe === 'seguro' ? 'Póliza / Ref.' : 'Grado / Año'}:</b> ${escapeHtml(informe.grado_escolar)}</div>` : ''}
  </div>

  ${seccionHtml('Motivo de Consulta y Propósito del Informe', informe.motivo)}
  ${seccionHtml('Antecedentes Clínicos y Metodología de Evaluación', informe.antecedentes)}
  ${seccionHtml('Evaluación Psiquiátrica y Estado Mental Actual', informe.examen_mental)}
  ${dxBloque}
  ${Number(informe.incluir_tratamiento) !== 0 ? seccionHtml('Tratamiento y Manejo Terapéutico Actual', informe.tratamiento_actual) : ''}
  ${seccionHtml('Conclusiones Clínicas', informe.conclusiones)}
  ${seccionHtml('Recomendaciones y Adaptaciones Solicitadas', informe.recomendaciones)}
  ${informe.vigencia ? seccionHtml('Vigencia y Seguimiento', informe.vigencia) : ''}

  <div class="sign-wrap">
    <div class="sign-box">
      <div style="font-weight:700;font-size:13px;">${escapeHtml(doctor.nombre)}</div>
      <div style="font-size:11.5px;color:#475569;">${escapeHtml(doctor.especialidad)}${creds ? ' · ' + escapeHtml(creds) : ''}</div>
      <div style="font-size:10.5px;color:#64748b;margin-top:2px;">Firma y Sello Húmedo</div>
    </div>
  </div>

  <div class="footer">
    Documento médico confidencial emitido bajo secreto profesional, para uso exclusivo del destinatario autorizado por el paciente o su representante legal.
  </div>
</body>
</html>`;
}

function guardarInformeLocalEnExpediente(informe, paciente, pdfBuf, htmlStr) {
  if (!paciente) return null;
  try {
    const { fullPath } = obtenerCarpetaPaciente(paciente);
    const informesDir = path.join(fullPath, 'Informes_Medicos');
    if (!fs.existsSync(informesDir)) fs.mkdirSync(informesDir, { recursive: true });
    const fecha = informe.fecha || new Date().toISOString().split('T')[0];
    const tipo = (informe.tipo_informe || 'general').replace(/[^a-z0-9_-]/gi, '');
    const baseName = `Informe_Medico_${tipo}_${fecha}_${informe.id}`;
    fs.writeFileSync(path.join(informesDir, `${baseName}.pdf`), pdfBuf);
    fs.writeFileSync(path.join(informesDir, `${baseName}.html`), htmlStr, 'utf8');
    return { informesDir, baseName };
  } catch (e) {
    console.error('[InformeLocal] Error guardando en expediente:', e.message);
    return null;
  }
}

module.exports = {
  TIPOS_INFORME,
  calcularEdadTexto,
  formatearFechaLarga,
  generarPdfInformeMedico,
  generarHtmlInformeMedico,
  guardarInformeLocalEnExpediente
};
