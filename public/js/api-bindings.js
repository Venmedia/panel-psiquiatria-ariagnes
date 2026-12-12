/* ═══════════════════════════════════════════════════════════
   GESTIÓN DE CONSULTAS PSIQUIÁTRICAS — CLIENTE API
   ═══════════════════════════════════════════════════════════ */
const API = window.API;

function showLogin(){ window.location.href='login.html'; }
window.showLogin = showLogin;
function doLogout(){ API.post('auth/logout',{}).catch(()=>{}); API.clearToken(); showLogin(); }

window.enviarWhatsApp = async function(telefono, texto, paciente_id) {
  try {
    await API.post('whatsapp/send', { telefono, texto, paciente_id });
    toast('✅ Mensaje enviado por WhatsApp');
  } catch(e) {
    toast('❌ Error WA: ' + e.message);
  }
};

window.reconectarGoogle = async function() {
  try {
    const r = await fetch('/auth/google', { headers: { 'Accept': 'application/json', 'Authorization': 'Bearer ' + API.getToken() } });
    const data = await r.json();
    if (!data.ok || !data.url) { toast('Error al obtener URL de Google'); return; }
    window.open(data.url, '_blank');

    let modal = document.getElementById('_googleCodeModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = '_googleCodeModal';
      modal.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center';
      modal.innerHTML = `
        <div style="background:var(--card,#1e2330);border-radius:14px;padding:28px;max-width:480px;width:92%;box-shadow:0 8px 40px rgba(0,0,0,0.5)">
          <h3 style="margin:0 0 10px;color:var(--fg)">🔗 Conectar Google</h3>
          <p style="font-size:13px;opacity:0.8;margin:0 0 16px">Autoriza el acceso en la pestaña abierta y pega aquí el código que te devuelve Google:</p>
          <input id="_googleCodeInput" type="text" placeholder="Pega el código aquí..."
            style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid var(--bd);background:var(--bg);color:var(--fg);font-size:14px;margin-bottom:14px">
          <div style="display:flex;gap:10px;justify-content:flex-end">
            <button onclick="document.getElementById('_googleCodeModal').remove()" style="padding:8px 18px;border-radius:8px;border:1px solid var(--bd);background:transparent;color:var(--fg);cursor:pointer">Cancelar</button>
            <button onclick="window._enviarCodigoGoogle()" style="padding:8px 18px;border-radius:8px;border:none;background:#4285f4;color:#fff;cursor:pointer;font-weight:600">✅ Conectar</button>
          </div>
          <div id="_googleCodeResult" style="margin-top:10px;font-size:12px"></div>
        </div>`;
      document.body.appendChild(modal);
      setTimeout(() => document.getElementById('_googleCodeInput')?.focus(), 100);
    }
  } catch(e) {
    window.open('/auth/google', '_blank');
  }
};

window._enviarCodigoGoogle = async function() {
  const code = document.getElementById('_googleCodeInput')?.value?.trim();
  const result = document.getElementById('_googleCodeResult');
  if (!code) { if(result) result.innerHTML = '<span style="color:#ff5252">⚠️ Pega el código primero</span>'; return; }
  try {
    const r = await fetch('/auth/google/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + API.getToken() },
      body: JSON.stringify({ code })
    });
    const data = await r.json();
    if (data.ok) {
      document.getElementById('_googleCodeModal')?.remove();
      document.getElementById('_googleAlertBanner')?.remove();
      toast('✅ Google conectado correctamente.');
      if (typeof checkGoogleStatus === 'function') checkGoogleStatus();
    } else if(result) {
      result.innerHTML = `<span style="color:#ff5252">❌ ${data.error || 'Código inválido'}</span>`;
    }
  } catch(e) {
    if(result) result.innerHTML = `<span style="color:#ff5252">❌ Error: ${e.message}</span>`;
  }
};

async function checkGoogleStatus() {
  const container = document.getElementById('cfgGoogleContainer');
  try {
    const s = await API.get('google/status');
    const sbGoogle = document.getElementById('sbFootGoogle');
    if (sbGoogle) {
      sbGoogle.innerHTML = (s.conectado && !s.invalido)
        ? `<span class="dot" style="background:#00e676"></span>Google Calendar y Drive`
        : `<span class="dot" style="background:#ffaa00"></span>Google (Pendiente)`;
    }
    if (!container) return;
    if (s.conectado && !s.invalido) {
      container.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span><span class="dot" style="background:#00e676"></span><span style="font-size:0.9em;color:#00e676;font-weight:bold">Conectado ✓</span></span>
        <span class="tag sm">Calendar</span><span class="tag sm">Drive</span><span class="tag sm">Contactos</span>
        <button class="btn sm" onclick="window.reconectarGoogle()">Reconectar</button>
      </div>`;
    } else {
      container.innerHTML = `<div style="display:flex;align-items:center;gap:8px">
        <span><span class="dot" style="background:#ff5252"></span><span style="font-size:0.9em;color:#ff5252">No conectado</span></span>
        <button class="btn sm pri" onclick="window.reconectarGoogle()">🔗 Conectar Google</button>
      </div>`;
    }
  } catch(e) {
    if (container) container.innerHTML = `<span class="muted">Google pendiente</span>`;
  }
}

window.actualizarBotToggleUI = function(enabled) {
  const on = !!enabled;
  const btn1 = document.getElementById('btnBotMasterToggle');
  const btn2 = document.getElementById('btnBotConfigToggle');
  if (btn1) {
    btn1.textContent = on ? '🤖 Bot: ON' : '⏸️ Bot: OFF';
    btn1.style.borderColor = on ? 'rgba(0,230,118,0.5)' : 'rgba(239,68,68,0.5)';
    btn1.style.color = on ? '#00e676' : '#f87171';
  }
  if (btn2) {
    btn2.textContent = on ? '🤖 Bot: Activo (ON)' : '⏸️ Bot: Apagado (OFF)';
    btn2.classList.toggle('pri', on);
  }
};

async function checkGeminiStatus() {
  try {
    const s = await API.get('agente_ia/status');
    window.actualizarBotToggleUI(s.enabled);
    const sb = document.getElementById('sbFootIA');
    if (sb) {
      sb.innerHTML = s.ok
        ? `<span class="dot" style="background:#00e676"></span>IA · ${s.model || 'Groq'} + FAQ`
        : `<span class="dot" style="background:#f59e0b"></span>FAQ sin IA activo`;
    }
  } catch(e) {}
}

async function checkDbStatus() {
  try {
    const s = await API.get('config/db-status');
    const el = document.getElementById('cfgDbContainer');
    if (el) {
      el.innerHTML = s.ok
        ? `<span><span class="dot" style="background:#00e676"></span><b style="color:#00e676">${s.health}</b> · ${s.size}</span>`
        : `<span style="color:#ff5252">${s.health || 'Error'}</span>`;
    }
  } catch(e) {}
}
