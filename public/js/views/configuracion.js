function generarResumenHorarioBotLocal() {
  return 'Lunes 2:00 PM a 5:00 PM · Miércoles 2:00 PM a 5:00 PM · Jueves 9:00 AM a 1:00 PM';
}

async function renderCfg(){
  try {
    const cfg = await API.get('config');
    if (cfg.system_prompt && document.getElementById('cfgPrompt')) document.getElementById('cfgPrompt').value = cfg.system_prompt;
    const modelo = cfg.groq_model || 'openai/gpt-oss-120b';
    const sel = document.getElementById('cfgGeminiModel');
    if (sel) {
      if (!sel.querySelector(`option[value="${modelo}"]`)) {
        const opt = document.createElement('option'); opt.value = modelo; opt.textContent = modelo; sel.appendChild(opt);
      }
      sel.value = modelo;
    }
    if (cfg.gemini_temp && document.getElementById('cfgTemp')) document.getElementById('cfgTemp').value = cfg.gemini_temp;
    if (cfg.gemini_max_tokens && document.getElementById('cfgMaxTokens')) document.getElementById('cfgMaxTokens').value = cfg.gemini_max_tokens;
    if (cfg.clinic_wa && document.getElementById('cfgClinicWa')) document.getElementById('cfgClinicWa').value = cfg.clinic_wa;
    if (document.getElementById('cfgSecretariaWa')) document.getElementById('cfgSecretariaWa').value = cfg.secretaria_wa || '';
    if (cfg.pause_min && document.getElementById('cfgPauseMin')) document.getElementById('cfgPauseMin').value = cfg.pause_min;
    if (cfg.tpl_24h && document.getElementById('cfgTpl24h')) document.getElementById('cfgTpl24h').value = cfg.tpl_24h;
    if (cfg.tpl_2h && document.getElementById('cfgTpl2h')) document.getElementById('cfgTpl2h').value = cfg.tpl_2h;
    if (cfg.tpl_off && document.getElementById('cfgTplOff')) document.getElementById('cfgTplOff').value = cfg.tpl_off;

    const setV = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.value = val; };
    setV('cfgClinicaNombre', cfg.clinica_nombre);
    setV('cfgClinicaSubtitulo', cfg.clinica_subtitulo);
    setV('cfgClinicaCiudad', cfg.clinica_ciudad);
    setV('cfgClinicaMoneda', cfg.clinica_moneda || '$');
    setV('cfgClinicaDireccion', cfg.clinica_direccion);
    setV('cfgClinicaTelefono', cfg.clinica_telefono);
    setV('cfgCostoConsulta', cfg.costo_consulta || '40');
    setV('cfgHorarioTexto', cfg.horario_texto || cfg.horario_bot_resumen || generarResumenHorarioBotLocal());
    setV('cfgFreellmapiUrl', cfg.freellmapi_url || 'http://127.0.0.1:3001/v1');
    if (cfg.groq_key && document.getElementById('cfgGroqKey')) document.getElementById('cfgGroqKey').value = '****';
    if (cfg.freellmapi_key && document.getElementById('cfgFreellmapiKey')) document.getElementById('cfgFreellmapiKey').value = '****';
    if (cfg.mensaje_bienvenida_plantilla && document.getElementById('cfgBienvenidaPlantilla')) {
      document.getElementById('cfgBienvenidaPlantilla').value = cfg.mensaje_bienvenida_plantilla;
    }

    if (typeof window.renderTablaDoctoresConfig === 'function') window.renderTablaDoctoresConfig();
    if (typeof window.cargarFaqConfig === 'function') window.cargarFaqConfig();
    if (typeof window.checkWaStatus === 'function') window.checkWaStatus(false);
    if (typeof window.checkDbStatus === 'function') window.checkDbStatus();

    const st = await API.get('agente_ia/status');
    if (typeof window.actualizarBotToggleUI === 'function') window.actualizarBotToggleUI(st.enabled);
    if (typeof window.actualizarAutoValidacionUI === 'function') window.actualizarAutoValidacionUI(st.autoValidacionActiva !== false, st.ultimaValidacion, st.ultimoGanador);
    const wa = await API.get('whatsapp/status').catch(() => ({ ok: false }));
    const dot = document.getElementById('groqStatusDot');
    const con = document.getElementById('cfgAgenteIaContainer');
    const evoText = wa.ok ? '<span style="color:#00e676;font-weight:600">✓ WhatsApp conectado</span>' : '<span style="color:#f59e0b;font-weight:600">WhatsApp pendiente de QR</span>';

    if (st.ok && st.enabled) {
      const hasErr = !!st.ultimoError;
      if (dot) dot.innerHTML = hasErr
        ? `<span style="color:#f59e0b;font-weight:600">⚠️ Revisar llaves (${(st.proveedores || []).join(' + ')})</span>`
        : `<span style="color:#00e676;font-weight:600">✓ ${(st.proveedores || []).join(' + ')}</span>`;
      if (con) con.innerHTML = `<span class="dot" style="background:${hasErr ? '#f59e0b' : '#00e676'}"></span><span style="color:${hasErr ? '#f59e0b' : '#00e676'};font-weight:600">${escapeHtml(st.status || 'Operativo')}</span> · ${evoText}`;
    } else if (!st.enabled) {
      if (dot) dot.innerHTML = '<span style="color:#f87171;font-weight:600">⏸️ Bot apagado (OFF)</span>';
      if (con) con.innerHTML = `<span class="dot" style="background:#f87171"></span><span style="color:#f87171;font-weight:600">Bot apagado manualmente (OFF)</span> · ${evoText}`;
    } else {
      if (dot) dot.innerHTML = '<span style="color:#f59e0b;font-weight:600">FAQ sin IA activo</span>';
      if (con) con.innerHTML = `<span class="dot" style="background:#f59e0b"></span><span>${escapeHtml(st.status || 'Sin API Key')}</span> · ${evoText}`;
    }
  } catch(e) { console.error("Error cargando configuración:", e); }
}

window.guardarTodaLaConfig = async function(opts = {}) {
  const groqKeyVal       = document.getElementById('cfgGroqKey')?.value?.trim() || '';
  const freellmapiUrlVal = document.getElementById('cfgFreellmapiUrl')?.value?.trim() || 'http://127.0.0.1:3001/v1';
  const freellmapiKeyVal = document.getElementById('cfgFreellmapiKey')?.value?.trim() || '';

  const payload = {
    system_prompt: document.getElementById('cfgPrompt')?.value || '',
    groq_model: document.getElementById('cfgGeminiModel')?.value || 'openai/gpt-oss-120b',
    gemini_temp: document.getElementById('cfgTemp')?.value || '0.3',
    gemini_max_tokens: document.getElementById('cfgMaxTokens')?.value || '450',
    clinic_wa: document.getElementById('cfgClinicWa')?.value || '',
    secretaria_wa: document.getElementById('cfgSecretariaWa')?.value?.trim() || '',
    pause_min: document.getElementById('cfgPauseMin')?.value || '60',
    tpl_24h: document.getElementById('cfgTpl24h')?.value || '',
    tpl_2h: document.getElementById('cfgTpl2h')?.value || '',
    tpl_off: document.getElementById('cfgTplOff')?.value || '',
    bot_restringir_horario: 'false',
    freellmapi_url: freellmapiUrlVal,
    clinica_nombre: document.getElementById('cfgClinicaNombre')?.value?.trim() || '',
    clinica_subtitulo: document.getElementById('cfgClinicaSubtitulo')?.value?.trim() || '',
    clinica_ciudad: document.getElementById('cfgClinicaCiudad')?.value?.trim() || '',
    clinica_moneda: document.getElementById('cfgClinicaMoneda')?.value?.trim() || '$',
    clinica_direccion: document.getElementById('cfgClinicaDireccion')?.value?.trim() || '',
    clinica_telefono: document.getElementById('cfgClinicaTelefono')?.value?.trim() || '',
    costo_consulta: document.getElementById('cfgCostoConsulta')?.value?.trim() || '40',
    horario_texto: document.getElementById('cfgHorarioTexto')?.value?.trim() || generarResumenHorarioBotLocal(),
    mensaje_bienvenida_plantilla: document.getElementById('cfgBienvenidaPlantilla')?.value || ''
  };

  if (groqKeyVal && !groqKeyVal.includes('*') && groqKeyVal.length >= 15) payload.groq_key = groqKeyVal;
  if (freellmapiKeyVal && !freellmapiKeyVal.includes('*') && freellmapiKeyVal.length >= 8) payload.freellmapi_key = freellmapiKeyVal;

  try {
    await API.post('config', payload);
    if (!opts.skipSync) await syncDB();
    if (!opts.skipRender) {
      if (typeof window.cargarPreviewBienvenida === 'function') window.cargarPreviewBienvenida(false);
      await renderCfg();
    }
    if (!opts.silent) toast("✅ Configuración y llaves guardadas correctamente");
  } catch(e) {
    if (!opts.silent) toast("❌ Error guardando configuración: " + e.message);
  }
};

/* ==============================================================================
   MOTOR DE RESPUESTAS AUTOMÁTICAS (FAQ SIN IA)
   ============================================================================== */
let _cacheFaqConfig = [];

let _bienvenidaMeta = { plantillaDefault: '', bloqueOpciones: '', variables: {} };

window.actualizarVistaPreviaBienvenidaLocal = function() {
  const ta = document.getElementById('cfgBienvenidaPlantilla');
  const pre = document.getElementById('faqBienvenidaPreview');
  if (!ta || !pre) return;
  let txt = String(ta.value || '');
  const vars = {
    ...(_bienvenidaMeta.variables || {}),
    clinica_nombre: document.getElementById('cfgClinicaNombre')?.value?.trim() || _bienvenidaMeta.variables?.clinica_nombre || 'Gestión de Consultas Psiquiátricas',
    clinica_direccion: document.getElementById('cfgClinicaDireccion')?.value?.trim() || _bienvenidaMeta.variables?.clinica_direccion || '',
    clinica_ciudad: document.getElementById('cfgClinicaCiudad')?.value?.trim() || _bienvenidaMeta.variables?.clinica_ciudad || '',
    moneda: document.getElementById('cfgClinicaMoneda')?.value?.trim() || _bienvenidaMeta.variables?.moneda || '$',
    costo_consulta: document.getElementById('cfgCostoConsulta')?.value?.trim() || _bienvenidaMeta.variables?.costo_consulta || '40',
    horario: document.getElementById('cfgHorarioTexto')?.value?.trim() || _bienvenidaMeta.variables?.horario || ''
  };
  txt = txt
    .replace(/\{saludo_nombre\}/gi, ' *Paciente*')
    .replace(/\{nombre_paciente\}/gi, 'Paciente')
    .replace(/\{opciones_menu\}/gi, _bienvenidaMeta.bloqueOpciones || '')
    .replace(/\{([a-z0-9_]+)\}/gi, (_, k) => {
      const key = k.toLowerCase();
      return vars[key] !== undefined ? vars[key] : `{${k}}`;
    });
  pre.textContent = txt;
};

window.cargarPreviewBienvenida = async function(forzarTextarea = true) {
  const ta = document.getElementById('cfgBienvenidaPlantilla');
  const pre = document.getElementById('faqBienvenidaPreview');
  if (!pre) return;
  try {
    const r = await API.get('faq/bienvenida-preview');
    _bienvenidaMeta = {
      plantillaDefault: r.plantillaDefault || '',
      bloqueOpciones: r.bloqueOpciones || '',
      variables: r.variables || {}
    };
    if (ta && (forzarTextarea || !ta.value.trim())) {
      ta.value = r.plantilla || r.plantillaDefault || '';
    }
    window.actualizarVistaPreviaBienvenidaLocal();
  } catch(e) {
    pre.textContent = 'No se pudo cargar la vista previa.';
  }
};

window.guardarMensajeBienvenida = async function() {
  const ta = document.getElementById('cfgBienvenidaPlantilla');
  if (!ta) return;
  const val = ta.value.trim();
  if (!val) { toast('Escribe el mensaje de bienvenida antes de guardar'); return; }
  try {
    await API.post('config', { mensaje_bienvenida_plantilla: ta.value });
    await window.cargarPreviewBienvenida(true);
    toast('✅ Mensaje de bienvenida guardado correctamente');
  } catch(e) { toast('❌ Error guardando bienvenida: ' + e.message); }
};

window.restablecerMensajeBienvenida = async function() {
  const ta = document.getElementById('cfgBienvenidaPlantilla');
  if (!ta) return;
  try {
    await API.post('config', { mensaje_bienvenida_plantilla: '' });
    await window.cargarPreviewBienvenida(true);
    toast('↺ Mensaje de bienvenida restablecido al formato automático');
  } catch(e) { toast('❌ Error: ' + e.message); }
};

window.cargarFaqConfig = async function() {
  const tbody = document.getElementById('tblFaqConfigBody');
  if (!tbody) return;
  try {
    const res = await API.get('faq');
    _cacheFaqConfig = res.items || [];
    FAQ_LIST = _cacheFaqConfig;
    window.cargarPreviewBienvenida(false);
    if (!_cacheFaqConfig.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:15px" class="muted">Sin respuestas automáticas configuradas.</td></tr>';
      return;
    }
    let idxActivo = 0;
    tbody.innerHTML = _cacheFaqConfig.map(f => {
      const ordenTag = f.activo ? `<span class="tag t-blue">#${++idxActivo}</span> ` : '';
      return `
      <tr>
        <td>${ordenTag}<b>${escapeHtml(f.titulo)}</b><div class="muted" style="font-size:11px">Clave: <code>${escapeHtml(f.clave)}</code> · Prioridad: ${f.prioridad ?? 50}</div></td>
        <td style="font-size:11.5px;max-width:220px">${escapeHtml(f.palabras_clave)}</td>
        <td style="font-size:11.5px;max-width:260px">${escapeHtml((f.respuesta||'').slice(0,95))}${(f.respuesta||'').length>95?'...':''}</td>
        <td>${f.activo ? '<span class="tag t-green">Activa</span>' : '<span class="tag">Inactiva</span>'}<div class="muted" style="font-size:10.5px">${f.usos || 0} usos</div></td>
        <td style="text-align:right;white-space:nowrap">
          <button class="btn xs" onclick="abrirModalFaq(${f.id})">✏️</button>
          <button class="btn xs" style="color:#ef4444" onclick="eliminarFaq(${f.id})">🗑️</button>
        </td>
      </tr>`;
    }).join('');
  } catch(e) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--red)">Error: ${e.message}</td></tr>`;
  }
};

window.abrirModalFaq = function(faqId = null) {
  const f = faqId ? _cacheFaqConfig.find(x => x.id === faqId) : null;
  document.getElementById('mFaqTituloModal').textContent = f ? '✏️ Editar Respuesta Automática (Sin IA)' : '⚡ Nueva Respuesta Automática (Sin IA)';
  document.getElementById('mFaqId').value = f ? f.id : '';
  document.getElementById('mFaqTitulo').value = f ? f.titulo : '';
  document.getElementById('mFaqPalabras').value = f ? f.palabras_clave : '';
  document.getElementById('mFaqRespuesta').value = f ? f.respuesta : '';
  document.getElementById('mFaqPrioridad').value = f ? (f.prioridad || 50) : 50;
  document.getElementById('mFaqActivo').checked = f ? !!f.activo : true;
  openM('mFaq');
};

window.guardarFaqModal = async function() {
  const id = document.getElementById('mFaqId').value;
  const payload = {
    titulo: document.getElementById('mFaqTitulo').value.trim(),
    palabras_clave: document.getElementById('mFaqPalabras').value.trim(),
    respuesta: document.getElementById('mFaqRespuesta').value.trim(),
    prioridad: Number(document.getElementById('mFaqPrioridad').value || 50),
    activo: document.getElementById('mFaqActivo').checked
  };
  if (!payload.titulo || !payload.palabras_clave || !payload.respuesta) {
    toast('Completa título, palabras clave y respuesta');
    return;
  }
  try {
    if (id) await API.put('faq/' + id, payload);
    else await API.post('faq', payload);
    closeM('mFaq');
    toast('✅ Respuesta automática guardada (0 consumo de IA)');
    window.cargarFaqConfig();
  } catch(e) { toast('Error: ' + e.message); }
};

window.eliminarFaq = async function(id) {
  if (!confirm('¿Eliminar esta respuesta automática?')) return;
  try {
    await API.delete('faq/' + id);
    toast('Eliminada');
    window.cargarFaqConfig();
  } catch(e) { toast('Error: ' + e.message); }
};

window.probarSimuladorFaq = async function() {
  const txt = document.getElementById('faqSimInput')?.value.trim();
  const out = document.getElementById('faqSimResultado');
  if (!txt || !out) return;
  try {
    const r = await API.post('faq/probar', { texto: txt });
    if (r.matched) {
      out.innerHTML = `<div style="background:rgba(0,230,118,0.1);border:1px solid rgba(0,230,118,0.35);border-radius:8px;padding:10px;font-size:12.5px">
        <b style="color:#00e676">⚡ Match sin IA (${escapeHtml(r.faq.titulo)}) · 0 tokens gastados:</b>
        <div style="white-space:pre-wrap;margin-top:6px">${escapeHtml(r.respuesta)}</div>
      </div>`;
    } else {
      out.innerHTML = `<div style="background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.35);border-radius:8px;padding:10px;font-size:12.5px">
        🤖 <b>Sin match directo (${escapeHtml(r.skippedReason || 'pregunta abierta')}):</b> Este mensaje pasará al Agente IA para atención conversacional o agendamiento.
      </div>`;
    }
  } catch(e) { out.textContent = 'Error: ' + e.message; }
};

/* ==============================================================================
   ESPECIALISTA (DRA. ARIAGNES CORONA)
   ============================================================================== */
let _cacheDoctoresConfig = [];
window.renderTablaDoctoresConfig = async function() {
  const tbody = document.getElementById('tblDoctoresConfigBody');
  if (!tbody) return;
  try {
    const docs = await API.get('doctores');
    _cacheDoctoresConfig = Array.isArray(docs) ? docs : [];
    tbody.innerHTML = _cacheDoctoresConfig.map(d => {
      const color = d.color || '#7c6cff';
      return `<tr>
        <td><b>${escapeHtml(d.nombre)}</b><div class="muted" style="font-size:11px">ID: <code>${escapeHtml(d.id)}</code></div></td>
        <td>${escapeHtml(d.especialidad || 'Médico Psiquiatra')}</td>
        <td><span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${color}"></span> <code>${color}</code></td>
        <td>${d.telefono ? '+' + escapeHtml(d.telefono) : '<span class="muted">—</span>'}</td>
        <td>${escapeHtml(d.colegio_odontologico || '')} ${d.rif ? '· ' + escapeHtml(d.rif) : ''}</td>
        <td>${d.activo ? '<span class="tag t-green">Activa</span>' : '<span class="tag">Inactiva</span>'}</td>
        <td style="text-align:right"><button class="btn sm" onclick="abrirModalDoctor('${d.id}')">✏️ Editar</button></td>
      </tr>`;
    }).join('');
  } catch(e) {}
};

window.abrirModalDoctor = function(docId = null) {
  const doc = docId ? _cacheDoctoresConfig.find(x => x.id === docId) : null;
  document.getElementById('mDoctorTitulo').textContent = doc ? `✏️ Editar: ${doc.nombre}` : '🩺 Especialista';
  document.getElementById('mDocIdOriginal').value = doc ? doc.id : '';
  document.getElementById('mDocNombre').value = doc ? doc.nombre : '';
  document.getElementById('mDocShort').value = doc ? doc.nombre_corto : '';
  document.getElementById('mDocId').value = doc ? doc.id : '';
  document.getElementById('mDocId').disabled = !!doc;
  document.getElementById('mDocEsp').value = doc ? doc.especialidad : 'Médico Psiquiatra';
  document.getElementById('mDocColor').value = doc ? doc.color : '#7c6cff';
  document.getElementById('mDocColorPicker').value = doc ? doc.color : '#7c6cff';
  document.getElementById('mDocTel').value = doc ? (doc.telefono || '') : '';
  document.getElementById('mDocCorreo').value = doc ? (doc.correo || '') : '';
  document.getElementById('mDocCol').value = doc ? (doc.colegio_odontologico || '') : '';
  document.getElementById('mDocRif').value = doc ? (doc.rif || '') : '';
  document.getElementById('mDocActivo').checked = doc ? !!doc.activo : true;
  openM('mDoctor');
};

window.guardarDoctorModal = async function() {
  const fIdOrig = document.getElementById('mDocIdOriginal')?.value;
  const payload = {
    nombre: document.getElementById('mDocNombre')?.value?.trim(),
    nombre_corto: document.getElementById('mDocShort')?.value?.trim(),
    especialidad: document.getElementById('mDocEsp')?.value?.trim(),
    color: document.getElementById('mDocColor')?.value?.trim() || '#7c6cff',
    telefono: document.getElementById('mDocTel')?.value?.trim()?.replace(/\D/g, ''),
    correo: document.getElementById('mDocCorreo')?.value?.trim(),
    colegio_odontologico: document.getElementById('mDocCol')?.value?.trim(),
    rif: document.getElementById('mDocRif')?.value?.trim(),
    activo: document.getElementById('mDocActivo')?.checked ? 1 : 0
  };
  if (!payload.nombre) return alert('Introduce el nombre.');
  try {
    if (fIdOrig) await API.put(`doctores/${fIdOrig}`, payload);
    else { payload.id = document.getElementById('mDocId')?.value?.trim(); await API.post('doctores', payload); }
    closeM('mDoctor');
    toast('✅ Datos de especialista guardados');
    await window.renderTablaDoctoresConfig();
    if (typeof syncDB === 'function') await syncDB();
  } catch(e) { alert('Error: ' + e.message); }
};

window.checkWaStatus = async function(manual = false) {
  try {
    const s = await API.get('whatsapp/status');
    const container = document.getElementById('cfgWaContainer');
    if (container) {
      container.innerHTML = s.ok
        ? `<span style="color:#00e676;font-weight:bold">Conectado (${s.instance || 'OK'}) ✓</span> <button class="btn sm" onclick="window.checkWaStatus(true)">Verificar</button>`
        : `<span style="color:#ff5252">Desconectado</span> <button class="btn sm pri" onclick="window.abrirQrWa()">📲 Escanear QR</button>`;
    }
    if (manual) toast(s.ok ? '✅ WhatsApp conectado' : '❌ Sin conexión');
    return s.ok;
  } catch(e) { return false; }
};

window.abrirQrWa = async function() {
  openM('mQrWa');
  const qrBox = document.getElementById('waQrContainer');
  try {
    const r = await API.get('whatsapp/qr');
    if (r.ok && r.qr) qrBox.innerHTML = r.qr.startsWith('data:image') ? `<img src="${r.qr}" style="width:220px;height:220px;border-radius:12px"/>` : r.qr;
    else qrBox.innerHTML = '<p style="color:#ff5252;font-size:12px">Evolution API no configurado localmente</p>';
  } catch(e) { qrBox.innerHTML = '<p style="color:#ff5252;font-size:12px">Sin conexión con Evolution API</p>'; }
};

window.enviarMensajePrueba = async function() {
  const num = document.getElementById('cfgTestWaNum')?.value.trim();
  const txt = document.getElementById('cfgTestWaText')?.value.trim();
  if (!num || !txt) return toast('Ingresa número y mensaje');
  try {
    await API.post('whatsapp/send', { telefono: num, texto: txt });
    toast('Mensaje enviado');
  } catch(e) { toast('Error: ' + e.message); }
};

window.toggleBotMaster = async function() {
  try {
    const cur = await API.get('agente_ia/status');
    const next = !cur.enabled;
    await API.post('agente_ia/toggle', { enabled: next });
    if (typeof window.actualizarBotToggleUI === 'function') window.actualizarBotToggleUI(next);
    if (document.getElementById('cfgAgenteIaContainer')) renderCfg();
    toast(next ? '🤖 Bot activado 24/7' : '⏸️ Bot apagado');
  } catch(e) {}
};

window.checkDbStatus = async function() {
  const el = document.getElementById('cfgDbContainer');
  if (!el) return;
  try {
    const r = await API.get('config/db-status');
    el.innerHTML = r.ok
      ? `<span style="color:#00e676;font-weight:600">✓ ${escapeHtml(r.health)}</span> <span class="muted">(${escapeHtml(r.size)})</span>`
      : `<span style="color:#ff5252">${escapeHtml(r.health || 'Error')}</span>`;
  } catch(e) {
    el.innerHTML = `<span style="color:#ff5252">Error verificando BD</span>`;
  }
};

window.restaurarDatosPruebaACero = async function() {
  const msg = '¿Volver los datos operativos a CERO?\n\nEsto eliminará pacientes, citas, consultas/bitácoras, escalas, récipes y mensajes de WhatsApp de prueba.\n\nSe CONSERVARÁN intactos: Bienvenida, Respuestas Automáticas (FAQ), Horarios del Bot, Especialista y API Keys.\n(Se creará además un respaldo previo automático en data/backups/)';
  if (!confirm(msg)) return;
  try {
    const r = await API.post('config/reset-pruebas', {});
    await syncDB();
    if (typeof renderHoy === 'function') renderHoy();
    if (typeof renderCal === 'function') renderCal();
    if (typeof renderPacList === 'function') renderPacList();
    if (typeof window.cargarFaqConfig === 'function') window.cargarFaqConfig();
    if (typeof window.checkDbStatus === 'function') window.checkDbStatus();
    toast(`✅ Base limpia a cero (Respaldo: ${r.backup || 'OK'})`);
  } catch(e) {
    toast('❌ Error restaurando: ' + e.message);
  }
};

window.actualizarAutoValidacionUI = function(activa, ultima, ganador) {
  const on = activa !== false;
  const lbl = document.getElementById('lblAutoValidacionEstado');
  const btnT = document.getElementById('btnToggleAutoValidacion');
  const lblUlt = document.getElementById('lblUltimaValidacionModelo');
  if (lbl) lbl.textContent = on ? '🔄 Auto-validación diaria activa' : '⏸️ Auto-validación diaria pausada';
  if (btnT) {
    btnT.textContent = on ? '🟢 Activa (Diaria)' : '⏸️ Pausada';
    btnT.style.color = on ? '#00e676' : '#f59e0b';
    btnT.style.borderColor = on ? 'rgba(0,230,118,0.45)' : 'rgba(245,158,11,0.45)';
  }
  if (lblUlt) {
    lblUlt.textContent = ganador ? `${ultima || 'Hoy'} · Mejor: ${ganador}` : (ultima || 'Pendiente');
  }
};

window.activarYValidarMejorModelo = async function() {
  const btn = document.getElementById('btnAutoValidarAhora');
  const txtOrig = btn ? btn.textContent : '';
  try {
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Evaluando...'; }
    toast('⚡ Activando auto-validación diaria y buscando el mejor modelo...');
    await window.guardarTodaLaConfig({ silent: true, skipSync: true, skipRender: true });
    const r = await API.post('agente_ia/auto-validacion', { enabled: true, ejecutarAhora: true });
    await renderCfg();
    const sb = document.getElementById('sbFootIA');
    if (sb) {
      sb.innerHTML = r.ok
        ? `<span class="dot" style="background:#00e676"></span>IA · ${escapeHtml(r.modeloActivo || 'auto')} + FAQ`
        : `<span class="dot" style="background:#f59e0b"></span>FAQ sin IA activo`;
    }
    if (r.ok) {
      toast(`✅ Mejor modelo elegido: ${r.proveedor} / ${r.modeloActivo}${r.latencyMs ? ` (${r.latencyMs}ms)` : ''}`);
    } else {
      const err = r.ultimoError || (r.evaluados && r.evaluados[0]?.error) || 'Ningún modelo respondió aún';
      toast('⚠️ ' + err);
    }
  } catch(e) {
    toast('Error: ' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = txtOrig || '⚡ Auto-validar y elegir mejor'; }
  }
};

window.toggleAutoValidacionDiaria = async function() {
  try {
    const st = await API.get('agente_ia/status');
    const next = !(st.autoValidacionActiva !== false);
    const r = await API.post('agente_ia/auto-validacion', { enabled: next, ejecutarAhora: next });
    if (next && r.ok) {
      toast(`✅ Auto-validación diaria activa · Mejor: ${r.proveedor} / ${r.modeloActivo}`);
    } else {
      toast(next ? '🔄 Auto-validación diaria activada' : '⏸️ Auto-validación diaria pausada');
    }
    await renderCfg();
  } catch(e) { toast('Error: ' + e.message); }
};

window.forzarValidacionMejorModelo = async function() {
  return window.activarYValidarMejorModelo();
};

function sendWaModal(){
  const to = document.getElementById('waTo').value;
  const tx = document.getElementById('waTx').value;
  if(!tx) return toast('Escribe un mensaje');
  API.post('whatsapp/send',{telefono:to,mensaje:tx}).then(()=>{ toast('Mensaje enviado'); closeM('mWa'); }).catch(e=>toast('Error: '+e.message));
}
