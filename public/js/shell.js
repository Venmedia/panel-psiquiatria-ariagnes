/* ---------------- utilidades ---------------- */
const { DOW, MESES, D, fLarga, fCorta, addMin, hora, escapeHtml } = window.ClinidentUtils;
const { toast, openM, closeM, closeDrw } = window.ClinidentUI;
function logAudit(action){ const t=hora(); AUDIT.unshift({u:'Sesion',a:action,t:t}); if(AUDIT.length>50) AUDIT.pop(); if(typeof renderUsr==='function') renderUsr(); }
function norm(s){ return (s||"").toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]/g,""); }
function tagEst(e){ const m={confirmada:["t-green","Confirmada"],pendiente:["t-orange","Por confirmar"],atendida:["t-blue","Atendida"],cancelada:["t-red","Cancelada"]}; const x=m[e]||["",e]; return '<span class="tag '+x[0]+'">'+x[1]+'</span>'; }

function toggleMobileSidebar(forceState) {
  const sb = document.querySelector('.sb');
  const bd = document.getElementById('sbBackdrop');
  const btnClose = document.getElementById('btnCloseMobileSb');
  if (!sb) return;
  const isOpen = typeof forceState === 'boolean' ? forceState : !sb.classList.contains('open');
  sb.classList.toggle('open', isOpen);
  if (bd) bd.classList.toggle('on', isOpen);
  if (btnClose) btnClose.style.display = (isOpen && window.innerWidth <= 900) ? 'inline-flex' : 'none';
}
function citasDe(f,doc){ return CITAS.filter(c=>c.f===f&&(!doc||doc==="all"||c.doc===doc)).sort((a,b)=>a.h.localeCompare(b.h)); }
function ultimaVisita(pid){ const v=visitas(pid); return v.length?v[0]:null; }
function calcularEdad(fechaNac){
  if(!fechaNac) return null;
  const b=new Date(fechaNac+"T12:00:00");
  if(isNaN(b.getTime())) return null;
  const t=new Date();
  let age=t.getFullYear()-b.getFullYear();
  const m=t.getMonth()-b.getMonth();
  if(m<0||(m===0&&t.getDate()<b.getDate())) age--;
  return age>=0?age:null;
}
function edadTexto(p){
  if(p.fecha_nacimiento){
    const e=calcularEdad(p.fecha_nacimiento);
    if(e!==null) return e+" años ("+fCorta(p.fecha_nacimiento)+")";
  }
  return p.ed?p.ed+" años":"—";
}
function edadCorta(p){
  if(p.fecha_nacimiento){
    const e=calcularEdad(p.fecha_nacimiento);
    if(e!==null) return e+"a";
  }
  return p.ed?p.ed+"a":"—";
}

/* ---------------- navegación ---------------- */
function go(v){
  window.ClinidentTabs.activateView(v, { diaLabel: fLarga(DIA), sede: SEDE });
  document.body.classList.toggle('chat-mode', v === 'chat');
  if(v==="vis"){
    fillCitaSel();
    if(!VCITA && !CUR) resetVisita();
  }
  if(v==="chat"){
    if(window.ClinidentWhatsapp) {
      ClinidentWhatsapp.cargarChatsEvo();
      if (ClinidentWhatsapp.state.openJid) {
        ClinidentWhatsapp.abrirChatEvoPorJid(ClinidentWhatsapp.state.openJid);
      } else {
        ClinidentWhatsapp.volverAListaMovil();
      }
    }
  }
  if(v==="agenda" && typeof cargarAgenda === 'function') cargarAgenda();
  if(v==="recipes" && typeof cargarSeccionRecipes === 'function') cargarSeccionRecipes();
  if(v==="cal"){ renderCal(); if(typeof cargarGcalEventos === 'function') cargarGcalEventos(); }
  if(v==="cfg" && typeof renderCfg === 'function') renderCfg();

  if(window.innerWidth <= 900) toggleMobileSidebar(false);
  window.scrollTo(0,0);
}
