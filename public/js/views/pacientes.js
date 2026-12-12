(function () {
  "use strict";

function docInfo(id) {
  return (typeof getDocObj === 'function') ? getDocObj(id) : { n: 'Dra. Ariagnes Corona', s: 'Dra. Ariagnes Corona', c: '#7c6cff' };
}

function renderPacList(){
  const q = norm((document.getElementById("pSearch") ? document.getElementById("pSearch").value : "") || "");
  const ft = (document.getElementById("pTipo") ? document.getElementById("pTipo").value : "all");
  const rows = PAC.filter(p => {
    const okQ = !q || norm(p.n + " " + p.a).includes(q) || norm(p.a + " " + p.n).includes(q) || norm(p.ci || "").includes(q) || norm(p.tel || "").includes(q);
    return okQ && (ft === "all" || p.tipo === ft);
  });
  const countEl = document.getElementById("pacCount");
  if (countEl) countEl.textContent = rows.length + " de " + PAC.length + " pacientes";
  const bodyEl = document.getElementById("pacBody");
  if (bodyEl) {
    bodyEl.innerHTML = rows.map(p => {
      const uv = ultimaVisita(p.id);
      const dObj = docInfo(p.doc);
      return '<tr class="clk" onclick="openPacById(' + p.id + ')">'+
      '<td><div class="who"><span class="av">' + IN(p.id) + '</span><div><b>' + p.n + ' ' + p.a + '</b>'+
      (p.tipo === "Nuevo" ? ' <span class="tag t-orange">Nuevo</span>' : '')+
      (p.alerg && p.alerg !== "Ninguna conocida" && p.alerg !== "Ninguna" ? '<div class="muted" style="font-size:11px;color:var(--red)">⚠ ' + p.alerg + '</div>' : '') + '</div></div></td>'+
      '<td class="nw">' + (p.ci || '—') + '</td><td>' + edadCorta(p) + '</td><td class="nw">' + (p.tel || '—') + '</td>'+
      '<td><span class="tag" style="color:' + dObj.c + '">' + dObj.s + '</span></td>'+
      '<td class="nw">' + (uv ? fCorta(uv.f) : '<span class="muted">sin sesiones</span>') + '</td>'+
      '<td class="nw">' + visitas(p.id).length + '</td>'+
      '<td class="nw" style="display:flex;gap:5px;align-items:center;flex-wrap:wrap">'+
        '<button class="btn sm" onclick="event.stopPropagation();openPacById(' + p.id + ',\'his\')">📖 Historia</button> '+
        '<button class="btn sm" onclick="event.stopPropagation();openPacById(' + p.id + ',\'esc\')">📊 Escalas</button> '+
        '<button class="btn sm" onclick="event.stopPropagation();openPacById(' + p.id + ',\'dat\')">🪪 Ficha</button> '+
        '<button class="btn sm" onclick="event.stopPropagation();abrirDrive(' + p.id + ')">📂 Drive</button>'+
      '</td></tr>';
    }).join("") || '<tr><td colspan="8" class="muted" style="padding:26px;text-align:center">Ningún paciente coincide con la búsqueda</td></tr>';
  }
}

function backToList(){
  const pacDet = document.getElementById("pacDet");
  const pacList = document.getElementById("pacList");
  if (pacDet) pacDet.style.display = "none";
  if (pacList) pacList.style.display = "block";
  renderPacList();
}

function openPacById(id, tab){
  go("pac");
  openPac(id, tab || "his");
}

function openPac(id, tab){
  CUR = +id;
  SELVIS = 0;

  const pacListEl = document.getElementById("pacList");
  const pacDetEl = document.getElementById("pacDet");
  if (pacListEl) pacListEl.style.display = "none";
  if (pacDetEl) pacDetEl.style.display = "block";

  const p = P(CUR);
  if (!p) return;

  const vs = visitas(CUR);
  const uv = vs[0];
  const dObj = docInfo(p.doc);

  const hAv = document.getElementById("hAv"); if (hAv) hAv.textContent = IN(CUR);
  const hNm = document.getElementById("hNm"); if (hNm) hNm.textContent = (p.n || '') + " " + (p.a || '');
  const hMeta = document.getElementById("hMeta");
  if (hMeta) {
    hMeta.innerHTML = (p.ci || 'Sin CI') + " · " + edadTexto(p) + " · " + (p.tel || '—') + " · " + dObj.n +
      (p.alerg && p.alerg !== "Ninguna conocida" && p.alerg !== "Ninguna" ? ' · <span style="color:var(--red);font-weight:600">⚠ alérgico a ' + p.alerg + '</span>' : "");
  }

  const hResumen = document.getElementById("hResumen");
  if (hResumen) {
    hResumen.innerHTML = [
      ["Sesiones registradas", vs.length],
      ["Última consulta", uv ? fCorta(uv.f) + " · " + (uv.dx || uv.trat || 'Control') : "—"],
      ["Próximo control", uv && uv.prox ? fCorta(uv.prox) : "por definir"],
      ["Nivel de riesgo actual", uv ? (uv.nivel_riesgo || 'Bajo') : "Sin evaluar"],
      ["Medicación actual", p.medicacion_actual || 'Ninguna'],
      ["Saldo pendiente", "$" + vs.reduce((a, v) => a + ((v.costo || 0) - (v.abono || 0)), 0)]
    ].map(k => '<div class="card pad" style="box-shadow:none;background:var(--soft)"><div style="font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--text2);font-weight:650">' + k[0] + '</div><div style="font-size:13.5px;margin-top:3px">' + escapeHtml(String(k[1])) + '</div></div>').join("");
  }

  try { renderVisList(); } catch(e) {}
  try { renderEscalasPaciente(CUR); } catch(e) {}
  try { renderArchivos(); } catch(e) {}
  try { renderFicha(); } catch(e) {}

  tabPac(tab || "his");
}

function tabPac(t){
  document.querySelectorAll("#pacDet .tab").forEach(b => b.classList.toggle("on", b.dataset.p === t));
  document.querySelectorAll("#pacDet .pane").forEach(s => s.classList.toggle("on", s.id === "p-" + t));
  if (t === "his") renderVisList();
  if (t === "esc") renderEscalasPaciente(CUR);
  if (t === "dat") renderFicha();
  if (t === "arc") renderArchivos();
}

/* ---------------- ESCALAS PSICOMÉTRICAS (PHQ-9 & GAD-7) ---------------- */
const PHQ9_PREGUNTAS = [
  "1. Poco interés o placer en hacer cosas",
  "2. Se ha sentido decaído/a, deprimido/a o sin esperanzas",
  "3. Dificultad para quedarse o permanecer dormido/a, o dormir demasiado",
  "4. Se ha sentido cansado/a o con poca energía",
  "5. Sin apetito o ha comido en exceso",
  "6. Se ha sentido mal con usted mismo/a o que es un fracaso",
  "7. Dificultad para concentrarse en actividades",
  "8. Se ha movido/hablado lento o estado muy inquieto/a",
  "9. Pensamientos de que estaría mejor muerto/a o de hacerse daño"
];

const GAD7_PREGUNTAS = [
  "1. Sentirse nervioso/a, ansioso/a o muy alterado/a",
  "2. No poder parar o controlar la preocupación",
  "3. Preocuparse demasiado por diferentes cosas",
  "4. Dificultad para relajarse",
  "5. Estar tan inquieto/a que es difícil permanecer sentado/a",
  "6. Ponerse fácilmente molesto/a o irritable",
  "7. Sentir miedo como si algo terrible pudiera pasar"
];

function renderEscalasPaciente(pid) {
  const contPhq = document.getElementById('phq9Questions');
  if (contPhq && !contPhq.dataset.built) {
    contPhq.dataset.built = '1';
    contPhq.innerHTML = PHQ9_PREGUNTAS.map((q, idx) => `
      <div class="kv" style="padding:5px 0;gap:10px;align-items:center">
        <span style="font-size:12px">${q}</span>
        <select class="sel phq9-item" style="width:145px;font-size:11.5px" onchange="recalcularEscalasLive()">
          <option value="0">0 · Ningún día</option>
          <option value="1">1 · Varios días</option>
          <option value="2">2 · Más de la mitad</option>
          <option value="3">3 · Casi todos los días</option>
        </select>
      </div>
    `).join('');
  }
  const contGad = document.getElementById('gad7Questions');
  if (contGad && !contGad.dataset.built) {
    contGad.dataset.built = '1';
    contGad.innerHTML = GAD7_PREGUNTAS.map((q, idx) => `
      <div class="kv" style="padding:5px 0;gap:10px;align-items:center">
        <span style="font-size:12px">${q}</span>
        <select class="sel gad7-item" style="width:145px;font-size:11.5px" onchange="recalcularEscalasLive()">
          <option value="0">0 · Ningún día</option>
          <option value="1">1 · Varios días</option>
          <option value="2">2 · Más de la mitad</option>
          <option value="3">3 · Casi todos los días</option>
        </select>
      </div>
    `).join('');
  }
  recalcularEscalasLive();

  const histEl = document.getElementById('escalasHistorialList');
  if (!histEl) return;
  const rows = ESCALAS[pid] || [];
  if (!rows.length) {
    histEl.innerHTML = '<p class="hint">Sin evaluaciones psicométricas registradas aún para este paciente.</p>';
    return;
  }
  histEl.innerHTML = rows.map(r => {
    const color = /severa/i.test(r.severidad || '') ? 't-red' : (/moderad/i.test(r.severidad || '') ? 't-orange' : 't-green');
    return `<div class="kv" style="padding:8px 0;border-bottom:1px solid var(--bd)">
      <div><b>${r.escala}</b> · <span class="tag ${color}">${r.puntaje} pts (${r.severidad})</span>${r.observaciones ? `<div class="muted" style="font-size:11.5px;margin-top:2px">${escapeHtml(r.observaciones)}</div>` : ''}</div>
      <span class="muted">${fCorta(r.fecha)}</span>
    </div>`;
  }).join('');
}

function recalcularEscalasLive() {
  let phq = 0;
  document.querySelectorAll('.phq9-item').forEach(s => { phq += Number(s.value || 0); });
  const sevPhq = phq <= 4 ? 'Mínima' : (phq <= 9 ? 'Leve' : (phq <= 14 ? 'Moderada' : (phq <= 19 ? 'Moderadamente severa' : 'Severa')));
  const lblPhq = document.getElementById('phq9Resultado');
  if (lblPhq) lblPhq.textContent = `Puntaje: ${phq}/27 · Severidad: ${sevPhq}`;

  let gad = 0;
  document.querySelectorAll('.gad7-item').forEach(s => { gad += Number(s.value || 0); });
  const sevGad = gad <= 4 ? 'Mínima' : (gad <= 9 ? 'Leve' : (gad <= 14 ? 'Moderada' : 'Severa'));
  const lblGad = document.getElementById('gad7Resultado');
  if (lblGad) lblGad.textContent = `Puntaje: ${gad}/21 · Severidad: ${sevGad}`;
}

async function guardarEscalaPaciente(escala) {
  if (!CUR) return;
  const isPhq = escala === 'PHQ-9';
  const items = Array.from(document.querySelectorAll(isPhq ? '.phq9-item' : '.gad7-item')).map(s => Number(s.value || 0));
  const puntaje = items.reduce((a, b) => a + b, 0);
  const severidad = isPhq
    ? (puntaje <= 4 ? 'Mínima' : (puntaje <= 9 ? 'Leve' : (puntaje <= 14 ? 'Moderada' : (puntaje <= 19 ? 'Moderadamente severa' : 'Severa'))))
    : (puntaje <= 4 ? 'Mínima' : (puntaje <= 9 ? 'Leve' : (puntaje <= 14 ? 'Moderada' : 'Severa')));
  const obs = document.getElementById(isPhq ? 'phq9Obs' : 'gad7Obs')?.value.trim() || '';

  try {
    await API.post(`pacientes/${CUR}/escalas`, { escala, puntaje, severidad, respuestas: items, observaciones: obs });
    toast(`✅ Escala ${escala} guardada (${puntaje} pts · ${severidad})`);
    await syncDB();
    renderEscalasPaciente(CUR);
  } catch(e) { toast('Error: ' + e.message); }
}

/* ---------------- ARCHIVOS Y DRIVE ---------------- */
function renderArchivos(){ cargarBancoImagenes(CUR); }
async function cargarBancoImagenes(pId){
  const container = document.getElementById('bancoImagenesContent');
  const countBadge = document.getElementById('bancoImgCount');
  if (!container) return;
  try {
    const imagenes = await API.get(`pacientes/${pId}/imagenes`);
    if (countBadge) countBadge.textContent = `${imagenes.length} archivo(s)`;
    if (!imagenes.length) {
      container.innerHTML = `<div class="card pad" style="text-align:center;padding:30px">No hay informes, estudios o imágenes cargadas aún.</div>`;
      return;
    }
    container.innerHTML = `<div class="img-bank-grid">` + imagenes.map(img => `
      <div class="img-bank-card">
        <div class="img-bank-card-body">
          <span class="tag sm">${escapeHtml(img.tipo || 'Estudio')}</span>
          <div class="img-bank-desc">${escapeHtml(img.descripcion || img.nombre || 'Documento')}</div>
          <div class="img-bank-date">${fCorta(img.fecha)}</div>
        </div>
      </div>`).join('') + `</div>`;
  } catch(e) {}
}
function abrirBancoImagenes(pid){ CUR = pid || CUR; tabPac('arc'); }
function filtrarBancoImagenes(){}
function abrirModalCargarImagenDirecta(){ abrirModalAdjunto(); }

function autoCalcularEdadFicha() {
  const nac = document.getElementById('ficNacimiento')?.value;
  const span = document.getElementById('ficEdadCalculada');
  if (nac && span) {
    const e = calcularEdad(nac);
    span.textContent = e !== null ? `(${e} años)` : '';
  }
}

function renderFicha() {
  const p = P(CUR);
  if (!p) return;
  const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  setV('ficNombre', p.n);
  setV('ficApellido', p.a);
  setV('ficCedula', p.ci);
  setV('ficNacimiento', p.fecha_nacimiento);
  autoCalcularEdadFicha();
  setV('ficTelefono', p.tel);
  setV('ficCorreo', p.correo);
  setV('ficDireccion', p.direccion);
  setV('ficOcupacion', p.ocupacion);
  setV('ficDoc', p.doc || 'ac');
  setV('ficTipo', p.tipo || 'Recurrente');
  setV('ficMotivoIni', p.motivo_consulta_inicial);
  setV('ficNotas', p.notas_internas);
  setV('ficAlergias', p.alerg || 'Ninguna conocida');
  setV('ficEnfermedades', p.enfermedades_preexistentes || p.ant);
  setV('ficMedicacion', p.medicacion_actual);
  setV('ficHabitos', p.habitos);
  setV('ficAntPsiquiatricos', p.antecedentes_psiquiatricos);
  setV('ficAntFamiliares', p.antecedentes_familiares);
  setV('ficHistFarmacologica', p.historia_farmacologica);
  setV('ficRedApoyo', p.red_apoyo);
  setV('ficContactoEmergencia', p.contacto_emergencia);
}

async function guardarFicha() {
  const nac = document.getElementById('ficNacimiento')?.value || null;
  const payload = {
    nombre: document.getElementById('ficNombre')?.value.trim(),
    apellido: document.getElementById('ficApellido')?.value.trim(),
    cedula: document.getElementById('ficCedula')?.value.trim(),
    edad: nac ? calcularEdad(nac) : null,
    telefono: document.getElementById('ficTelefono')?.value.trim(),
    correo: document.getElementById('ficCorreo')?.value.trim(),
    direccion: document.getElementById('ficDireccion')?.value.trim(),
    ocupacion: document.getElementById('ficOcupacion')?.value.trim(),
    fecha_nacimiento: nac,
    doc_id: document.getElementById('ficDoc')?.value || 'ac',
    tipo: document.getElementById('ficTipo')?.value || 'Recurrente',
    motivo_consulta_inicial: document.getElementById('ficMotivoIni')?.value.trim(),
    notas_internas: document.getElementById('ficNotas')?.value.trim(),
    alergias: document.getElementById('ficAlergias')?.value.trim(),
    enfermedades_preexistentes: document.getElementById('ficEnfermedades')?.value.trim(),
    antecedentes: document.getElementById('ficAntPsiquiatricos')?.value.trim() || document.getElementById('ficEnfermedades')?.value.trim(),
    medicacion_actual: document.getElementById('ficMedicacion')?.value.trim(),
    habitos: document.getElementById('ficHabitos')?.value.trim(),
    antecedentes_psiquiatricos: document.getElementById('ficAntPsiquiatricos')?.value.trim(),
    antecedentes_familiares: document.getElementById('ficAntFamiliares')?.value.trim(),
    historia_farmacologica: document.getElementById('ficHistFarmacologica')?.value.trim(),
    red_apoyo: document.getElementById('ficRedApoyo')?.value.trim(),
    contacto_emergencia: document.getElementById('ficContactoEmergencia')?.value.trim()
  };
  try {
    await API.patch(`pacientes/${CUR}`, payload);
    toast('✅ Ficha psiquiátrica guardada');
    await syncDB();
    openPac(CUR, 'dat');
  } catch(e) { toast('❌ Error: ' + e.message); }
}

window.abrirModalNuevoPaciente = function() {
  ['pN','pA','pCi','pNac','pTel','pCorreo','pDir','pHab','pMotivoIni','pAntPsiq','pRedApoyo'].forEach(id => { const el=document.getElementById(id); if(el) el.value=''; });
  if (document.getElementById('pAlerg')) document.getElementById('pAlerg').value = 'Ninguna conocida';
  if (document.getElementById('pEnf')) document.getElementById('pEnf').value = 'Ninguna';
  if (document.getElementById('pMed')) document.getElementById('pMed').value = 'Ninguna';
  const chk = document.getElementById('mPac_CheckAgendar'); if (chk) chk.checked = false;
  const campos = document.getElementById('mPac_CamposCita'); if (campos) campos.style.display = 'none';
  openM('mPac');
};

window.toggleSeccionCitaPac = function() {
  const chk = document.getElementById('mPac_CheckAgendar');
  const campos = document.getElementById('mPac_CamposCita');
  if (!chk || !campos) return;
  campos.style.display = chk.checked ? 'flex' : 'none';
  if (chk.checked) {
    const inF = document.getElementById('mPac_F'); if (inF && !inF.value) inF.value = DIA;
    const selH = document.getElementById('mPac_H');
    if (selH) {
      let opts = ''; for (let h = 8; h <= 15; h++) { const hh = String(h).padStart(2,'0'); opts += `<option value="${hh}:00">${hh}:00</option>`; }
      selH.innerHTML = opts; selH.value = '08:00';
    }
    const selTrat = document.getElementById('mPac_Trat');
    if (selTrat && Array.isArray(TRAT)) selTrat.innerHTML = TRAT.map(t => `<option value="${t.id}">${t.n} (${t.m} min)</option>`).join('');
  }
};

window.abrirModalNuevoPacienteConCita = function(fecha, hora) {
  window.abrirModalNuevoPaciente();
  const chk = document.getElementById('mPac_CheckAgendar'); if (chk) chk.checked = true;
  window.toggleSeccionCitaPac();
  if (fecha && document.getElementById('mPac_F')) document.getElementById('mPac_F').value = fecha;
  if (hora && document.getElementById('mPac_H')) document.getElementById('mPac_H').value = hora;
};

async function addPac() {
  const n = document.getElementById('pN').value.trim();
  const a = document.getElementById('pA').value.trim();
  const ci = document.getElementById('pCi').value.trim();
  const tel = document.getElementById('pTel').value.trim();
  if (!n || !a) { toast("⚠️ Nombre y apellido son requeridos"); return; }
  if (!ci) { toast("⚠️ Cédula de identidad es requerida"); return; }
  if (!tel) { toast("⚠️ Teléfono WhatsApp es requerido"); return; }

  const nac = document.getElementById('pNac')?.value || null;
  const doc = document.getElementById('pDoc_new')?.value || docInfo('ac').id;

  try {
    const r = await API.post('pacientes', {
      nombre: n, apellido: a, cedula: ci, fecha_nacimiento: nac,
      edad: nac ? calcularEdad(nac) : null, telefono: tel,
      correo: document.getElementById('pCorreo')?.value.trim() || '',
      direccion: document.getElementById('pDir')?.value.trim() || '',
      doc_id: doc,
      alergias: document.getElementById('pAlerg')?.value.trim() || 'Ninguna conocida',
      enfermedades_preexistentes: document.getElementById('pEnf')?.value.trim() || 'Ninguna',
      medicacion_actual: document.getElementById('pMed')?.value.trim() || 'Ninguna',
      habitos: document.getElementById('pHab')?.value.trim() || 'Ninguno',
      motivo_consulta_inicial: document.getElementById('pMotivoIni')?.value.trim() || '',
      antecedentes_psiquiatricos: document.getElementById('pAntPsiq')?.value.trim() || 'Ninguno referido',
      red_apoyo: document.getElementById('pRedApoyo')?.value.trim() || ''
    });

    if (document.getElementById('mPac_CheckAgendar')?.checked) {
      await API.post('citas', {
        paciente_id: r.id,
        fecha: document.getElementById('mPac_F').value,
        hora: document.getElementById('mPac_H').value,
        doc_id: doc,
        tratamiento_id: document.getElementById('mPac_Trat').value,
        nota: document.getElementById('mPac_Nota')?.value.trim() || ''
      });
    }

    await syncDB();
    renderPacList(); renderHoy(); renderCal();
    if (typeof fillCitaSel === 'function') fillCitaSel();
    closeM('mPac');
    toast("✅ Paciente registrado correctamente");
    if (window._creandoParaVisita) {
      window._creandoParaVisita = false;
      go('vis'); fillCitaSel();
      const sel = document.getElementById("vCita");
      if (sel && r.id) { sel.value = "pac_" + r.id; cargarVisita(); }
    } else if (r.id) {
      openPacById(r.id, 'his');
    }
  } catch(e) { toast("Error: " + e.message); }
}

async function abrirDrive(pid){
  const pId = pid !== undefined ? pid : CUR;
  const p = P(pId);
  if (!p) return;
  if (p.drive_url) { window.open(p.drive_url, '_blank'); return; }
  try {
    const r = await API.post('pacientes/' + pId + '/drive', {});
    if (r.ok && r.url) { p.drive_url = r.url; window.open(r.url, '_blank'); }
    else toast('⚠️ ' + (r.error || 'Google Drive no conectado'));
  } catch(e) { toast('Error Drive: ' + e.message); }
}

window.verHistoriaGeneral = function(pid) {
  const pId = pid !== undefined ? pid : CUR;
  if (!pId) return;
  const tok = API.getToken() || '';
  window.open(`/api/pacientes/${pId}/historia-general?token=${encodeURIComponent(tok)}&t=${Date.now()}`, '_blank');
};
window.verHistoriaPDF = function(pid) {
  const pId = pid !== undefined ? pid : CUR;
  if (!pId) return;
  const tok = API.getToken() || '';
  window.open(`/api/pacientes/${pId}/historia-pdf?token=${encodeURIComponent(tok)}&t=${Date.now()}`, '_blank');
};
window.generarPDFHistoria = window.verHistoriaPDF;

Object.assign(window, {
  renderPacList, backToList, openPacById, openPac, tabPac,
  renderEscalasPaciente, recalcularEscalasLive, guardarEscalaPaciente,
  renderArchivos, cargarBancoImagenes, abrirBancoImagenes, filtrarBancoImagenes,
  abrirModalCargarImagenDirecta, autoCalcularEdadFicha, renderFicha, guardarFicha,
  addPac, abrirDrive
});
})();
