(function () {
  "use strict";

function renderRep(){
  const mesActual = DIA.slice(0,7);
  const citasMes = CITAS.filter(c=>c.f&&c.f.startsWith(mesActual));
  const citasHoy = citasDe(DIA);
  const minHoy = citasHoy.reduce((a,c)=>a+T(c.t).m,0);
  const pacNuevos = PAC.filter(p=>p.tipo==="Nuevo").length;
  const noAsistio = CITAS.filter(c=>c.est==="no asistio"||c.est==="inasistencia"||c.est==="cancelada").length;
  const totalCitas = CITAS.length || 1;
  const pctInas = ((noAsistio/totalCitas)*100).toFixed(1);
  const pctOcup = Math.min(100, Math.round((minHoy/480)*100));
  const pctBot = CONV.length > 0 ? Math.round((CONV.filter(c=>c.est==="bot").length/Math.max(CONV.length,1))*100) : 0;
  const setK = (id,val,fo) => { const e=document.getElementById(id); if(e) e.textContent=val; const f=document.getElementById(id+"Fo"); if(f) f.textContent=fo; };
  setK("repKpiCitas", citasMes.length, "en "+mesActual);
  setK("repKpiNuevos", pacNuevos, "de "+PAC.length+" pacientes");
  setK("repKpiInas", pctInas+"%", noAsistio+" de "+totalCitas+" citas");
  setK("repKpiOcup", pctOcup+"%", minHoy+" min sobre 480");
  setK("repKpiBot", pctBot+"%", CONV.length+" conversaciones");

  const freq = {};
  CITAS.forEach(c=>{ const t=T(c.t); freq[t.n]=(freq[t.n]||0)+1; });
  const d = Object.entries(freq).sort((a,b)=>b[1]-a[1]).slice(0,7);
  const maxF = d.length ? d[0][1] : 1;
  const repBars = document.getElementById("repBars");
  if (repBars) {
    repBars.innerHTML = d.length ? d.map(x=>
      '<div style="margin-bottom:11px"><div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px"><span>'+x[0]+'</span><b>'+x[1]+'</b></div>'+
      '<div class="bar"><i style="width:'+(x[1]/maxF*100)+'%"></i></div></div>').join("") : '<p class="hint">Sin consultas registradas.</p>';
  }

  const repDoc = document.getElementById("repDoc");
  if (repDoc) {
    const dObj = (typeof getDocObj === 'function') ? getDocObj('ac') : { n: 'Dra. Ariagnes Corona', c: '#7c6cff' };
    let totalMonto = 0, totalVis = 0;
    Object.values(VIS).forEach(arr => (arr || []).forEach(v => { totalMonto += Number(v.costo || 0); totalVis++; }));
    const faqUsos = (FAQ_LIST || []).reduce((a, f) => a + Number(f.usos || 0), 0);
    repDoc.innerHTML = `
      <div style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:5px">
          <b style="color:${dObj.c}">${dObj.n}</b>
          <span>${CITAS.length} citas · ${totalVis} atenciones · $${totalMonto}</span>
        </div>
        <div class="bar"><i style="width:100%;background:${dObj.c}"></i></div>
      </div>
      <div class="kv"><span>Respuestas automáticas enviadas sin IA</span><b>${faqUsos}</b></div>
      <p class="hint" style="margin-top:8px">Consultorio unipersonal de atención psiquiátrica (lunes a viernes de 8:00 a 16:00).</p>
    `;
  }
}

let USUARIOS_LISTA = [];
async function renderUsr(){
  const tbody = document.getElementById('usrBody');
  if (!tbody) return;
  try {
    const res = await API.get('auth/usuarios');
    USUARIOS_LISTA = (res && res.usuarios) ? res.usuarios : [];
    if (!USUARIOS_LISTA.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:16px;color:var(--text2)">Sin usuarios registrados.</td></tr>';
      return;
    }
    tbody.innerHTML = USUARIOS_LISTA.map(u => {
      const iniciales = (u.nombre || 'U').replace(/^(Dra?\.|Lic\.)\s*/i, '').split(' ').filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase() || 'U';
      const loginHtml = u.usuario ? `<b style="color:var(--pri)">@${u.usuario}</b>` : '<span class="muted">Sin login</span>';
      const passHtml = u.tiene_password ? '<span class="tag t-green">Configurada</span>' : '<span class="tag">Pendiente</span>';
      const estadoHtml = u.activo ? '<span class="tag t-green">Activo</span>' : '<span class="tag">Inactivo</span>';
      return `<tr>
        <td><div class="who"><span class="av">${iniciales}</span><div><b>${u.nombre}</b></div></div></td>
        <td>${u.correo || '<span class="muted">—</span>'}</td>
        <td>${loginHtml}</td><td>${passHtml}</td><td>${estadoHtml}</td>
        <td style="text-align:right"><div style="display:inline-flex;gap:6px">
          <button class="btn xs pri" onclick="abrirModalEditarUsuario(${u.id})">✏️ Editar</button>
          ${Number(u.id) !== 1 ? `<button class="btn xs" style="color:var(--red)" onclick="eliminarUsuario(${u.id}, '${u.nombre.replace(/'/g, "\\'")}')">🗑️</button>` : ''}
        </div></td></tr>`;
    }).join('');
  } catch(e) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:16px;color:var(--red)">Error: ${e.message}</td></tr>`;
  }
  cargarAuditoriaPanel();
}

async function cargarAuditoriaPanel() {
  const auditContainer = document.getElementById('audit');
  if (!auditContainer) return;
  try {
    const res = await API.get('reportes/auditoria?limit=25');
    const logs = (res && res.auditoria) ? res.auditoria : [];
    if (!logs.length) { auditContainer.innerHTML = '<p class="hint">Sin actividad registrada en la bitácora.</p>'; return; }
    auditContainer.innerHTML = logs.map(a => {
      const fecha = a.created_at ? (a.created_at.slice(0, 16).replace('T', ' ')) : '—';
      const actorLabel = a.actor || 'sistema';
      const pacienteTxt = (a.paciente_nombre || a.paciente_apellido) ? ` · Paciente: ${a.paciente_nombre || ''} ${a.paciente_apellido || ''}`.trim() : '';
      return `<div class="kv" style="padding:6px 0; border-bottom:1px solid rgba(255,255,255,0.04); font-size:12px">
        <div><span class="tag sm" style="font-size:10.5px;margin-right:6px">[${a.entidad}] ${a.accion}</span><b style="color:var(--pri)">${actorLabel}</b> · ${a.detalle || 'Acción'}${pacienteTxt}</div>
        <span class="muted" style="font-size:11px">${fecha}</span>
      </div>`;
    }).join('');
  } catch(e) {}
}

function abrirModalUsuario() {
  document.getElementById('mUsuarioTitulo').textContent = '+ Nuevo Usuario';
  document.getElementById('muId').value = '';
  document.getElementById('muNombre').value = '';
  document.getElementById('muCorreo').value = '';
  document.getElementById('muLogin').value = '';
  document.getElementById('muDoctor').value = 'ac';
  document.getElementById('muPassword').value = '';
  document.getElementById('muActivo').checked = true;
  openM('mUsuario');
}

function abrirModalEditarUsuario(id) {
  const u = USUARIOS_LISTA.find(x => Number(x.id) === Number(id));
  if (!u) return;
  document.getElementById('mUsuarioTitulo').textContent = '✏️ Editar Usuario';
  document.getElementById('muId').value = u.id;
  document.getElementById('muNombre').value = u.nombre || '';
  document.getElementById('muCorreo').value = u.correo || '';
  document.getElementById('muLogin').value = u.usuario || '';
  document.getElementById('muDoctor').value = u.doctor_id || 'ac';
  document.getElementById('muPassword').value = '';
  document.getElementById('muActivo').checked = !!u.activo;
  openM('mUsuario');
}

async function guardarUsuarioModal() {
  const id = document.getElementById('muId').value;
  const payload = {
    nombre: document.getElementById('muNombre').value.trim(),
    correo: document.getElementById('muCorreo').value.trim(),
    usuario: document.getElementById('muLogin').value.trim(),
    doctor_id: document.getElementById('muDoctor').value || 'ac',
    activo: document.getElementById('muActivo').checked
  };
  const pwd = document.getElementById('muPassword').value;
  if (pwd) payload.password = pwd;
  try {
    if (id) await API.patch('auth/usuarios/' + id, payload);
    else await API.post('auth/usuarios', payload);
    closeM('mUsuario');
    toast('✅ Usuario guardado');
    renderUsr();
  } catch(e) { toast('Error: ' + e.message); }
}

async function eliminarUsuario(id, nombre) {
  if (!confirm(`¿Eliminar al usuario "${nombre}"?`)) return;
  try {
    await API.delete('auth/usuarios/' + id);
    toast('Usuario eliminado');
    renderUsr();
  } catch(e) { toast('Error: ' + e.message); }
}

Object.assign(window, {
  renderRep, renderUsr, cargarAuditoriaPanel,
  abrirModalUsuario, abrirModalEditarUsuario, guardarUsuarioModal, eliminarUsuario
});
})();
