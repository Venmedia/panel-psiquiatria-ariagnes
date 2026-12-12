/* ================= INFORMES MÉDICOS PSIQUIÁTRICOS — DRA. ARIAGNES CORONA ================= */
let _infSubvistaActiva = 'recipes';
let _infModoDestinatario = 'pac';
let _infHistorialCache = [];
let _infFechaFiltro = '';

const INF_TIPOS_META = {
  escolar: {
    tag: 'Escolar / Psicopedagógico',
    titulo: 'INFORME MÉDICO - PSIQUIÁTRICO ESCOLAR Y PSICOPEDAGÓGICO',
    gradoLbl: 'Grado / Año Escolar',
    dirigido: 'Dirección, Departamento de Orientación / Psicopedagogía y Docente de Aula',
    motivo: 'El presente informe se emite a solicitud de los representantes legales con el propósito de brindar orientación clínica, explicar el origen neurobiológico/emocional de la conducta observada y proponer adaptaciones pedagógicas de apoyo para el estudiante en el entorno escolar.',
    conclusiones: 'Las conductas de inatención, inquietud motora o desregulación emocional observadas en el aula no responden a indisciplina intencional ni desinterés académico, sino a manifestaciones propias de su condición clínica actual. El estudiante se beneficia significativamente de un entorno escolar estructurado, predecible y con refuerzo positivo.',
    recomendaciones: '• Ubicar al estudiante en un puesto cercano al docente y al pizarrón, alejado de fuentes directas de distracción.\n• Fraccionar las actividades extensas y brindar consignas claras, breves y paso a paso.\n• Flexibilizar el tiempo en evaluaciones escritas u ofrecer evaluación complementaria oral cuando sea necesario.\n• Evitar confrontaciones públicas; aplicar pausas activas breves y refuerzo positivo ante avances.\n• Mantener comunicación articulada entre el docente, Departamento de Orientación y equipo tratante.',
    incluirTrat: false
  },
  seguro: {
    tag: 'Seguro Médico / Reembolso',
    titulo: 'INFORME MÉDICO PSIQUIÁTRICO PARA SEGURO MÉDICO',
    gradoLbl: 'Póliza / Cédula Titular',
    dirigido: 'Departamento Médico / Auditoría Clínica y Reembolsos',
    motivo: 'Se emite el presente informe médico-psiquiátrico a petición del paciente/asegurado para respaldar la necesidad médica de consultas especializadas, evaluaciones diagnósticas y continuidad del abordaje terapéutico ante la entidad aseguradora.',
    conclusiones: 'De acuerdo con la evaluación clínica especializada y criterios diagnósticos vigentes (CIE-10 / DSM-5), el paciente requiere seguimiento psiquiátrico periódico y adherencia al plan terapéutico instaurado para evitar deterioro funcional, recaídas sintomáticas o compromiso de su desempeño cotidiano.',
    recomendaciones: '• Continuidad de controles médicos por Psiquiatría según evolución clínica.\n• Cumplimiento del plan psicoterapéutico y/o farmacológico indicado.\n• Cobertura de exámenes complementarios, escalas clínicas y sesiones de seguimiento requeridas.',
    incluirTrat: true
  },
  general: {
    tag: 'Institucional / General',
    titulo: 'INFORME MÉDICO PSIQUIÁTRICO',
    gradoLbl: 'Ocupación / Referencia',
    dirigido: 'A quien pueda interesar / Departamento correspondiente',
    motivo: 'Se emite el presente informe médico psiquiátrico a solicitud del interesado con fines clínicos e institucionales, dejando constancia de la evaluación y estado actual del paciente.',
    conclusiones: 'Paciente actualmente en control especializado por Psiquiatría, mostrando disposición al seguimiento clínico y cumplimiento de las orientaciones médicas.',
    recomendaciones: '• Mantener controles psiquiátricos periódicos.\n• Cumplir pautas terapéuticas, higiene del sueño y manejo del estrés indicados.',
    incluirTrat: true
  },
  constancia: {
    tag: 'Constancia / Familiar',
    titulo: 'CONSTANCIA E INFORME DE ORIENTACIÓN PSIQUIÁTRICA',
    gradoLbl: 'Parentesco / Referencia',
    dirigido: 'Familiares / Red de Apoyo Autorizada',
    motivo: 'El presente documento tiene como finalidad dejar constancia de la atención médica psiquiátrica y ofrecer pautas prácticas de acompañamiento sociofamiliar.',
    conclusiones: 'El acompañamiento comprensivo del grupo familiar y el mantenimiento de rutinas estables son factores protectores fundamentales en la evolución favorable del paciente.',
    recomendaciones: '• Sostener rutinas diarias predecibles de descanso, alimentación y actividades.\n• Fomentar comunicación afectiva y validación emocional en el hogar.\n• Acudir puntualmente a sus consultas de control psiquiátrico.',
    incluirTrat: false
  }
};

const INF_SNIPPETS = {
  motivo_escolar: 'Paciente evaluado en consulta de Psiquiatría a solicitud de sus representantes legales para valoración de su conducta, regulación emocional y atención en el ámbito escolar.',
  motivo_seguro: 'Paciente en control regular por la especialidad de Psiquiatría; se emite el presente informe para sustentar necesidad médica de consultas, estudios y esquema terapéutico ante la aseguradora.',
  ant_metodologia: 'Evaluación realizada mediante entrevista clínica semiestructurada con el paciente y sus representantes/familiares, observación directa del comportamiento, revisión de antecedentes del desarrollo y aplicación de escalas clínicas de valoración.',
  mse_tdah: 'Paciente colaborador durante la entrevista, alerta y orientado. Se evidencia inquietud psicomotora leve a moderada, tendencia a la distractibilidad ante estímulos externos y labilidad en la atención sostenida, con lenguaje fluido e inteligencia acorde a su edad cronológica.',
  mse_ansiedad: 'Paciente vigil, orientado en las tres esferas. Afecto con tono ansioso e hipersensibilidad ante exigencias del entorno o situaciones evaluativas, sin alteraciones sensoperceptivas ni compromiso del juicio de realidad.',
  mse_tea: 'Paciente con estilo comunicativo particular, sensibilidad aumentada a estímulos sensoriales/ruidos y preferencia por rutinas predecibles. Responde favorablemente ante anticipación verbal/visual y trato calmado.',
  concl_escolar: 'Los hallazgos conductuales descritos obedecen a una condición clínica de base y no a falta de límites o indisciplina intencional. Requiere ajustes razonables en el aula que protejan su autoestima e inclusión educativa.',
  concl_seguro: 'El abordaje terapéutico especializado resulta médicamente indispensable para preservar la estabilidad emocional, prevenir agudizaciones y garantizar el adecuado funcionamiento personal y académico/laboral del paciente.',
  rec_ubicacion: '• Ubicar al estudiante en los primeros pupitres, cerca del docente y lejos de ventanas o puertas.',
  rec_fraccionar: '• Dividir las tareas o evaluaciones extensas en segmentos cortos con instrucciones verbales claras.',
  rec_tiempo: '• Otorgar tiempo adicional en pruebas escritas o permitir evaluación oral/mixta de ser necesario.',
  rec_positivo: '• Implementar refuerzo positivo inmediato y pausas activas breves ante signos de fatiga o sobrecarga.',
  rec_equipo: '• Mantener enlace periódico entre el Departamento de Orientación/Psicopedagogía y el médico tratante.',
  rec_seguro: '• Se recomienda autorizar la cobertura continua de controles psiquiátricos y tratamiento indicado.'
};

function cambiarSubvistaRecipes(modo) {
  _infSubvistaActiva = (modo === 'informes') ? 'informes' : 'recipes';
  const esInf = _infSubvistaActiva === 'informes';

  const paneRec = document.getElementById('paneRecipes');
  const paneInf = document.getElementById('paneInformes');
  if (paneRec) paneRec.style.display = esInf ? 'none' : 'block';
  if (paneInf) paneInf.style.display = esInf ? 'block' : 'none';

  document.getElementById('tabModeRecipes')?.classList.toggle('on', !esInf);
  document.getElementById('tabModeInformes')?.classList.toggle('on', esInf);

  const iconEl = document.getElementById('recMainIcon');
  const titleEl = document.getElementById('recMainTitle');
  const btnRefresh = document.getElementById('btnRecHeaderRefresh');
  const btnNew = document.getElementById('btnRecHeaderNew');

  if (iconEl) iconEl.textContent = esInf ? '📄' : '💊';
  if (titleEl) titleEl.textContent = esInf
    ? 'Informes Médicos Psiquiátricos (Escuelas, Seguros y Trámites)'
    : 'Centro de Emisión de Récipes Psiquiátricos e Indicaciones';
  if (btnRefresh) btnRefresh.setAttribute('onclick', esInf ? "cargarHistorialInformes('')" : "cargarHistorialRecipes('')");
  if (btnNew) {
    btnNew.textContent = esInf ? '+ Nuevo Informe' : '+ Nuevo Récipe';
    btnNew.setAttribute('onclick', esInf ? 'limpiarFormularioInforme()' : 'limpiarFormularioRecipe()');
  }

  if (esInf) inicializarSeccionInformes();
}

function inicializarSeccionInformes() {
  poblarSelectoresInforme();
  const fechaEl = document.getElementById('secInfFecha');
  if (fechaEl && !fechaEl.value) fechaEl.value = new Date().toISOString().split('T')[0];
  actualizarPreviewInforme();
  cargarHistorialInformes('');
}

function poblarSelectoresInforme() {
  if (typeof actualizarSelectoresDoctores === 'function') actualizarSelectoresDoctores();
  const selDoc = document.getElementById('secInfDoc');
  if (selDoc && !selDoc.options.length) {
    const docList = (window.DOCS && typeof window.DOCS === 'object') ? Object.values(window.DOCS) : [];
    const list = docList.length ? docList : [getDoctoraRecipe()];
    selDoc.innerHTML = list.map(d => `<option value="${escapeHtml(d.id || 'ac')}">${escapeHtml(d.n || 'Dra. Ariagnes Corona')}</option>`).join('');
    selDoc.value = list[0]?.id || 'ac';
  }
  const selPac = document.getElementById('secInfPacSelect');
  if (selPac && Array.isArray(PAC)) {
    const cur = selPac.value;
    selPac.innerHTML = '<option value="">-- Seleccionar paciente (' + PAC.length + ') --</option>' +
      PAC.map(p => `<option value="${p.id}">${escapeHtml(p.n + ' ' + p.a)} — CI: ${escapeHtml(p.ci || 'S/C')}</option>`).join('');
    if (cur) selPac.value = cur;
  }
  const selAg = document.getElementById('secInfAgendaSelect');
  if (selAg && window._agendaContactosCache) {
    const cur = selAg.value;
    selAg.innerHTML = '<option value="">-- Contacto WhatsApp (' + window._agendaContactosCache.length + ') --</option>' +
      window._agendaContactosCache.map(c => `<option value="${escapeHtml(c.telefono)}">${escapeHtml(c.nombre_guardado || c.push_name || c.telefono)} — ${escapeHtml(c.telefono)}</option>`).join('');
    if (cur) selAg.value = cur;
  }
}

function seleccionarModoDestinatarioInforme(modo) {
  _infModoDestinatario = modo;
  const btns = document.querySelectorAll('#segInfTipo button');
  btns[0]?.classList.toggle('on', modo === 'pac');
  btns[1]?.classList.toggle('on', modo === 'agenda');
  btns[2]?.classList.toggle('on', modo === 'libre');
  const fldPac = document.getElementById('fldInfPacSel');
  const fldAg = document.getElementById('fldInfAgendaSel');
  if (fldPac) fldPac.style.display = modo === 'pac' ? 'block' : 'none';
  if (fldAg) fldAg.style.display = modo === 'agenda' ? 'block' : 'none';
}

function calcularEdadTextoCliente(fechaNac) {
  if (!fechaNac) return '';
  const b = new Date(fechaNac + 'T12:00:00');
  if (isNaN(b.getTime())) return '';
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

function recalcularEdadInforme() {
  const fnac = document.getElementById('secInfFechaNac')?.value || '';
  const edadEl = document.getElementById('secInfEdad');
  const calc = calcularEdadTextoCliente(fnac);
  if (edadEl && calc) edadEl.value = calc;
  actualizarPreviewInforme();
}

async function alSeleccionarPacienteInforme(id) {
  if (!id) return;
  const p = (PAC || []).find(x => String(x.id) === String(id));
  if (p) {
    document.getElementById('secInfNombre').value = `${p.n || ''} ${p.a || ''}`.trim();
    document.getElementById('secInfCi').value = p.ci || '';
    document.getElementById('secInfFechaNac').value = p.fecha_nacimiento || '';
    document.getElementById('secInfEdad').value = calcularEdadTextoCliente(p.fecha_nacimiento) || (p.ed ? `${p.ed} años` : '');
    document.getElementById('secInfTel').value = p.tel || '';
  }
  await traerUltimaBitacoraInforme(true);
  actualizarPreviewInforme();
}

function alSeleccionarAgendaInforme(tel) {
  if (!tel || !window._agendaContactosCache) return;
  const c = window._agendaContactosCache.find(x => String(x.telefono) === String(tel));
  if (!c) return;
  document.getElementById('secInfNombre').value = (c.nombre_guardado || c.push_name || '').trim();
  document.getElementById('secInfTel').value = c.telefono || '';
  actualizarPreviewInforme();
}

async function traerUltimaBitacoraInforme(soloVacios = false) {
  const pacId = document.getElementById('secInfPacSelect')?.value;
  if (!pacId) {
    if (!soloVacios) toast('Selecciona primero un paciente registrado');
    return;
  }
  try {
    const res = await API.get(`informes/prefill/${pacId}`);
    if (!res.ok || !res.prefill) return;
    const pf = res.prefill;
    const setIf = (elId, val) => {
      const el = document.getElementById(elId);
      if (!el || !val) return;
      if (!soloVacios || !el.value.trim()) el.value = val;
    };
    if (pf.visita_id) document.getElementById('secInfVisitaId').value = pf.visita_id;
    setIf('secInfRepresentante', pf.representante);
    setIf('secInfMotivo', pf.motivo);
    setIf('secInfAntecedentes', pf.antecedentes);
    setIf('secInfExamenMental', pf.examen_mental);
    setIf('secInfDiagnostico', pf.diagnostico);
    setIf('secInfTratamiento', pf.tratamiento_actual);
    if (!soloVacios && pf.recomendaciones) setIf('secInfRecomendaciones', pf.recomendaciones);
    actualizarPreviewInforme();
    if (!soloVacios) toast('✓ Datos cargados desde la ficha y última bitácora del paciente');
  } catch (e) {
    if (!soloVacios) toast('Error cargando bitácora: ' + e.message);
  }
}

function aplicarPlantillaInforme(tipo) {
  const meta = INF_TIPOS_META[tipo] || INF_TIPOS_META.general;
  document.getElementById('secInfTipoDoc').value = tipo;

  ['Escolar', 'Seguro', 'General', 'Constancia'].forEach(k => {
    const btn = document.getElementById('btnTpl' + k);
    if (btn) btn.className = (k.toLowerCase() === tipo) ? 'btn xs pri' : 'btn xs';
  });

  const lblGrado = document.getElementById('lblInfGrado');
  if (lblGrado) lblGrado.textContent = meta.gradoLbl;
  const tagEl = document.getElementById('secInfPreviewTipoTag');
  if (tagEl) tagEl.textContent = meta.tag;

  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setVal('secInfDirigido', meta.dirigido);
  setVal('secInfMotivo', meta.motivo);
  if (!document.getElementById('secInfAntecedentes').value.trim()) {
    setVal('secInfAntecedentes', INF_SNIPPETS.ant_metodologia);
  }
  setVal('secInfConclusiones', meta.conclusiones);
  setVal('secInfRecomendaciones', meta.recomendaciones);
  const chkTrat = document.getElementById('secInfIncluirTrat');
  if (chkTrat) chkTrat.checked = !!meta.incluirTrat;

  actualizarPreviewInforme();
  toast(`✓ Plantilla "${meta.tag}" aplicada`);
}

function insertarAtajoInforme(targetId, snippetKey) {
  const el = document.getElementById(targetId);
  const snippet = INF_SNIPPETS[snippetKey];
  if (!el || !snippet) return;
  el.value = el.value.trim() ? (el.value.trim() + '\n' + snippet) : snippet;
  actualizarPreviewInforme();
}

function seleccionarCie10Informe(codigo, descripcion) {
  const cEl = document.getElementById('secInfCie10');
  const dEl = document.getElementById('secInfDiagnostico');
  if (cEl) {
    cEl.value = cEl.value.trim() && !cEl.value.includes(codigo)
      ? `${cEl.value.trim()}, ${codigo}`
      : codigo;
  }
  if (dEl) {
    dEl.value = dEl.value.trim() && !dEl.value.includes(descripcion)
      ? `${dEl.value.trim()}\n• ${codigo} - ${descripcion}`
      : `${descripcion}`;
  }
  actualizarPreviewInforme();
}

function recolectarPayloadInforme() {
  const selPacId = document.getElementById('secInfPacSelect')?.value;
  const visitaId = document.getElementById('secInfVisitaId')?.value;
  return {
    id: document.getElementById('secInfId')?.value ? Number(document.getElementById('secInfId').value) : null,
    paciente_id: (_infModoDestinatario === 'pac' && selPacId) ? Number(selPacId) : null,
    visita_id: visitaId ? Number(visitaId) : null,
    doctor_id: document.getElementById('secInfDoc')?.value || 'ac',
    tipo_informe: document.getElementById('secInfTipoDoc')?.value || 'escolar',
    fecha: document.getElementById('secInfFecha')?.value || new Date().toISOString().split('T')[0],
    paciente_nombre: (document.getElementById('secInfNombre')?.value || '').trim(),
    paciente_cedula: (document.getElementById('secInfCi')?.value || '').trim(),
    fecha_nacimiento: document.getElementById('secInfFechaNac')?.value || '',
    edad_texto: (document.getElementById('secInfEdad')?.value || '').trim(),
    telefono: (document.getElementById('secInfTel')?.value || '').trim(),
    representante: (document.getElementById('secInfRepresentante')?.value || '').trim(),
    grado_escolar: (document.getElementById('secInfGrado')?.value || '').trim(),
    dirigido_a: (document.getElementById('secInfDirigido')?.value || '').trim(),
    institucion_destino: (document.getElementById('secInfInstitucion')?.value || '').trim(),
    motivo: (document.getElementById('secInfMotivo')?.value || '').trim(),
    antecedentes: (document.getElementById('secInfAntecedentes')?.value || '').trim(),
    examen_mental: (document.getElementById('secInfExamenMental')?.value || '').trim(),
    codigo_cie10: (document.getElementById('secInfCie10')?.value || '').trim(),
    diagnostico: (document.getElementById('secInfDiagnostico')?.value || '').trim(),
    tratamiento_actual: (document.getElementById('secInfTratamiento')?.value || '').trim(),
    incluir_tratamiento: !!document.getElementById('secInfIncluirTrat')?.checked,
    conclusiones: (document.getElementById('secInfConclusiones')?.value || '').trim(),
    recomendaciones: (document.getElementById('secInfRecomendaciones')?.value || '').trim(),
    vigencia: (document.getElementById('secInfVigencia')?.value || '').trim()
  };
}

function actualizarPreviewInforme() {
  const paper = document.getElementById('secInfPreviewPaper');
  if (!paper) return;
  const d = recolectarPayloadInforme();
  const meta = INF_TIPOS_META[d.tipo_informe] || INF_TIPOS_META.general;
  const docData = (window.DOCS && window.DOCS[d.doctor_id]) ? window.DOCS[d.doctor_id] : getDoctoraRecipe();
  const clinica = window.CLINICA_INFO || { nombre: 'Gestión de Consultas Psiquiátricas', ciudad: 'Maturín', telefono: '' };
  const creds = [docData.col ? `MPPS / C.M.: ${docData.col}` : '', docData.rif ? `RIF: ${docData.rif}` : ''].filter(Boolean).join(' · ');
  const fechaLarga = (typeof formatearFechaRecipe === 'function') ? formatearFechaRecipe(d.fecha) : d.fecha;

  let n = 1;
  const sec = (t, txt) => {
    if (!txt) return '';
    return `<div style="margin-bottom:9px">
      <div style="font-size:10.5px;font-weight:800;color:#4f46e5;text-transform:uppercase;border-bottom:1px solid #e2e8f0;padding-bottom:2px;margin-bottom:4px">${n++}. ${escapeHtml(t)}</div>
      <div style="color:#1e293b;white-space:pre-line;text-align:justify">${escapeHtml(txt)}</div>
    </div>`;
  };

  const dxSec = (d.codigo_cie10 || d.diagnostico)
    ? `<div style="margin-bottom:9px">
        <div style="font-size:10.5px;font-weight:800;color:#4f46e5;text-transform:uppercase;border-bottom:1px solid #e2e8f0;padding-bottom:2px;margin-bottom:4px">${n++}. Impresión Diagnóstica (CIE-10 / DSM-5)</div>
        <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:4px;padding:6px 8px;color:#1e1b4b;font-weight:600">
          ${d.codigo_cie10 ? `<span style="background:#4f46e5;color:#fff;padding:1px 6px;border-radius:3px;font-size:10px;margin-right:6px">${escapeHtml(d.codigo_cie10)}</span>` : ''}${escapeHtml(d.diagnostico || '')}
        </div>
      </div>`
    : '';

  paper.innerHTML = `
    <div style="height:4px;background:#5b4bff;margin:-20px -22px 12px;border-radius:6px 6px 0 0"></div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1.5px solid #cbd5e1;padding-bottom:8px;margin-bottom:10px;gap:10px">
      <div>
        <div style="font-weight:800;font-size:12px;text-transform:uppercase">${escapeHtml(clinica.nombre || 'Gestión de Consultas Psiquiátricas')}</div>
        <div style="font-size:10px;color:#475569">Psiquiatría y Salud Mental</div>
      </div>
      <div style="text-align:right">
        <div style="font-weight:800;font-size:12px;color:#5b4bff">${escapeHtml(docData.n || 'Dra. Ariagnes Corona')}</div>
        <div style="font-size:10px;color:#334155;font-weight:600">${escapeHtml(docData.esp || 'Médico Psiquiatra')}</div>
        ${creds ? `<div style="font-size:9.5px;color:#64748b">${escapeHtml(creds)}</div>` : ''}
      </div>
    </div>
    <div style="text-align:center;font-weight:800;font-size:11.5px;background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #5b4bff;padding:6px 8px;border-radius:4px;margin-bottom:10px">${escapeHtml(meta.titulo)}</div>
    <div style="font-size:10.5px;color:#334155;margin-bottom:8px">
      <div><b>Lugar y Fecha:</b> ${escapeHtml(fechaLarga)}</div>
      ${d.institucion_destino ? `<div><b>Institución / Entidad:</b> ${escapeHtml(d.institucion_destino)}</div>` : ''}
      ${d.dirigido_a ? `<div><b>A la atención de:</b> ${escapeHtml(d.dirigido_a)}</div>` : ''}
    </div>
    <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:5px;padding:8px 10px;margin-bottom:12px;display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;font-size:10.5px">
      <div><b>Paciente:</b> ${escapeHtml(d.paciente_nombre || '—')}</div>
      <div><b>Cédula / ID:</b> ${escapeHtml(d.paciente_cedula || 'S/C')}</div>
      <div><b>Edad / Nac.:</b> ${escapeHtml(d.edad_texto || (d.fecha_nacimiento || '—'))}</div>
      ${d.representante ? `<div><b>Representante:</b> ${escapeHtml(d.representante)}</div>` : '<div></div>'}
      ${d.grado_escolar ? `<div><b>${escapeHtml(meta.gradoLbl)}:</b> ${escapeHtml(d.grado_escolar)}</div>` : ''}
    </div>
    ${sec('Motivo de Consulta y Propósito', d.motivo)}
    ${sec('Antecedentes y Metodología Clínica', d.antecedentes)}
    ${sec('Evaluación y Estado Mental Actual', d.examen_mental)}
    ${dxSec}
    ${d.incluir_tratamiento ? sec('Tratamiento Actual', d.tratamiento_actual) : ''}
    ${sec('Conclusiones Clínicas', d.conclusiones)}
    ${sec('Recomendaciones y Adaptaciones', d.recomendaciones)}
    ${d.vigencia ? sec('Vigencia y Seguimiento', d.vigencia) : ''}
    <div style="margin-top:20px;display:flex;justify-content:flex-end">
      <div style="text-align:center;width:210px;border-top:1px solid #475569;padding-top:4px;font-size:10px">
        <b>${escapeHtml(docData.n || 'Dra. Ariagnes Corona')}</b><br>
        <span style="color:#64748b">${escapeHtml(docData.esp || 'Médico Psiquiatra')} · Firma y Sello</span>
      </div>
    </div>`;
}

async function guardarInformeMedico(silencioso = false) {
  const payload = recolectarPayloadInforme();
  if (!payload.paciente_id && !payload.paciente_nombre) {
    toast('Selecciona o ingresa el nombre del paciente');
    return null;
  }
  if (!payload.motivo && !payload.diagnostico && !payload.conclusiones && !payload.recomendaciones) {
    toast('Completa al menos motivo, diagnóstico o recomendaciones clínicas');
    return null;
  }

  const btn = document.getElementById('btnGuardarInforme');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Guardando y subiendo a Drive...'; }

  try {
    const res = payload.id
      ? await API.put(`informes/${payload.id}`, payload)
      : await API.post('informes', payload);

    if (res && res.ok) {
      document.getElementById('secInfId').value = res.informe_id;
      const editBadge = document.getElementById('infEditBadge');
      if (editBadge) { editBadge.style.display = 'inline-block'; editBadge.textContent = `Informe #${res.informe_id} guardado`; }
      const driveBtn = document.getElementById('btnInfVerDrive');
      if (driveBtn) {
        if (res.informe?.drive_url) {
          driveBtn.href = res.informe.drive_url;
          driveBtn.style.display = 'inline-flex';
        } else {
          driveBtn.style.display = 'none';
        }
      }
      if (!silencioso) {
        toast(res.driveSynced
          ? '✓ Informe guardado en Panel, Expediente y Google Drive'
          : '✓ Informe guardado en Panel y Expediente (Drive no conectado/pendiente)');
      }
      cargarHistorialInformes();
      return res;
    }
    return null;
  } catch (e) {
    toast('Error guardando informe: ' + e.message);
    return null;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '💾 Guardar (Panel + Drive)'; }
  }
}

async function descargarPdfInformeActual() {
  const id = document.getElementById('secInfId')?.value || (await guardarInformeMedico(true))?.informe_id;
  if (!id) return;
  const tok = API.getToken();
  window.open(`/api/informes/${id}/pdf?download=1&token=${encodeURIComponent(tok)}`, '_blank');
}

async function imprimirInformeActual() {
  const id = document.getElementById('secInfId')?.value || (await guardarInformeMedico(true))?.informe_id;
  if (!id) return;
  const tok = API.getToken();
  const win = window.open(`/api/informes/${id}/html?token=${encodeURIComponent(tok)}&t=${Date.now()}`, '_blank');
  if (win) win.addEventListener('load', () => { try { win.print(); } catch (e) {} });
}

async function solicitarEnvioWaInformeActual() {
  let id = document.getElementById('secInfId')?.value;
  if (!id) {
    const saved = await guardarInformeMedico(true);
    id = saved?.informe_id;
  }
  if (!id) return;
  abrirModalEnvioWaInforme(id);
}

function abrirModalEnvioWaInforme(id) {
  const inf = _infHistorialCache.find(x => Number(x.id) === Number(id));
  const nombre = inf?.pac_nombre_completo || document.getElementById('secInfNombre')?.value || 'Paciente';
  const ci = inf?.pac_ci || document.getElementById('secInfCi')?.value || '';
  const tel = inf?.pac_tel || inf?.telefono || document.getElementById('secInfTel')?.value || '';
  const tipo = INF_TIPOS_META[inf?.tipo_informe || document.getElementById('secInfTipoDoc')?.value || 'escolar']?.tag || 'Informe Médico';

  window._pendingRecipeWaContext = { esInforme: true, informeId: Number(id), nombre, ci, tel };
  document.getElementById('recConfirmNombrePac').textContent = nombre + (ci ? ` (C.I: ${ci})` : '');
  document.getElementById('recConfirmDetalleDoc').textContent = `${getDoctoraRecipe().n} · ${tipo} (PDF)`;
  document.getElementById('recConfirmNumAlmacenado').textContent = tel || 'Sin número registrado';
  document.getElementById('recConfirmNumOtro').value = '';
  document.getElementById('radConfirmAlmacenado').checked = true;
  if (typeof actualizarSeleccionDestinoWA === 'function') actualizarSeleccionDestinoWA();
  openM('mConfirmarEnvioRecipeWA');
}

function limpiarFormularioInforme() {
  seleccionarModoDestinatarioInforme('pac');
  ['secInfId', 'secInfVisitaId', 'secInfPacSelect', 'secInfAgendaSelect', 'secInfNombre', 'secInfCi',
    'secInfFechaNac', 'secInfEdad', 'secInfTel', 'secInfRepresentante', 'secInfGrado',
    'secInfDirigido', 'secInfInstitucion', 'secInfMotivo', 'secInfAntecedentes',
    'secInfExamenMental', 'secInfCie10', 'secInfDiagnostico', 'secInfTratamiento',
    'secInfConclusiones', 'secInfRecomendaciones'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  document.getElementById('secInfFecha').value = new Date().toISOString().split('T')[0];
  document.getElementById('secInfVigencia').value = 'Vigencia clínica de 6 meses. Se sugiere reevaluación psiquiátrica de seguimiento trimestral.';
  const editBadge = document.getElementById('infEditBadge');
  if (editBadge) editBadge.style.display = 'none';
  const driveBtn = document.getElementById('btnInfVerDrive');
  if (driveBtn) driveBtn.style.display = 'none';
  aplicarPlantillaInforme('escolar');
}

async function cargarHistorialInformes(fechaFiltro) {
  if (fechaFiltro !== undefined) _infFechaFiltro = fechaFiltro;
  const tipo = document.getElementById('secInfHistTipo')?.value || '';
  const tbody = document.getElementById('secInfHistorialBody');
  try {
    const params = [];
    if (_infFechaFiltro) params.push('fecha=' + encodeURIComponent(_infFechaFiltro));
    if (tipo) params.push('tipo=' + encodeURIComponent(tipo));
    const url = 'informes' + (params.length ? '?' + params.join('&') : '');
    const res = await API.get(url);
    _infHistorialCache = res.informes || [];
    renderTablaHistorialInformes(_infHistorialCache);
  } catch (e) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:20px">Error al cargar informes</td></tr>';
  }
}

function filtrarInformesTodos() {
  if (document.getElementById('secInfHistFecha')) document.getElementById('secInfHistFecha').value = '';
  if (document.getElementById('secInfHistTipo')) document.getElementById('secInfHistTipo').value = '';
  if (document.getElementById('secInfBusquedaHist')) document.getElementById('secInfBusquedaHist').value = '';
  cargarHistorialInformes('');
}

function filtrarHistorialInformes(q) {
  const query = (q || '').toLowerCase().trim();
  if (!query) return renderTablaHistorialInformes(_infHistorialCache);
  renderTablaHistorialInformes(_infHistorialCache.filter(r =>
    (r.pac_nombre_completo || '').toLowerCase().includes(query) ||
    (r.codigo_cie10 || '').toLowerCase().includes(query) ||
    (r.diagnostico || '').toLowerCase().includes(query) ||
    (r.institucion_destino || '').toLowerCase().includes(query)
  ));
}

function renderTablaHistorialInformes(lista) {
  const tbody = document.getElementById('secInfHistorialBody');
  if (!tbody) return;
  if (!lista || !lista.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text2)">No hay informes médicos guardados aún</td></tr>';
    return;
  }
  const tok = encodeURIComponent(API.getToken());
  tbody.innerHTML = lista.map(r => {
    const tipoMeta = INF_TIPOS_META[r.tipo_informe] || INF_TIPOS_META.general;
    const dxTxt = [r.codigo_cie10, r.diagnostico].filter(Boolean).join(' · ') || '—';
    const destTxt = r.institucion_destino || r.dirigido_a || '—';
    const estadoDrive = r.drive_url
      ? `<a href="${escapeHtml(r.drive_url)}" target="_blank" class="tag t-green" style="text-decoration:none">☁️ Drive</a>`
      : `<button class="btn xs" onclick="resubirInformeDrive(${r.id})" title="Subir ahora a Google Drive">☁️ Subir</button>`;
    const estadoWa = r.enviado_wa ? '<span class="tag t-blue">WA ✓</span>' : '';

    return `<tr>
      <td><b>${escapeHtml(r.fecha || '')}</b></td>
      <td><span class="tag t-purple">${escapeHtml(tipoMeta.tag)}</span></td>
      <td><b>${escapeHtml(r.pac_nombre_completo || r.paciente_nombre || 'Paciente')}</b>${r.representante ? `<div style="font-size:11px;color:var(--text2)">Rep: ${escapeHtml(r.representante)}</div>` : ''}</td>
      <td style="max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(destTxt)}</td>
      <td style="max-width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(dxTxt)}</td>
      <td><div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap">${estadoDrive}${estadoWa}</div></td>
      <td><div style="display:flex;gap:5px;flex-wrap:wrap">
        <button class="btn xs" onclick="cargarInformeEnEditor(${r.id})" title="Ver o editar">✏️</button>
        <a class="btn xs" href="/api/informes/${r.id}/pdf?token=${tok}" target="_blank" title="Abrir PDF">📄 PDF</a>
        <a class="btn xs" href="/api/informes/${r.id}/html?token=${tok}" target="_blank" title="Imprimir">🖨️</a>
        <button class="btn xs pri" onclick="abrirModalEnvioWaInforme(${r.id})" title="Enviar PDF por WhatsApp">📲</button>
        <button class="btn xs" onclick="eliminarInformeHistorial(${r.id})" style="color:#ef4444" title="Eliminar">🗑️</button>
      </div></td>
    </tr>`;
  }).join('');
}

function cargarInformeEnEditor(id) {
  const r = _infHistorialCache.find(x => Number(x.id) === Number(id));
  if (!r) return;
  cambiarSubvistaRecipes('informes');

  const tipo = r.tipo_informe || 'escolar';
  document.getElementById('secInfId').value = r.id;
  document.getElementById('secInfVisitaId').value = r.visita_id || '';
  document.getElementById('secInfTipoDoc').value = tipo;
  ['Escolar', 'Seguro', 'General', 'Constancia'].forEach(k => {
    const btn = document.getElementById('btnTpl' + k);
    if (btn) btn.className = (k.toLowerCase() === tipo) ? 'btn xs pri' : 'btn xs';
  });

  if (r.paciente_id) {
    seleccionarModoDestinatarioInforme('pac');
    document.getElementById('secInfPacSelect').value = String(r.paciente_id);
  } else {
    seleccionarModoDestinatarioInforme('libre');
  }

  document.getElementById('secInfDoc').value = r.doctor_id || 'ac';
  document.getElementById('secInfFecha').value = r.fecha || '';
  document.getElementById('secInfNombre').value = r.pac_nombre_completo || r.paciente_nombre || '';
  document.getElementById('secInfCi').value = r.pac_ci === 'Sin CI' ? '' : (r.pac_ci || r.paciente_cedula || '');
  document.getElementById('secInfFechaNac').value = r.fecha_nacimiento || '';
  document.getElementById('secInfEdad').value = r.edad_texto || '';
  document.getElementById('secInfTel').value = r.pac_tel || r.telefono || '';
  document.getElementById('secInfRepresentante').value = r.representante || '';
  document.getElementById('secInfGrado').value = r.grado_escolar || '';
  document.getElementById('secInfDirigido').value = r.dirigido_a || '';
  document.getElementById('secInfInstitucion').value = r.institucion_destino || '';
  document.getElementById('secInfMotivo').value = r.motivo || '';
  document.getElementById('secInfAntecedentes').value = r.antecedentes || '';
  document.getElementById('secInfExamenMental').value = r.examen_mental || '';
  document.getElementById('secInfCie10').value = r.codigo_cie10 || '';
  document.getElementById('secInfDiagnostico').value = r.diagnostico || '';
  document.getElementById('secInfTratamiento').value = r.tratamiento_actual || '';
  document.getElementById('secInfIncluirTrat').checked = Number(r.incluir_tratamiento) !== 0;
  document.getElementById('secInfConclusiones').value = r.conclusiones || '';
  document.getElementById('secInfRecomendaciones').value = r.recomendaciones || '';
  document.getElementById('secInfVigencia').value = r.vigencia || '';

  const editBadge = document.getElementById('infEditBadge');
  if (editBadge) { editBadge.style.display = 'inline-block'; editBadge.textContent = `Editando Informe #${r.id}`; }
  const driveBtn = document.getElementById('btnInfVerDrive');
  if (driveBtn) {
    if (r.drive_url) { driveBtn.href = r.drive_url; driveBtn.style.display = 'inline-flex'; }
    else driveBtn.style.display = 'none';
  }
  actualizarPreviewInforme();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function resubirInformeDrive(id) {
  try {
    toast('☁️ Subiendo informe a Google Drive...');
    const res = await API.post(`informes/${id}/subir-drive`, {});
    if (res.ok) toast('✓ Informe subido a Google Drive y vinculado a la historia');
    else toast('Drive pendiente: ' + (res.error || 'Verifica conexión Google'));
    cargarHistorialInformes();
  } catch (e) { toast('Error Drive: ' + e.message); }
}

async function eliminarInformeHistorial(id) {
  if (!confirm('¿Eliminar este informe médico del historial?')) return;
  try {
    await API.delete('informes/' + id);
    toast('✓ Informe eliminado');
    cargarHistorialInformes();
  } catch (e) { toast('Error: ' + e.message); }
}

async function abrirInformeDesdePaciente(pacId, visitaId) {
  if (typeof go === 'function') go('recipes');
  cambiarSubvistaRecipes('informes');
  limpiarFormularioInforme();
  if (pacId) {
    seleccionarModoDestinatarioInforme('pac');
    const sel = document.getElementById('secInfPacSelect');
    if (sel) sel.value = String(pacId);
    await alSeleccionarPacienteInforme(pacId);
  }
  if (visitaId) document.getElementById('secInfVisitaId').value = String(visitaId);
  actualizarPreviewInforme();
}
