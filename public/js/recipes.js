/* ================= SECCIÓN RÉCIPES PSIQUIÁTRICOS — DRA. ARIAGNES CORONA ================= */
let _recHistorialCache = [];
let _recModoDestinatario = 'pac';
let _secRecVistaActiva = 'rp';
let _modalRecVistaActiva = 'rp';
let _recipePacienteActual = null;
let _recipeVisitaActual = null;
window._pendingRecipeWaContext = null;
window._visorRecipeActual = null;
window._visorRecipeVistaActiva = 'rp';
let _recHistorialFechaFiltro = '';

function getDoctoraRecipe() {
  return (typeof getDocObj === 'function')
    ? getDocObj('ac')
    : { id: 'ac', n: 'Dra. Ariagnes Corona', s: 'Dra. Ariagnes Corona', esp: 'Médico Psiquiatra', c: '#7c6cff', col: '', rif: '' };
}

function seleccionarModoDestinatario(modo) {
  _recModoDestinatario = modo;
  const btns = document.querySelectorAll('#segRecTipo button');
  btns[0]?.classList.toggle('on', modo === 'pac');
  btns[1]?.classList.toggle('on', modo === 'agenda');
  btns[2]?.classList.toggle('on', modo === 'libre');

  const fldPac = document.getElementById('fldRecPacSel');
  const fldAgenda = document.getElementById('fldRecAgendaSel');
  if (fldPac) fldPac.style.display = modo === 'pac' ? 'block' : 'none';
  if (fldAgenda) fldAgenda.style.display = modo === 'agenda' ? 'block' : 'none';
}

function poblarSelectoresRecipe() {
  const selPac = document.getElementById('secRecPacSelect');
  if (selPac && PAC) {
    const curVal = selPac.value;
    selPac.innerHTML = '<option value="">-- Buscar o seleccionar paciente (' + PAC.length + ') --</option>' +
      PAC.map(p => `<option value="${p.id}">${escapeHtml(p.n + ' ' + p.a)} — CI: ${escapeHtml(p.ci || 'S/C')} (${escapeHtml(p.tel || '')})</option>`).join('');
    if (curVal) selPac.value = curVal;
  }

  const selAgenda = document.getElementById('secRecAgendaSelect');
  if (selAgenda && window._agendaContactosCache) {
    const curVal = selAgenda.value;
    selAgenda.innerHTML = '<option value="">-- Buscar contacto de WhatsApp (' + window._agendaContactosCache.length + ') --</option>' +
      window._agendaContactosCache.map(c => `<option value="${escapeHtml(c.telefono)}">${escapeHtml(c.nombre_guardado || c.push_name || c.telefono)} — ${escapeHtml(c.telefono)}</option>`).join('');
    if (curVal) selAgenda.value = curVal;
  }
}

function alSeleccionarPacienteRecipe(id) {
  if (!id) return;
  const p = PAC.find(x => String(x.id) === String(id));
  if (!p) return;
  document.getElementById('secRecNombre').value = (p.n + ' ' + p.a).trim();
  document.getElementById('secRecCi').value = p.ci || '';
  document.getElementById('secRecTel').value = p.tel || '';
  actualizarPreviewSeccionRecipe();
}

function alSeleccionarContactoAgendaRecipe(tel) {
  if (!tel || !window._agendaContactosCache) return;
  const c = window._agendaContactosCache.find(x => String(x.telefono) === String(tel));
  if (!c) return;
  document.getElementById('secRecNombre').value = (c.nombre_guardado || c.push_name || '').trim();
  document.getElementById('secRecTel').value = c.telefono || '';
  actualizarPreviewSeccionRecipe();
}

function formatearFechaRecipe(isoDate) {
  if (!isoDate) isoDate = new Date().toISOString().split('T')[0];
  const parts = isoDate.split('-');
  const mesNombres = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const dia = parseInt(parts[2], 10);
  const mes = mesNombres[parseInt(parts[1], 10) - 1] || parts[1];
  const ciudad = (window.CLINICA_INFO && window.CLINICA_INFO.ciudad) ? window.CLINICA_INFO.ciudad : 'Maturín';
  return `${ciudad}, ${dia} de ${mes} de ${parts[0]}`;
}

function escribirTextoEnvueltoCtx(ctx, texto, x, y, font, color, maxAncho, interlineado) {
  ctx.font = font;
  ctx.fillStyle = color;
  const palabras = (texto || '').split(' ');
  let lineaActual = '';
  let posY = y;
  for (let n = 0; n < palabras.length; n++) {
    const lineaPrueba = lineaActual + palabras[n] + ' ';
    if (ctx.measureText(lineaPrueba).width > maxAncho && n > 0) {
      ctx.fillText(lineaActual.trim(), x, posY);
      lineaActual = palabras[n] + ' ';
      posY += interlineado;
    } else {
      lineaActual = lineaPrueba;
    }
  }
  ctx.fillText(lineaActual.trim(), x, posY);
  return posY + interlineado;
}

function renderDocumentoCanvas(targetCanvas, docId, tipo, nombre, ci, fechaVal, medsRaw, indRaw) {
  if (!targetCanvas) return;
  const ctx = targetCanvas.getContext('2d');
  const fechaFormateada = formatearFechaRecipe(fechaVal);

  const W = 1200, H = 1850;
  targetCanvas.width = W;
  targetCanvas.height = H;

  const docData = (window.DOCS && window.DOCS[docId]) ? window.DOCS[docId] : getDoctoraRecipe();
  const clinica = window.CLINICA_INFO || {
    nombre: 'Gestión de Consultas Psiquiátricas',
    subtitulo: 'Dra. Ariagnes Corona · Médico Psiquiatra',
    ciudad: 'Maturín',
    direccion: '',
    telefono: ''
  };
  const accentColor = docData.c || '#5b4bff';

  // Fondo blanco nítido
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Barra superior institucional
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 0, W, 24);

  // Cabecera izquierda
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillText((clinica.nombre || 'Gestión de Consultas Psiquiátricas').toUpperCase(), 110, 98);

  ctx.fillStyle = '#475569';
  ctx.font = '22px Arial, sans-serif';
  ctx.fillText('Atención Especializada en Salud Mental y Psiquiatría', 110, 134);

  // Datos de la Dra. Ariagnes Corona (derecha)
  ctx.textAlign = 'right';
  ctx.fillStyle = accentColor;
  ctx.font = 'bold 30px Arial, sans-serif';
  ctx.fillText(docData.n || 'Dra. Ariagnes Corona', W - 110, 96);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 20px Arial, sans-serif';
  ctx.fillText(docData.esp || 'Médico Psiquiatra', W - 110, 128);

  const docCreds = [docData.col ? `MPPS / Col: ${docData.col}` : '', docData.rif ? `RIF: ${docData.rif}` : ''].filter(Boolean).join(' · ');
  if (docCreds) {
    ctx.fillStyle = '#64748b';
    ctx.font = '18px Arial, sans-serif';
    ctx.fillText(docCreds, W - 110, 156);
  }
  ctx.textAlign = 'left';

  // Línea divisoria
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(110, 180);
  ctx.lineTo(W - 110, 180);
  ctx.stroke();

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(110, 180);
  ctx.lineTo(360, 180);
  ctx.stroke();

  // Tarjeta del Paciente
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(110, 212, W - 220, 132, 12);
  else ctx.rect(110, 212, W - 220, 132);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 18px Arial, sans-serif';
  ctx.fillText('PACIENTE:', 140, 256);
  ctx.fillText('CÉDULA / ID:', 680, 256);
  ctx.fillText('FECHA:', 140, 314);
  ctx.fillText('ESPECIALISTA:', 680, 314);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 22px Arial, sans-serif';
  ctx.fillText((nombre || 'PACIENTE').toUpperCase().slice(0, 34), 255, 256);
  ctx.fillText(ci ? ci.toUpperCase() : 'NO REGISTRADA', 815, 256);
  ctx.fillText(fechaFormateada, 220, 314);
  ctx.fillText(docData.s || 'Dra. Ariagnes Corona', 835, 314);

  // Título de Sección
  if (tipo === 'ind') {
    ctx.fillStyle = accentColor;
    ctx.font = 'bold 28px Arial, sans-serif';
    ctx.fillText('📋 INDICACIONES Y PAUTA TERAPÉUTICA', 110, 405);
  } else {
    ctx.fillStyle = accentColor;
    ctx.font = 'bold 54px Times New Roman, serif';
    ctx.fillText('℞', 110, 422);
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText('PRESCRIPCIÓN MÉDICA PSIQUIÁTRICA (Rp.)', 178, 406);
  }

  // Contenido
  const startX = 130;
  const maxW = 940;
  let curY = 475;
  const lineH = 38;
  const texto = (tipo === 'ind') ? (indRaw || '') : (medsRaw || '');
  if (texto.trim()) {
    const lines = texto.split('\n');
    for (const l of lines) {
      const trimmed = l.trim();
      if (!trimmed) { curY += 14; continue; }
      const esItem = /^[0-9]+[\.\)]|^\•|^\-/.test(trimmed);
      const font = esItem ? 'bold 24px Arial, sans-serif' : '22px Arial, sans-serif';
      const color = esItem ? '#0f172a' : '#334155';
      const xOffset = esItem ? 0 : 28;
      curY = escribirTextoEnvueltoCtx(ctx, trimmed, startX + xOffset, curY, font, color, maxW - xOffset, lineH);
    }
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'italic 22px Arial, sans-serif';
    ctx.fillText(tipo === 'ind' ? '(Ingresa aquí las pautas terapéuticas y horarios)' : '(Ingresa aquí los medicamentos y posología)', startX, curY);
  }

  // Firma y Sello
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W - 490, 1600);
  ctx.lineTo(W - 130, 1600);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 22px Arial, sans-serif';
  ctx.fillText(docData.n || 'Dra. Ariagnes Corona', W - 310, 1638);
  ctx.fillStyle = '#64748b';
  ctx.font = '18px Arial, sans-serif';
  ctx.fillText((docData.esp || 'Médico Psiquiatra') + ' · Firma y Sello', W - 310, 1668);
  ctx.textAlign = 'left';

  // Pie de página
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, H - 90, W, 90);
  ctx.fillStyle = '#64748b';
  ctx.font = '19px Arial, sans-serif';
  const locParts = [clinica.direccion, clinica.ciudad, clinica.telefono ? `Tel: ${clinica.telefono}` : ''].filter(Boolean);
  const locTxt = locParts.length ? locParts.join(' · ') : `${clinica.nombre} — Dra. Ariagnes Corona`;
  ctx.fillText(locTxt, 110, H - 38);
}

const REGEX_PSICOTROPICOS = /alprazolam|clonazepam|diazepam|lorazepam|bromazepam|zolpidem|zopiclona|metilfenidato|pregabalina|fenobarbital|morfina|tramadol/i;

function alCambiarTextoSecRecipe() {
  const txt = (document.getElementById('secRecMedicamentos')?.value || '').toLowerCase();
  const alerta = document.getElementById('secRecAlertaPsicotropico');
  if (alerta) alerta.style.display = REGEX_PSICOTROPICOS.test(txt) ? 'block' : 'none';
  actualizarPreviewSeccionRecipe();
}

function alCambiarTextoRecipe() {
  const txt = (document.getElementById('recMedicamentos')?.value || '').toLowerCase();
  const alerta = document.getElementById('recAlertaPsicotropico');
  if (alerta) alerta.style.display = REGEX_PSICOTROPICOS.test(txt) ? 'block' : 'none';
  actualizarPreviewRecipe();
}

function insertarMedSecAtajo(texto) {
  const el = document.getElementById('secRecMedicamentos');
  if (!el) return;
  if (el.value.trim()) {
    const matches = el.value.match(/^[0-9]+[\.\)]/gm);
    const nextNum = matches ? (matches.length + 1) : 2;
    el.value += '\n\n' + texto.replace(/^[0-9]+[\.\)]/, nextNum + '.');
  } else {
    el.value = texto;
  }
  alCambiarTextoSecRecipe();
}

function insertarIndSecAtajo(texto) {
  const el = document.getElementById('secRecIndicaciones');
  if (!el) return;
  el.value = el.value.trim() ? (el.value + '\n• ' + texto) : ('• ' + texto);
  actualizarPreviewSeccionRecipe();
}

function insertarMedAtajo(texto) {
  const el = document.getElementById('recMedicamentos');
  if (!el) return;
  if (el.value.trim()) {
    const matches = el.value.match(/^[0-9]+[\.\)]/gm);
    const nextNum = matches ? (matches.length + 1) : 2;
    el.value += '\n\n' + texto.replace(/^[0-9]+[\.\)]/, nextNum + '.');
  } else {
    el.value = texto;
  }
  alCambiarTextoRecipe();
}

function insertarIndAtajo(texto) {
  const el = document.getElementById('recIndicaciones');
  if (!el) return;
  el.value = el.value.trim() ? (el.value + '\n• ' + texto) : ('• ' + texto);
  actualizarPreviewRecipe();
}

function alCambiarDoctorRecipe() { actualizarPreviewSeccionRecipe(); }
function alCambiarDoctorModalRecipe() { actualizarPreviewRecipe(); }

function cambiarVistaPreviaRecipe(tipo) {
  _secRecVistaActiva = tipo;
  const btnRp = document.getElementById('secPillRp');
  const btnInd = document.getElementById('secPillInd');
  if (btnRp) btnRp.className = (tipo === 'rp') ? 'btn xs pri' : 'btn xs';
  if (btnInd) btnInd.className = (tipo === 'ind') ? 'btn xs pri' : 'btn xs';
  actualizarPreviewSeccionRecipe();
}

function cambiarVistaPreviaModalRecipe(tipo) {
  _modalRecVistaActiva = tipo;
  const btnRp = document.getElementById('modPillRp');
  const btnInd = document.getElementById('modPillInd');
  if (btnRp) btnRp.className = (tipo === 'rp') ? 'btn xs pri' : 'btn xs';
  if (btnInd) btnInd.className = (tipo === 'ind') ? 'btn xs pri' : 'btn xs';
  actualizarPreviewRecipe();
}

function actualizarPreviewSeccionRecipe() {
  const canvas = document.getElementById('secRecCanvas');
  if (!canvas) return;
  const docId = document.getElementById('secRecDoc')?.value || 'ac';
  const nombre = document.getElementById('secRecNombre')?.value || '';
  const ci = document.getElementById('secRecCi')?.value || '';
  const fechaVal = document.getElementById('secRecFecha')?.value;
  const meds = document.getElementById('secRecMedicamentos')?.value || '';
  const ind = document.getElementById('secRecIndicaciones')?.value || '';
  const previewTxt = document.getElementById('secRecFechaPreviewTexto');
  if (previewTxt) previewTxt.textContent = formatearFechaRecipe(fechaVal);
  renderDocumentoCanvas(canvas, docId, _secRecVistaActiva || 'rp', nombre, ci, fechaVal, meds, ind);
}

function actualizarPreviewRecipe() {
  const canvas = document.getElementById('recCanvas');
  if (!canvas) return;
  const docId = document.getElementById('recDoc')?.value || 'ac';
  const nombre = document.getElementById('recPacNombre')?.value || '';
  const ci = document.getElementById('recPacCi')?.value || '';
  const fechaVal = document.getElementById('recFecha')?.value;
  const meds = document.getElementById('recMedicamentos')?.value || '';
  const ind = document.getElementById('recIndicaciones')?.value || '';
  renderDocumentoCanvas(canvas, docId, _modalRecVistaActiva || 'rp', nombre, ci, fechaVal, meds, ind);
}

function abrirModalRecipe(pacId, visId) {
  let p = pacId ? PAC.find(x => x.id === pacId) : (CUR ? PAC.find(x => x.id === CUR) : null);
  if (!p && PAC.length > 0) p = PAC[0];
  _recipePacienteActual = p;
  _recipeVisitaActual = visId || window._ultimaVisitaId || null;

  document.getElementById('recPacNombre').value = p ? (p.n + ' ' + p.a) : 'Paciente';
  document.getElementById('recPacCi').value = p ? (p.ci || '') : '';
  document.getElementById('recPacTel').value = p ? (p.tel || '') : '';
  document.getElementById('recFecha').value = new Date().toISOString().split('T')[0];

  const vIndVal = document.getElementById('vInd')?.value?.trim();
  if (vIndVal && !document.getElementById('recIndicaciones').value) {
    document.getElementById('recIndicaciones').value = vIndVal;
  }
  _modalRecVistaActiva = 'rp';
  openM('mRecipe');
  actualizarPreviewRecipe();
}

async function guardarSeccionRecipeSolo() {
  const docId = document.getElementById('secRecDoc')?.value || 'ac';
  const nombre = (document.getElementById('secRecNombre')?.value || '').trim();
  const ci = (document.getElementById('secRecCi')?.value || '').trim();
  const tel = (document.getElementById('secRecTel')?.value || '').trim();
  const meds = (document.getElementById('secRecMedicamentos')?.value || '').trim();
  const ind = (document.getElementById('secRecIndicaciones')?.value || '').trim();
  const fecha = document.getElementById('secRecFecha')?.value || new Date().toISOString().split('T')[0];

  if (!nombre) { toast('Ingresa el nombre del paciente'); return; }
  if (!meds && !ind) { toast('Escribe medicamentos o indicaciones'); return; }

  let dataRp = null, dataInd = null;
  if (meds) { const c = document.createElement('canvas'); renderDocumentoCanvas(c, docId, 'rp', nombre, ci, fecha, meds, ind); dataRp = c.toDataURL('image/png'); }
  if (ind) { const c = document.createElement('canvas'); renderDocumentoCanvas(c, docId, 'ind', nombre, ci, fecha, meds, ind); dataInd = c.toDataURL('image/png'); }

  const selPacId = document.getElementById('secRecPacSelect')?.value;
  const pacId = (_recModoDestinatario === 'pac' && selPacId) ? Number(selPacId) : null;

  try {
    const res = await API.post('recipes', {
      paciente_id: pacId, paciente_nombre: nombre, paciente_cedula: ci, telefono: tel,
      doctor_id: docId, medicamentos: meds || '(Solo indicaciones)', indicaciones: ind, fecha, imagen_data: dataRp, indicaciones_data: dataInd
    });
    if (res.ok) { toast('✓ Récipe guardado en expediente y Drive'); cargarHistorialRecipes(); }
  } catch(e) { toast('Error: ' + e.message); }
}

async function guardarModalRecipeSolo() {
  const docId = document.getElementById('recDoc')?.value || 'ac';
  const nombre = (document.getElementById('recPacNombre')?.value || '').trim();
  const ci = (document.getElementById('recPacCi')?.value || '').trim();
  const tel = (document.getElementById('recPacTel')?.value || '').trim();
  const meds = (document.getElementById('recMedicamentos')?.value || '').trim();
  const ind = (document.getElementById('recIndicaciones')?.value || '').trim();
  const fecha = document.getElementById('recFecha')?.value || new Date().toISOString().split('T')[0];

  if (!nombre) { toast('Ingresa el nombre del paciente'); return; }
  if (!meds && !ind) { toast('Escribe medicamentos o indicaciones'); return; }

  let dataRp = null, dataInd = null;
  if (meds) { const c = document.createElement('canvas'); renderDocumentoCanvas(c, docId, 'rp', nombre, ci, fecha, meds, ind); dataRp = c.toDataURL('image/png'); }
  if (ind) { const c = document.createElement('canvas'); renderDocumentoCanvas(c, docId, 'ind', nombre, ci, fecha, meds, ind); dataInd = c.toDataURL('image/png'); }

  try {
    const res = await API.post('recipes', {
      paciente_id: _recipePacienteActual ? _recipePacienteActual.id : null,
      visita_id: _recipeVisitaActual,
      paciente_nombre: nombre, paciente_cedula: ci, telefono: tel,
      doctor_id: docId, medicamentos: meds || '(Solo indicaciones)', indicaciones: ind, fecha, imagen_data: dataRp, indicaciones_data: dataInd
    });
    if (res.ok) { toast('✓ Récipe guardado'); closeM('mRecipe'); cargarHistorialRecipes(); }
  } catch(e) { toast('Error: ' + e.message); }
}

function solicitarConfirmacionEnvioWhatsApp(modo) {
  let docId, nombre, ci, tel, meds, ind, fecha, pacId, visId;
  if (modo === 'seccion') {
    docId = document.getElementById('secRecDoc')?.value || 'ac';
    nombre = (document.getElementById('secRecNombre')?.value || '').trim();
    ci = (document.getElementById('secRecCi')?.value || '').trim();
    tel = (document.getElementById('secRecTel')?.value || '').trim();
    meds = (document.getElementById('secRecMedicamentos')?.value || '').trim();
    ind = (document.getElementById('secRecIndicaciones')?.value || '').trim();
    fecha = document.getElementById('secRecFecha')?.value || new Date().toISOString().split('T')[0];
    const selPacId = document.getElementById('secRecPacSelect')?.value;
    pacId = (_recModoDestinatario === 'pac' && selPacId) ? Number(selPacId) : null;
    visId = null;
  } else {
    docId = document.getElementById('recDoc')?.value || 'ac';
    nombre = (document.getElementById('recPacNombre')?.value || '').trim();
    ci = (document.getElementById('recPacCi')?.value || '').trim();
    tel = (document.getElementById('recPacTel')?.value || '').trim();
    meds = (document.getElementById('recMedicamentos')?.value || '').trim();
    ind = (document.getElementById('recIndicaciones')?.value || '').trim();
    fecha = document.getElementById('recFecha')?.value || new Date().toISOString().split('T')[0];
    pacId = _recipePacienteActual ? _recipePacienteActual.id : null;
    visId = _recipeVisitaActual;
  }
  if (!nombre) { toast('Ingresa el nombre del paciente'); return; }
  if (!meds && !ind) { toast('Escribe medicamentos o indicaciones'); return; }
  if (!tel) { toast('Ingresa el número de WhatsApp'); return; }

  window._pendingRecipeWaContext = { modo, docId, nombre, ci, tel, meds, ind, fecha, pacId, visId };
  document.getElementById('recConfirmNombrePac').textContent = nombre + (ci ? ` (C.I: ${ci})` : '');
  document.getElementById('recConfirmDetalleDoc').textContent = `${getDoctoraRecipe().n} · Récipe e Indicaciones`;
  document.getElementById('recConfirmNumAlmacenado').textContent = tel;
  document.getElementById('recConfirmNumOtro').value = '';
  document.getElementById('radConfirmAlmacenado').checked = true;
  actualizarSeleccionDestinoWA();
  openM('mConfirmarEnvioRecipeWA');
}

function actualizarSeleccionDestinoWA() {
  const esOtro = document.getElementById('radConfirmOtro')?.checked;
  const lblAlm = document.getElementById('lblConfirmDestAlm');
  const lblOtro = document.getElementById('lblConfirmDestOtro');
  if (lblAlm) lblAlm.style.borderColor = esOtro ? 'var(--bd)' : 'var(--pri)';
  if (lblOtro) lblOtro.style.borderColor = esOtro ? 'var(--pri)' : 'var(--bd)';
}

function formatearTelefonoParaEnvio(tel) {
  let clean = String(tel || '').replace(/\D/g, '');
  if (clean.startsWith('0') && clean.length === 11) clean = '58' + clean.slice(1);
  else if (clean.length === 10 && clean.startsWith('4')) clean = '58' + clean;
  return clean;
}

async function ejecutarEnvioWhatsAppConfirmado() {
  const ctx = window._pendingRecipeWaContext;
  if (!ctx) return;
  const esOtro = document.getElementById('radConfirmOtro')?.checked;
  const targetTel = formatearTelefonoParaEnvio(esOtro ? document.getElementById('recConfirmNumOtro')?.value : ctx.tel);
  if (!targetTel || targetTel.length < 8) { toast('Número de WhatsApp inválido'); return; }

  if (ctx.esInforme && ctx.informeId) {
    try {
      const waResp = await API.post(`informes/${ctx.informeId}/enviar-wa`, { telefono: targetTel });
      if (waResp.ok) {
        toast(`✓ Informe médico PDF enviado por WhatsApp a +${targetTel}`);
        closeM('mConfirmarEnvioRecipeWA');
        if (typeof cargarHistorialInformes === 'function') cargarHistorialInformes();
      }
    } catch (e) { toast('Error: ' + e.message); }
    return;
  }

  let dataRp = null, dataInd = null;
  if (ctx.meds) { const c = document.createElement('canvas'); renderDocumentoCanvas(c, ctx.docId, 'rp', ctx.nombre, ctx.ci, ctx.fecha, ctx.meds, ctx.ind); dataRp = c.toDataURL('image/png'); }
  if (ctx.ind) { const c = document.createElement('canvas'); renderDocumentoCanvas(c, ctx.docId, 'ind', ctx.nombre, ctx.ci, ctx.fecha, ctx.meds, ctx.ind); dataInd = c.toDataURL('image/png'); }

  try {
    const saveResp = await API.post('recipes', {
      paciente_id: ctx.pacId, visita_id: ctx.visId, paciente_nombre: ctx.nombre, paciente_cedula: ctx.ci,
      telefono: targetTel, doctor_id: ctx.docId, medicamentos: ctx.meds || '(Solo indicaciones)', indicaciones: ctx.ind,
      fecha: ctx.fecha, imagen_data: dataRp, indicaciones_data: dataInd
    });
    const waResp = await API.post('recipes/enviar-wa', {
      recipe_id: saveResp.recipe_id, telefono: targetTel, imagen_data: dataRp, indicaciones_data: dataInd
    });
    if (waResp.ok) {
      toast(`✓ Récipe enviado por WhatsApp a +${targetTel}`);
      closeM('mConfirmarEnvioRecipeWA');
      if (ctx.modo === 'modal') closeM('mRecipe');
      cargarHistorialRecipes();
    }
  } catch(e) { toast('Error: ' + e.message); }
}

function descargarSeccionRecipeImagen() {
  const c = document.getElementById('secRecCanvas');
  if (!c) return;
  const nom = (document.getElementById('secRecNombre')?.value || 'Paciente').replace(/\s+/g, '_');
  const a = document.createElement('a');
  a.download = `Recipe_${_secRecVistaActiva}_${nom}.png`;
  a.href = c.toDataURL('image/png');
  a.click();
}

function descargarRecipeImagen() {
  const c = document.getElementById('recCanvas');
  if (!c) return;
  const nom = (document.getElementById('recPacNombre')?.value || 'Paciente').replace(/\s+/g, '_');
  const a = document.createElement('a');
  a.download = `Recipe_${_modalRecVistaActiva}_${nom}.png`;
  a.href = c.toDataURL('image/png');
  a.click();
}

function imprimirCanvasPair(docId, nombre, ci, fecha, meds, ind) {
  let htmlContent = '';
  if (meds && ind) {
    const cRp = document.createElement('canvas'), cInd = document.createElement('canvas');
    renderDocumentoCanvas(cRp, docId, 'rp', nombre, ci, fecha, meds, ind);
    renderDocumentoCanvas(cInd, docId, 'ind', nombre, ci, fecha, meds, ind);
    htmlContent = `<img src="${cRp.toDataURL('image/png')}" style="page-break-after:always;"><img src="${cInd.toDataURL('image/png')}">`;
  } else {
    const c = document.createElement('canvas');
    renderDocumentoCanvas(c, docId, meds ? 'rp' : 'ind', nombre, ci, fecha, meds, ind);
    htmlContent = `<img src="${c.toDataURL('image/png')}">`;
  }
  const win = window.open('', '_blank');
  win.document.write(`<!DOCTYPE html><html><head><title>Récipe — Dra. Ariagnes Corona</title><style>@page{size:auto;margin:6mm}body{margin:0;display:flex;flex-direction:column;align-items:center;background:#fff}img{max-width:100%;max-height:95vh;object-fit:contain;margin-bottom:20px}</style></head><body onload="window.print();window.close();">${htmlContent}</body></html>`);
  win.document.close();
}

function imprimirSeccionRecipe() {
  imprimirCanvasPair(
    document.getElementById('secRecDoc')?.value || 'ac',
    document.getElementById('secRecNombre')?.value || 'Paciente',
    document.getElementById('secRecCi')?.value || '',
    document.getElementById('secRecFecha')?.value || new Date().toISOString().split('T')[0],
    document.getElementById('secRecMedicamentos')?.value || '',
    document.getElementById('secRecIndicaciones')?.value || ''
  );
}
function imprimirRecipe() {
  imprimirCanvasPair(
    document.getElementById('recDoc')?.value || 'ac',
    document.getElementById('recPacNombre')?.value || 'Paciente',
    document.getElementById('recPacCi')?.value || '',
    document.getElementById('recFecha')?.value || new Date().toISOString().split('T')[0],
    document.getElementById('recMedicamentos')?.value || '',
    document.getElementById('recIndicaciones')?.value || ''
  );
}

function limpiarFormularioRecipe() {
  seleccionarModoDestinatario('pac');
  ['secRecPacSelect','secRecAgendaSelect','secRecNombre','secRecCi','secRecTel','secRecMedicamentos','secRecIndicaciones'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  if (document.getElementById('secRecFecha')) document.getElementById('secRecFecha').value = new Date().toISOString().split('T')[0];
  if (document.getElementById('secRecAlertaPsicotropico')) document.getElementById('secRecAlertaPsicotropico').style.display = 'none';
  _secRecVistaActiva = 'rp';
  actualizarPreviewSeccionRecipe();
}

async function cargarSeccionRecipes() {
  poblarSelectoresRecipe();
  const fechaInput = document.getElementById('secRecFecha');
  if (fechaInput && !fechaInput.value) fechaInput.value = new Date().toISOString().split('T')[0];
  actualizarPreviewSeccionRecipe();
  cargarHistorialRecipes('');
  if (typeof poblarSelectoresInforme === 'function') poblarSelectoresInforme();
  if (typeof _infSubvistaActiva !== 'undefined' && _infSubvistaActiva === 'informes' && typeof inicializarSeccionInformes === 'function') {
    inicializarSeccionInformes();
  }
}

async function cargarHistorialRecipes(fechaFiltro) {
  if (fechaFiltro !== undefined) _recHistorialFechaFiltro = fechaFiltro;
  const tbody = document.getElementById('secRecHistorialBody');
  try {
    const url = _recHistorialFechaFiltro ? ('recipes?fecha=' + encodeURIComponent(_recHistorialFechaFiltro)) : 'recipes';
    const res = await API.get(url);
    _recHistorialCache = res.recipes || [];
    renderTablaHistorialRecipes(_recHistorialCache);
  } catch(e) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:20px">Error al cargar historial</td></tr>';
  }
}

function filtrarHistorialHoy() {
  const hoyIso = new Date().toISOString().split('T')[0];
  if (document.getElementById('secRecHistFecha')) document.getElementById('secRecHistFecha').value = hoyIso;
  cargarHistorialRecipes(hoyIso);
}
function filtrarHistorialTodos() {
  if (document.getElementById('secRecHistFecha')) document.getElementById('secRecHistFecha').value = '';
  cargarHistorialRecipes('');
}

function renderTablaHistorialRecipes(lista) {
  const tbody = document.getElementById('secRecHistorialBody');
  if (!tbody) return;
  if (!lista || !lista.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text2)">No hay récipes emitidos aún</td></tr>';
    return;
  }
  tbody.innerHTML = lista.map(r => `<tr>
    <td><b>${escapeHtml(r.fecha || '')}</b></td>
    <td><b>${escapeHtml(r.pac_nombre_completo || r.paciente_nombre || 'Paciente')}</b></td>
    <td>${escapeHtml(r.pac_ci || r.paciente_cedula || '—')}</td>
    <td>${escapeHtml(r.pac_tel || r.telefono || '—')}</td>
    <td style="max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml((r.medicamentos||'').split('\n')[0])}</td>
    <td>${r.enviado_wa ? '<span class="tag t-green">✓ Enviado WA</span>' : '<span class="tag">Guardado</span>'}</td>
    <td><div style="display:flex;gap:6px">
      <button class="btn xs" onclick="verRecipeHistorial(${r.id})">👁️ Ver</button>
      <button class="btn xs pri" onclick="reenviarRecipeHistorial(${r.id})">📲 Enviar</button>
      <button class="btn xs" onclick="eliminarRecipeHistorial(${r.id})" style="color:#ef4444">🗑️</button>
    </div></td>
  </tr>`).join('');
}

function filtrarHistorialRecipes(q) {
  const query = (q || '').toLowerCase().trim();
  if (!query) return renderTablaHistorialRecipes(_recHistorialCache);
  renderTablaHistorialRecipes(_recHistorialCache.filter(r =>
    (r.pac_nombre_completo||'').toLowerCase().includes(query) ||
    (r.pac_ci||'').toLowerCase().includes(query) ||
    (r.medicamentos||'').toLowerCase().includes(query)
  ));
}

function verRecipeHistorial(id) {
  const r = _recHistorialCache.find(x => x.id === id);
  if (!r) return;
  _visorRecipeActual = r;
  _visorRecipeVistaActiva = r.medicamentos ? 'rp' : 'ind';
  document.getElementById('verRecModalTitulo').textContent = `${r.pac_nombre_completo || r.paciente_nombre}`;
  document.getElementById('verRecModalSubtitulo').textContent = `${getDoctoraRecipe().n} · ${formatearFechaRecipe(r.fecha)}`;
  cambiarVistaPreviaVisor(_visorRecipeVistaActiva);
  openM('mVerRecipeHistorial');
}
function cambiarVistaPreviaVisor(tipo) {
  _visorRecipeVistaActiva = tipo;
  const r = _visorRecipeActual; if (!r) return;
  const canvas = document.getElementById('verRecCanvas'); if (!canvas) return;
  renderDocumentoCanvas(canvas, r.doctor_id || 'ac', tipo, r.pac_nombre_completo || r.paciente_nombre, r.pac_ci || '', r.fecha, r.medicamentos || '', r.indicaciones || '');
}
function descargarDesdeVisor() {
  const c = document.getElementById('verRecCanvas'); if (!c || !_visorRecipeActual) return;
  const a = document.createElement('a');
  a.download = `Recipe_${_visorRecipeActual.id}.png`;
  a.href = c.toDataURL('image/png');
  a.click();
}
function imprimirDesdeVisor() {
  const r = _visorRecipeActual; if (!r) return;
  imprimirCanvasPair(r.doctor_id || 'ac', r.pac_nombre_completo || r.paciente_nombre, r.pac_ci || '', r.fecha, r.medicamentos || '', r.indicaciones || '');
}
function reenviarDesdeVisor() { const r = _visorRecipeActual; if (!r) return; closeM('mVerRecipeHistorial'); reenviarRecipeHistorial(r.id); }
async function eliminarRecipeHistorial(id) {
  if (!confirm('¿Eliminar este récipe del historial?')) return;
  await API.delete('recipes/' + id); toast('✓ Récipe eliminado'); cargarHistorialRecipes();
}
function reenviarRecipeHistorial(id) {
  const r = _recHistorialCache.find(x => x.id === id); if (!r) return;
  const tel = r.pac_tel || r.telefono || '';
  window._pendingRecipeWaContext = {
    modo: 'reenvio', docId: r.doctor_id || 'ac',
    nombre: r.pac_nombre_completo || r.paciente_nombre || 'Paciente',
    ci: r.pac_ci || r.paciente_cedula || '', tel, meds: r.medicamentos || '', ind: r.indicaciones || '',
    fecha: r.fecha || new Date().toISOString().split('T')[0], pacId: r.paciente_id || null, visId: r.visita_id || null
  };
  document.getElementById('recConfirmNombrePac').textContent = window._pendingRecipeWaContext.nombre;
  document.getElementById('recConfirmDetalleDoc').textContent = `${getDoctoraRecipe().n} · Récipe`;
  document.getElementById('recConfirmNumAlmacenado').textContent = tel || 'Sin número registrado';
  openM('mConfirmarEnvioRecipeWA');
}
