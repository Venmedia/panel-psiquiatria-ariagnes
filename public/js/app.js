function renderCvList() {
  if (window.ClinidentWhatsapp) ClinidentWhatsapp.renderChatsEvo();
}

function renderWaLive() {
  if (window.ClinidentWhatsapp && typeof ClinidentWhatsapp.renderChatsEvo === 'function') {
    ClinidentWhatsapp.renderChatsEvo();
  }
}

window.renderCvList = renderCvList;
window.renderWaLive = renderWaLive;

function openConv(i) {
  if (window.ClinidentWhatsapp) {
    if (typeof i === 'number' && ClinidentWhatsapp.state.chats[i]) {
      ClinidentWhatsapp.abrirChatEvoPorJid(ClinidentWhatsapp.state.chats[i].jid);
    } else if (typeof i === 'string') {
      ClinidentWhatsapp.abrirChatEvoPorJid(i);
    }
  }
}

function initEvents(){
  window.ClinidentTabs.bindMainNav(go);
  document.querySelectorAll("#pacDet .tab").forEach(b=>b.onclick=function(){tabPac(b.dataset.p)});
  const fDoc = document.getElementById("fDoc");
  if (fDoc) fDoc.onchange = renderHoy;
  const pSearch = document.getElementById("pSearch");
  if (pSearch) pSearch.oninput = renderPacList;
  const pTipo = document.getElementById("pTipo");
  if (pTipo) pTipo.onchange = renderPacList;
  const agS = document.getElementById("agSearch");
  if (agS) agS.oninput = function() { if (typeof cargarAgenda === 'function') cargarAgenda(this.value); };
  const thBtn = document.getElementById("thBtn");
  if (thBtn) thBtn.onclick = function(){
    const h=document.documentElement,d=h.dataset.theme==="dark";
    h.dataset.theme=d?"light":"dark";
    thBtn.textContent=d?"🌙":"☀️";
  };
  document.querySelectorAll(".ov").forEach(o=>o.onclick=function(e){if(e.target===o)o.classList.remove("on")});
  document.addEventListener("keydown",function(e){if(e.key==="Escape"){document.querySelectorAll(".ov.on").forEach(o=>o.classList.remove("on"));closeDrw();}});
}

function init(){
  try{
    const totalCitasDia = citasDe(DIA).length;
    if(window.ClinidentTabs && window.ClinidentTabs.updateBadge) window.ClinidentTabs.updateBadge(totalCitasDia);
    else { const navBadge = document.getElementById("navBadge"); if(navBadge) navBadge.textContent=totalCitasDia; }
    if(typeof renderTra === 'function') renderTra();
    if(typeof renderRep === 'function') renderRep();
    if(typeof renderCfg === 'function') renderCfg();
    if(typeof renderUsr === 'function') renderUsr();
    if(typeof renderPacList === 'function') renderPacList();
    if(PAC && PAC.length) { CUR = PAC[0].id; }
    if(typeof fillCitaSel === 'function') fillCitaSel();
    if(typeof resetVisita === 'function') resetVisita();
    if(typeof renderHoy === 'function') renderHoy();
    if(typeof renderCal === 'function') renderCal();
    if(typeof cargarGcalEventos === 'function') cargarGcalEventos();
    renderCvList();
    if(typeof cargarChatsEvo === 'function') cargarChatsEvo(true);
  }catch(e){ console.error("init:",e); }
  initEvents();
  go("hoy");
}

window.addEventListener('DOMContentLoaded', async () => {
  const _tk = API.getToken();
  if (!_tk) { showLogin(); return; }
  try {
    const _r = await fetch('/api/auth/check', { headers: { 'Authorization': 'Bearer ' + _tk } });
    const _d = await _r.json();
    if (!_d.ok) { API.clearToken(); showLogin(); return; }
  } catch(e) {
    API.clearToken(); showLogin(); return;
  }

  try{ await syncDB(); }catch(e){ console.error("syncDB:",e); }
  try{ init(); }catch(e){ console.error("init:",e); }
  if (typeof window.startMsgPolling === 'function') {
    try{ window.startMsgPolling(); }catch(e){}
  }
  if (window.ClinidentWhatsapp) {
    window.ClinidentWhatsapp.poll = setInterval(function(){ if(typeof cargarChatsEvo==='function') cargarChatsEvo(true); renderWaLive(); }, 20000);
  }

  if (typeof sincronizarSistemaCompleto === 'function') sincronizarSistemaCompleto().catch(() => {});
  if (typeof window.checkWaStatus === 'function') window.checkWaStatus().catch(() => {});
  if (typeof checkGoogleStatus === 'function') checkGoogleStatus().catch(() => {});
  if (typeof checkGeminiStatus === 'function') checkGeminiStatus().catch(() => {});
  if (typeof checkDbStatus === 'function') checkDbStatus().catch(() => {});
  if (typeof validarModeloIA === 'function') validarModeloIA().catch(() => {});
});

async function sincronizarSistemaCompleto() {
  try {
    const res = await API.post('sistema/sincronizar-todo', {});
    if (res && res.ok) {
      if (typeof checkGoogleStatus === 'function') checkGoogleStatus();
      if (window.ClinidentWhatsapp) window.ClinidentWhatsapp.cargarChatsEvo(true);
      if (typeof cargarAgenda === 'function') cargarAgenda();
      if (typeof renderCal === 'function') renderCal();
    }
  } catch(e) {}
}

async function validarModeloIA() {
  try {
    const r = await API.get('agente_ia/validar-modelo');
    if (!r.ok) return;
    const sel = document.getElementById('cfgGeminiModel');
    if (sel && r.modeloActivo) {
      if ((r.disponibles && r.disponibles.length) || (r.freellmapi && r.freellmapi.length)) {
        let html = '';
        if (r.disponibles && r.disponibles.length) {
          html += '<optgroup label="Groq">';
          r.disponibles.forEach(m => {
            const lbl = m === 'openai/gpt-oss-120b' ? `${m} (Groq · Recomendado)` : `${m} (Groq)`;
            html += `<option value="${m}"${m === r.modeloActivo ? ' selected' : ''}>${lbl}</option>`;
          });
          html += '</optgroup>';
        }
        if (r.freellmapi && r.freellmapi.length) {
          html += '<optgroup label="FreeLLMAPI">';
          r.freellmapi.forEach(m => {
            const lbl = m === 'auto' ? 'auto (FreeLLMAPI · Enrutador automático)' : `${m} (FreeLLMAPI)`;
            html += `<option value="${m}"${m === r.modeloActivo ? ' selected' : ''}>${lbl}</option>`;
          });
          html += '</optgroup>';
        }
        sel.innerHTML = html;
      }
      sel.value = r.modeloActivo;
    }
    const lbl = document.getElementById('lblUltimaValidacionModelo');
    if (lbl && r.ultimaValidacion) lbl.textContent = r.ultimaValidacion;
  } catch(e) {}
}
