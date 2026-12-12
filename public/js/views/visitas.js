(function () {
  "use strict";

function docInfo(id) {
  return (typeof getDocObj === 'function') ? getDocObj(id) : { n: 'Dra. Ariagnes Corona', s: 'Dra. Ariagnes Corona', c: '#7c6cff' };
}

function verDocumentoVisita(vid) {
  const tok = (typeof API !== 'undefined' && API.getToken) ? (API.getToken() || '') : '';
  window.open(`/api/visitas/${vid}/documento?token=${encodeURIComponent(tok)}`, '_blank');
}

function renderVisList(){
  const vs = visitas(CUR);
  const countEl = document.getElementById("visCount");
  if (countEl) countEl.textContent = "· " + vs.length;
  const listEl = document.getElementById("visList");
  if (!listEl) return;

  if (!vs.length) {
    listEl.innerHTML = '<p class="hint" style="padding:16px;">Este paciente todavía no tiene sesiones registradas.</p>';
    const detEl = document.getElementById("visDet");
    if (detEl) detEl.innerHTML = '<p class="hint">Registra la primera consulta para iniciar la bitácora psiquiátrica.</p>';
    const vdT = document.getElementById("vdT");
    if (vdT) vdT.textContent = "Sin sesiones";
    const vdActions = document.getElementById("vdActions");
    if (vdActions) vdActions.innerHTML = "";
    return;
  }

  listEl.innerHTML = vs.map((v, i) => {
    const docObj = docInfo(v.doc);
    const debe = (v.costo || 0) - (v.abono || 0);
    const riesgoTag = /alto/i.test(v.nivel_riesgo || '') ? '<span class="tag t-red" style="font-size:10px">⚠ Riesgo Alto</span>'
      : (/moderado/i.test(v.nivel_riesgo || '') ? '<span class="tag t-orange" style="font-size:10px">Riesgo Mod.</span>' : '');
    return `<div class="vitem${i === SELVIS ? ' on' : ''}" onclick="openVis(${i})" style="cursor:pointer;">
      <div class="vd">📅 ${fCorta(v.f)} ${v.h ? '· ' + v.h : ''}</div>
      <div class="vt" style="font-weight:700;">${v.trat || 'Consulta Psiquiátrica'}</div>
      <div class="muted" style="font-size:11.5px;margin-top:3px;color:${docObj.c}">${docObj.n} · ${v.dur || 45} min</div>
      <div style="display:flex;gap:5px;margin-top:6px;flex-wrap:wrap">
        ${riesgoTag}
        ${v.escalas_resumen ? `<span class="tag" style="font-size:10px">📊 ${escapeHtml(v.escalas_resumen)}</span>` : ''}
        ${debe > 0 ? `<span class="tag t-red" style="font-size:10px">Debe $${debe}</span>` : `<span class="tag t-green" style="font-size:10px">Pagado</span>`}
      </div>
    </div>`;
  }).join('');

  openVis(SELVIS);
}

function openVis(i){
  SELVIS = i;
  const vs = visitas(CUR);
  const v = vs[i];
  if (!v) return;
  document.querySelectorAll("#visList .vitem").forEach((e, k) => e.classList.toggle("on", k === i));

  const vdT = document.getElementById("vdT");
  if (vdT) vdT.textContent = `📅 ${fLarga(v.f)} ${v.h ? '· ' + v.h : ''}`;
  const docObj = docInfo(v.doc);

  const vdActions = document.getElementById("vdActions");
  if (vdActions) {
    vdActions.innerHTML = `
      <span class="tag" style="color:${docObj.c};background:rgba(255,255,255,0.06);padding:3px 10px;font-weight:650;">${docObj.n}</span>
      ${v.id ? `<button class="btn sm pri" onclick="verDocumentoVisita(${v.id})">📄 Ver Bitácora PDF/HTML</button>` : ''}
      <button class="btn sm" onclick="abrirModalRecipe(CUR, ${v.id || 'null'})">💊 Emitir Récipe</button>
      <button class="btn sm" onclick="abrirInformeDesdePaciente(CUR, ${v.id || 'null'})">📄 Informe Médico</button>
      <button class="btn sm" onclick="abrirDrive(CUR)">📂 Drive</button>
    `;
  }

  const blk = (t, c) => `<div class="blk"><div class="sect" style="margin:0 0 6px">${t}</div>${c}</div>`;
  const em = v.examen_mental || {};
  const emCampos = [
    ['Apariencia/Actitud', em.apariencia],
    ['Conciencia/Orientación', em.conciencia],
    ['Ánimo/Afecto', em.afecto],
    ['Pensamiento', em.pensamiento],
    ['Sensopercepción', em.sensopercepcion],
    ['Cognición', em.cognicion],
    ['Juicio/Insight', em.juicio],
    ['Sueño/Apetito', em.sueno_apetito]
  ].filter(x => x[1] && String(x[1]).trim());

  const emHtml = emCampos.length
    ? `<div class="row2" style="gap:8px">${emCampos.map(([k,val]) => `<div class="kv"><span>${k}</span><span style="text-align:right">${escapeHtml(val)}</span></div>`).join('')}</div>`
    : '<p class="hint" style="margin:4px 0">Sin detalle de examen mental registrado.</p>';

  const detEl = document.getElementById("visDet");
  if (detEl) {
    detEl.innerHTML = `
      <div class="row3" style="margin-bottom:8px">
        <div class="kv"><span>Hora</span><span>${v.h || '—'} a ${addMin(v.h || '08:00', v.dur || 45)}</span></div>
        <div class="kv"><span>Nivel de Riesgo</span><span><b>${escapeHtml(v.nivel_riesgo || 'Bajo / Sin riesgo')}</b></span></div>
        <div class="kv"><span>Tipo</span><span>${escapeHtml(v.trat || 'Consulta')}</span></div>
      </div>
      ${v.motivo ? blk("Motivo de consulta", `<p style="font-size:13px;line-height:1.65;margin:4px 0;">${escapeHtml(v.motivo)}</p>`) : ''}
      ${v.dx ? blk("Impresión diagnóstica (CIE-10 / DSM-5)", `<p style="font-size:13px;line-height:1.65;color:var(--pri);font-weight:600;margin:4px 0;">${escapeHtml(v.dx)}</p>`) : ''}
      ${blk("Examen del Estado Mental (MSE)", emHtml)}
      ${v.bit ? blk("Bitácora de atención psiquiátrica", `<div class="bitacora" style="background:rgba(0,0,0,0.2);padding:10px 12px;border-radius:8px;line-height:1.55;border-left:3px solid var(--pri);white-space:pre-wrap;">${escapeHtml(v.bit)}</div>`) : ''}
      ${v.plan_terapeutico ? blk("Plan terapéutico y psicofarmacología", `<div class="bitacora" style="background:rgba(124,108,255,0.08);padding:9px 12px;border-radius:8px;line-height:1.5;white-space:pre-wrap;">${escapeHtml(v.plan_terapeutico)}</div>`) : ''}
      ${v.ind ? blk("Indicaciones al paciente", `<div class="bitacora" style="color:#a78bfa;background:rgba(167,139,250,0.08);padding:8px 12px;border-radius:8px;white-space:pre-wrap;">💊 ${escapeHtml(v.ind)}</div>`) : ''}
      ${v.escalas_resumen ? blk("Escalas Psicométricas", `<p style="font-size:13px;margin:4px 0;">📊 <b>${escapeHtml(v.escalas_resumen)}</b></p>`) : ''}
      <div class="row3" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--bd);">
        <div class="kv"><span>Próximo control</span><span>${v.prox ? fCorta(v.prox) : "Por definir"}</span></div>
        <div class="kv"><span>Costo sesión</span><span>$${v.costo || 0}</span></div>
        <div class="kv"><span>Abonado</span><span><b style="color:var(--green)">$${v.abono || 0}</b></span></div>
      </div>
    `;
  }
}

function llenarMseConservado() {
  const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setV('mseApariencia', 'Adecuada presentación e higiene, colaborador/a, contacto visual conservado');
  setV('mseConciencia', 'Vigil, lúcido/a, orientado/a en tiempo, espacio y persona');
  setV('mseAfecto', 'Eutímico / reactivo, congruente con el discurso');
  setV('msePensamiento', 'Curso coherente, lógico, sin ideas delirantes ni obsesivas');
  setV('mseSensopercepcion', 'Sin alteraciones sensoperceptivas (niega alucinaciones)');
  setV('mseCognicion', 'Atención y memoria conservadas');
  setV('mseJuicio', 'Juicio de realidad conservado, adecuado insight');
  setV('mseSueno', 'Sueño y apetito conservados');
  toast('✓ Examen Mental base prellenado (ajusta los hallazgos específicos)');
}

function resetVisita() {
  VCITA = null;
  const selCita = document.getElementById("vCita");
  if (selCita) selCita.value = "";
  const estadoEl = document.getElementById("vEstado");
  if (estadoEl) estadoEl.textContent = "Sin iniciar";
  ['vMotivo','vDx','vBit','vPlan','vInd','vProx','vPhq9Score','vGad7Score','mseApariencia','mseConciencia','mseAfecto','msePensamiento','mseSensopercepcion','mseCognicion','mseJuicio','mseSueno'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = "";
  });
  if (document.getElementById("vRiesgo")) document.getElementById("vRiesgo").value = "Bajo / Sin riesgo";
  if (document.getElementById("vCosto")) document.getElementById("vCosto").value = CLINICA_INFO.costo_consulta || "40";
  if (document.getElementById("vAbono")) document.getElementById("vAbono").value = CLINICA_INFO.costo_consulta || "40";
  VPROC = [];
  VADJ = [];
  renderVAdj();
}

function fillCitaSel(){
  const sel = document.getElementById("vCita");
  if (!sel) return;
  const cs = citasDe(DIA);
  let html = '<option value="">-- Seleccionar paciente o consulta del día --</option>';

  if (cs.length > 0) {
    html += `<optgroup label="📅 CITAS PROGRAMADAS PARA HOY (${cs.length})">`;
    cs.forEach(c => {
      const p = P(c.p), t = T(c.t);
      html += `<option value="cita_${c.id}">${c.h} · ${p ? p.n + ' ' + p.a : 'Paciente'} · ${t ? t.n : 'Consulta'}</option>`;
    });
    html += `</optgroup>`;
  }

  const pacSorted = PAC.slice().sort((a, b) => (((a.a||'')+' '+(a.n||'')).toLowerCase()).localeCompare(((b.a||'')+' '+(b.n||'')).toLowerCase()));
  if (pacSorted.length > 0) {
    html += `<optgroup label="👥 TODOS LOS PACIENTES (${pacSorted.length})">`;
    pacSorted.forEach(p => {
      html += `<option value="pac_${p.id}">${p.a ? p.a + ', ' : ''}${p.n} (${p.ci || p.tel || 'Sin CI'})</option>`;
    });
    html += `</optgroup>`;
  }

  html += `<optgroup label="⚡ ATENCIÓN DIRECTA"><option value="nuevo_directo">➕ Registrar y atender paciente nuevo</option></optgroup>`;
  sel.innerHTML = html;
}

function cargarVisita(){
  const sel = document.getElementById("vCita");
  const selVal = sel ? sel.value : "";
  if (!selVal) { resetVisita(); return; }

  if (selVal === 'nuevo_directo') {
    VCITA = null; CUR = null; window._creandoParaVisita = true;
    if (typeof abrirModalNuevoPaciente === 'function') abrirModalNuevoPaciente();
    return;
  }

  if (selVal.startsWith("cita_")) {
    const citaId = +selVal.replace("cita_", "");
    VCITA = citaId;
    const c = C(citaId);
    if (!c) { resetVisita(); return; }
    const p = P(c.p), t = T(c.t);
    CUR = p ? p.id : null;
    document.getElementById("vEstado").textContent = "📅 Cita de hoy (" + c.h + ") · " + (p ? p.n + " " + p.a : "Paciente");
    document.getElementById("vMotivo").value = (t ? t.n : "Consulta Psiquiátrica") + (c.nota ? " · " + c.nota : "");
    if (document.getElementById("vCosto")) document.getElementById("vCosto").value = t ? t.p : (CLINICA_INFO.costo_consulta || 40);
    if (document.getElementById("vAbono")) document.getElementById("vAbono").value = t ? t.p : (CLINICA_INFO.costo_consulta || 40);
    VADJ = [];
    renderVAdj();
    if (p) toast("Cargado expediente de " + p.n + " " + p.a);
    return;
  }

  if (selVal.startsWith("pac_")) {
    const pacId = +selVal.replace("pac_", "");
    VCITA = null;
    const p = P(pacId);
    if (!p) { resetVisita(); return; }
    CUR = p.id;
    document.getElementById("vEstado").textContent = "👤 Paciente: " + p.n + " " + p.a + (p.ci ? " (" + p.ci + ")" : "");
    document.getElementById("vMotivo").value = "Consulta de control psiquiátrico";
    if (document.getElementById("vCosto")) document.getElementById("vCosto").value = CLINICA_INFO.costo_consulta || 40;
    if (document.getElementById("vAbono")) document.getElementById("vAbono").value = CLINICA_INFO.costo_consulta || 40;
    VADJ = [];
    renderVAdj();
    toast("Cargado expediente de " + p.n + " " + p.a);
  }
}

let _adjTempData = null;
function abrirModalAdjunto() {
  _adjTempData = null;
  if (document.getElementById("adjDesc")) document.getElementById("adjDesc").value = "";
  if (document.getElementById("adjFileInput")) document.getElementById("adjFileInput").value = "";
  if (document.getElementById("adjPreviewBox")) document.getElementById("adjPreviewBox").style.display = "none";
  openM('mAdjunto');
}
function previsualizarAdjunto(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];
  const reader = new FileReader();
  reader.onload = e => {
    _adjTempData = { name: file.name, type: file.type, size: file.size, data: e.target.result };
    const box = document.getElementById("adjPreviewBox"), img = document.getElementById("adjPreviewImg"), nm = document.getElementById("adjPreviewName");
    if (box && img) { img.src = _adjTempData.data; img.style.display = file.type.startsWith('image/') ? 'block' : 'none'; box.style.display = 'block'; }
    if (nm) nm.textContent = `${file.name} (${(file.size/1024).toFixed(1)} KB)`;
  };
  reader.readAsDataURL(file);
}
function confirmarGuardarAdjunto() {
  if (!_adjTempData) { toast("⚠️ Selecciona un archivo primero"); return; }
  const tipo = document.getElementById("adjTipo")?.value || "Informe / Estudio";
  const desc = document.getElementById("adjDesc")?.value.trim() || tipo;
  VADJ.push({ n: _adjTempData.name, t: desc, descripcion: desc, tipo, k: _adjTempData.type.startsWith('image/') ? 'img' : 'doc', url: _adjTempData.data, data: _adjTempData.data, base64: _adjTempData.data, fecha: getFechaVenezuela() });
  renderVAdj(); closeM('mAdjunto');
}
function renderVAdj(){
  const nEl = document.getElementById("vAdjN"); if (nEl) nEl.textContent = VADJ.length + " archivo(s)";
  const listEl = document.getElementById("vAdjList"); if (!listEl) return;
  if (!VADJ.length) { listEl.innerHTML = '<p class="hint" style="text-align:center;padding:10px 0;">Sin informes o estudios adjuntos.</p>'; return; }
  listEl.innerHTML = VADJ.map((a,i) => `<div class="fchip" style="justify-content:space-between;margin-bottom:6px"><span>📄 <b>${escapeHtml(a.descripcion || a.n)}</b></span><button class="btn xs" onclick="VADJ.splice(${i},1);renderVAdj()">✕</button></div>`).join('');
}

function severidadPHQ9(p) {
  if (p <= 4) return 'Mínima';
  if (p <= 9) return 'Leve';
  if (p <= 14) return 'Moderada';
  if (p <= 19) return 'Moderadamente severa';
  return 'Severa';
}
function severidadGAD7(p) {
  if (p <= 4) return 'Mínima';
  if (p <= 9) return 'Leve';
  if (p <= 14) return 'Moderada';
  return 'Severa';
}

async function guardarVisita(){
  if (!CUR) { toast("⚠️ Selecciona un paciente arriba antes de guardar"); return; }
  const bit = document.getElementById("vBit")?.value.trim();
  if (!bit) {
    toast("La bitácora de atención es obligatoria");
    document.getElementById("vBit")?.focus();
    return;
  }

  const c = VCITA ? C(VCITA) : null;
  const examen_mental = {
    apariencia: document.getElementById('mseApariencia')?.value.trim() || '',
    conciencia: document.getElementById('mseConciencia')?.value.trim() || '',
    afecto: document.getElementById('mseAfecto')?.value.trim() || '',
    pensamiento: document.getElementById('msePensamiento')?.value.trim() || '',
    sensopercepcion: document.getElementById('mseSensopercepcion')?.value.trim() || '',
    cognicion: document.getElementById('mseCognicion')?.value.trim() || '',
    juicio: document.getElementById('mseJuicio')?.value.trim() || '',
    sueno_apetito: document.getElementById('mseSueno')?.value.trim() || ''
  };

  const phqRaw = document.getElementById('vPhq9Score')?.value;
  const gadRaw = document.getElementById('vGad7Score')?.value;
  const escalas = [];
  const resumenParts = [];
  if (phqRaw !== '' && phqRaw !== undefined && !isNaN(Number(phqRaw))) {
    const pts = Math.max(0, Math.min(27, Number(phqRaw)));
    const sev = severidadPHQ9(pts);
    escalas.push({ escala: 'PHQ-9', puntaje: pts, severidad: sev });
    resumenParts.push(`PHQ-9: ${pts}/27 (${sev})`);
  }
  if (gadRaw !== '' && gadRaw !== undefined && !isNaN(Number(gadRaw))) {
    const pts = Math.max(0, Math.min(21, Number(gadRaw)));
    const sev = severidadGAD7(pts);
    escalas.push({ escala: 'GAD-7', puntaje: pts, severidad: sev });
    resumenParts.push(`GAD-7: ${pts}/21 (${sev})`);
  }

  const payload = {
    paciente_id: CUR,
    cita_id: VCITA || null,
    fecha: c ? c.f : getFechaVenezuela(),
    hora: c ? c.h : hora(),
    doc_id: document.getElementById("vDoc")?.value || getDocObj('ac').id,
    tratamiento: c ? T(c.t).n : (document.getElementById("vMotivo")?.value || 'Consulta Psiquiátrica'),
    duracion: c ? T(c.t).m : 45,
    motivo: document.getElementById("vMotivo")?.value.trim() || 'Consulta Psiquiátrica',
    diagnostico: document.getElementById("vDx")?.value.trim() || 'Evaluación psiquiátrica',
    bitacora: bit,
    plan_terapeutico: document.getElementById("vPlan")?.value.trim() || '',
    indicaciones: document.getElementById("vInd")?.value.trim() || '',
    nivel_riesgo: document.getElementById("vRiesgo")?.value || 'Bajo / Sin riesgo',
    escalas_resumen: resumenParts.join(' · '),
    escalas,
    examen_mental,
    costo: Number(document.getElementById("vCosto")?.value || 0),
    abono: Number(document.getElementById("vAbono")?.value || 0),
    prox_control: document.getElementById("vProx")?.value || '',
    adjuntos: VADJ.slice()
  };

  try {
    toast("Guardando bitácora psiquiátrica...");
    const res = await API.post('visitas', payload);
    if (res && res.id) window._ultimaVisitaId = res.id;

    if (document.getElementById("vWa")?.checked) {
      const p = P(CUR);
      if (p?.tel) {
        const msg = `Hola ${p.n}, gracias por asistir hoy a tu consulta con la Dra. Ariagnes Corona. ${payload.indicaciones ? '\n\nIndicaciones:\n' + payload.indicaciones : 'Cualquier duda puedes escribirnos por este medio.'}`;
        API.post('whatsapp/send', { telefono: p.tel, texto: msg, paciente_id: p.id }).catch(() => {});
      }
    }

    toast("✅ Bitácora e historia clínica guardadas");
    await syncDB();
    renderHoy();
    renderCal();
    openPacById(CUR, "his");
  } catch(e) {
    toast("Error guardando visita: " + e.message);
  }
}

function nuevaVisita(pid){
  go("vis");
  fillCitaSel();
  const c = citasDe(DIA).find(x => x.p === +pid);
  const sel = document.getElementById("vCita");
  if (sel) sel.value = c ? ("cita_" + c.id) : ("pac_" + pid);
  cargarVisita();
}

Object.assign(window, {
  verDocumentoVisita, renderVisList, openVis, resetVisita, fillCitaSel,
  cargarVisita, llenarMseConservado, abrirModalAdjunto, previsualizarAdjunto,
  confirmarGuardarAdjunto, renderVAdj, guardarVisita, nuevaVisita
});
})();
