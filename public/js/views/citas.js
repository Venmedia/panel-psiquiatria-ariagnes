(function () {
  "use strict";

function docInfo(id) {
  return (typeof getDocObj === 'function') ? getDocObj(id) : { n: 'Dra. Ariagnes Corona', s: 'Dra. Ariagnes Corona', c: '#7c6cff' };
}

function renderHoy(){
  const fEl = document.getElementById("fDoc");
  const f = fEl ? fEl.value : "all";
  const cs = citasDe(DIA, f);
  const atendidaPorHistoria = c => c && typeof visitas === 'function' && visitas(c.p).some(v => v.cita_id === c.id || (!v.cita_id && v.f === c.f));
  const estadoDashboard = c => (c.est === 'atendida' || atendidaPorHistoria(c)) ? 'atendida' : c.est;
  const yMes = Number(HOY.slice(0,4)), mMes = Number(HOY.slice(5,7));
  const mesCitas = CITAS.filter(c => String(c.f || '').slice(0,4) === String(yMes) && Number(String(c.f || '').slice(5,7)) === mMes && (!f || f === "all" || c.doc === f));
  const pasadas = mesCitas.filter(c => c.f < HOY).sort((a,b) => (b.f + ' ' + b.h).localeCompare(a.f + ' ' + a.h)).slice(0,3);
  const proximas = mesCitas.filter(c => c.f >= HOY).sort((a,b) => (a.f + ' ' + a.h).localeCompare(b.f + ' ' + b.h)).slice(0,3);
  const agendaMes = pasadas.concat(proximas).sort((a,b) => (a.f + ' ' + a.h).localeCompare(b.f + ' ' + b.h));
  const min = cs.reduce((a,c) => a + T(c.t).m, 0);
  const nue = cs.filter(c => P(c.p).tipo === "Nuevo").length;

  const hoyNote = document.getElementById("hoyNote");
  if (hoyNote) {
    hoyNote.innerHTML = esHabil(HOY) ? "" :
      '<callout>Hoy es '+fLarga(HOY)+' y el consultorio atiende de <b>lunes a viernes de 8:00 a 16:00</b>. Se muestra la agenda del próximo día hábil: <b>'+fLarga(DIA)+'</b>.</callout>';
  }

  const kpisEl = document.getElementById("kpis");
  if (kpisEl) {
    kpisEl.innerHTML = [
      ["Consultas del día", cs.length, "Dra. Ariagnes Corona"],
      ["Tiempo en consulta", (min/60).toFixed(1)+" h", min+" min programados"],
      ["Pacientes nuevos", nue, "historia psiquiátrica inicial"],
      ["Por confirmar", cs.filter(c=>c.est==="pendiente").length, "recordatorio automático 24h"],
      ["Chats activos", CONV.length, FAQ_LIST.filter(q=>q.activo).length+" FAQ sin IA activas"]
    ].map(k=>'<div class="card kpi"><div class="lab">'+k[0]+'</div><div class="num">'+k[1]+'</div><div class="fo">'+k[2]+'</div></div>').join("");
  }

  const hoyCount = document.getElementById("hoyCount");
  if (hoyCount) hoyCount.textContent = agendaMes.length + " de " + mesCitas.length + " citas del mes";

  const hoyBody = document.getElementById("hoyBody");
  if (hoyBody) {
    hoyBody.innerHTML = agendaMes.map(c => {
      const p = P(c.p), t = T(c.t), dObj = docInfo(c.doc);
      const estDash = estadoDashboard(c);
      return '<tr class="clk" onclick="openCita('+c.id+')">'+
      '<td><b>'+fCorta(c.f)+'</b><div class="muted" style="font-size:11px">'+c.f+'</div></td>'+
      '<td><b>'+c.h+'</b><div class="muted" style="font-size:11px">a '+addMin(c.h,t.m)+'</div></td>'+
      '<td><div class="who"><span class="av">'+IN(p.id)+'</span><div><b>'+p.n+" "+p.a+'</b><div class="muted" style="font-size:11px">'+p.ci+' · '+edadCorta(p)+'</div></div></div></td>'+
      '<td>'+(p.tipo==="Nuevo"?'<span class="tag t-orange">Nuevo</span>':'<span class="tag">Control</span>')+'</td>'+
      '<td>'+t.n+'<div class="muted" style="font-size:11px">'+t.m+' min</div></td>'+
      '<td><span class="tag" style="color:'+dObj.c+'">'+dObj.s+'</span></td>'+
      '<td>'+tagEst(estDash)+'</td>'+
      '<td class="nw"><button class="btn sm" onclick="event.stopPropagation();openPacById('+p.id+')">Historia</button> '+
      (estDash !== 'atendida' && estDash !== 'cancelada' ? '<button class="btn sm pri" onclick="event.stopPropagation();atender('+c.id+')">Atender</button>' : '')+'</td></tr>';
    }).join("") || '<tr><td colspan="8" class="muted" style="padding:22px;text-align:center">Sin citas programadas este mes</td></tr>';
  }

  const alertas = [];
  cs.forEach(cita => {
    const p = P(cita.p);
    if (p.alerg && p.alerg !== "Ninguna conocida" && p.alerg !== "Ninguna") alertas.push(["t-red", "Alergia", p.n+" "+p.a+": "+p.alerg]);
    if (p.antecedentes_psiquiatricos && !/ninguno/i.test(p.antecedentes_psiquiatricos)) alertas.push(["t-orange", "Antecedente", p.n+" "+p.a+": "+p.antecedentes_psiquiatricos]);
    const uv = ultimaVisita(p.id);
    if (uv && /alto|moderado/i.test(uv.nivel_riesgo || '')) alertas.push(["t-red", "Riesgo", p.n+" "+p.a+" · Último riesgo: "+uv.nivel_riesgo]);
  });
  const alertsEl = document.getElementById("alerts");
  if (alertsEl) {
    alertsEl.innerHTML = alertas.length
      ? alertas.map(a=>'<div style="display:flex;gap:9px;padding:9px 0;border-bottom:1px solid var(--bd)"><span class="tag '+a[0]+'">'+a[1]+'</span><span style="font-size:12.5px;line-height:1.5">'+a[2]+'</span></div>').join("")
      : '<p class="hint">Sin alertas clínicas ni de riesgo para hoy.</p>';
  }

  if (typeof renderWaLive === 'function') renderWaLive();

  const recientes = [];
  PAC.forEach(p => visitas(p.id).forEach(v => recientes.push({ p: p.id, v: v })));
  recientes.sort((a,b) => (b.v.f||'').localeCompare(a.v.f||''));
  const histBody = document.getElementById("histBody");
  if (histBody) {
    histBody.innerHTML = recientes.slice(0,5).map(r => {
      const dObj = docInfo(r.v.doc);
      return '<tr class="clk" onclick="openPacById('+r.p+',\'his\')"><td>'+fCorta(r.v.f)+'</td>'+
      '<td><b>'+NP(r.p)+'</b></td><td>'+(r.v.trat || 'Consulta Psiquiátrica')+'</td>'+
      '<td>'+(r.v.dx || r.v.nivel_riesgo || '—')+'</td>'+
      '<td><span class="tag" style="color:'+dObj.c+'">'+dObj.s+'</span></td></tr>';
    }).join("") || '<tr><td colspan="5" class="muted" style="padding:18px;text-align:center">Sin atenciones registradas aún</td></tr>';
  }
}

function atender(cid){
  VCITA = cid;
  go("vis");
  const sel = document.getElementById("vCita");
  if (sel) sel.value = "cita_" + cid;
  cargarVisita();
}

let _gcalEventos = {};
async function cargarGcalEventos(){
  try{
    const y=MES.getFullYear(), m=MES.getMonth();
    const desde=y+'-'+String(m+1).padStart(2,'0')+'-01';
    const hasta=y+'-'+String(m+1).padStart(2,'0')+'-'+String(new Date(y,m+1,0).getDate()).padStart(2,'0');
    const r=await API.get('google/eventos?desde='+desde+'&hasta='+hasta);
    _gcalEventos={};
    if(r.ok&&r.eventos){ r.eventos.forEach(e=>{ if(e.fecha){ (_gcalEventos[e.fecha]=_gcalEventos[e.fecha]||[]).push(e); } }); }
  }catch(e){}
  renderCal();
}

function renderCal(){
  const y=MES.getFullYear(), m=MES.getMonth();
  const calT=document.getElementById("calT"); if(calT) calT.textContent=MESES[m][0].toUpperCase()+MESES[m].slice(1)+" "+y;
  const first=new Date(y,m,1), start=new Date(first); start.setDate(1-((first.getDay()+6)%7));
  let h="";
  for(let i=0;i<42;i++){
    const d=new Date(start); d.setDate(start.getDate()+i);
    const iso=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
    const wk=d.getDay()===0||d.getDay()===6, out=d.getMonth()!==m;
    const cs=wk?[]:citasDe(iso);
    h+='<div class="day'+(out?" out":"")+(wk?" wk":"")+(iso===DIA?" today":"")+(iso===SEL?" on":"")+'" '+(wk?'title="Cerrado"':'onclick="pickDay(\''+iso+'\')"')+'>'+
     '<div class="n">'+d.getDate()+'</div>'+
     (wk?'<div class="muted" style="font-size:9.5px">cerrado</div>':
       (cs.length?'<div class="cnt">'+cs.length+(cs.length===1?" cita":" citas")+'</div><div class="bars">'+cs.slice(0,8).map(c=>'<i style="background:'+docInfo(c.doc).c+'"></i>').join("")+'</div>':'')+(_gcalEventos[iso]&&_gcalEventos[iso].length?'<div class="cnt" style="color:#a78bfa">'+_gcalEventos[iso].length+' en Google</div>':''))+
     '</div>';
  }
  const cg=document.getElementById("calGrid"); if(cg) cg.innerHTML=h;
  renderDay();
}
function pickDay(iso){ SEL=iso; renderCal(); }
function mesDelta(n){
  MES = new Date(MES.getFullYear(), MES.getMonth() + n, 1);
  SEL = MES.getFullYear() + '-' + String(MES.getMonth() + 1).padStart(2, '0') + '-01';
  renderCal(); cargarGcalEventos();
}
function renderDay(){
  const cs=citasDe(SEL), min=cs.reduce((a,c)=>a+T(c.t).m,0);
  const dayT = document.getElementById("dayT");
  if (dayT) dayT.innerHTML=fLarga(SEL)+' <span class="muted" style="font-weight:400">· '+cs.length+' citas · '+min+' min</span> <button class="btn sm pri" style="margin-left:10px" onclick="abrirCitaManual(\''+SEL+'\')">➕ Crear Cita</button>';
  const dayList = document.getElementById("dayList");
  if (!dayList) return;
  const notaFin = !esHabil(SEL) ? '<p class="hint" style="padding:0 0 8px">📅 Día de fin de semana (solo gestión manual desde el panel).</p>' : '';
  dayList.innerHTML = notaFin + (cs.length?cs.map(c=>{
    const p=P(c.p), t=T(c.t), dObj=docInfo(c.doc);
    return '<div class="card pad" style="box-shadow:none;margin-bottom:9px">'+
    '<div style="display:flex;gap:10px;align-items:flex-start"><span class="av">'+IN(p.id)+'</span>'+
    '<div style="flex:1;min-width:0"><div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap"><b>'+p.n+" "+p.a+'</b>'+tagEst(c.est)+
    '<span class="tag" style="color:'+dObj.c+'">'+dObj.s+'</span></div>'+
    '<div class="muted" style="font-size:12px;margin-top:3px">'+c.h+' a '+addMin(c.h,t.m)+' · '+t.n+' · '+t.m+' min</div>'+
    '<div class="muted" style="font-size:11.5px">'+p.ci+' · '+p.tel+'</div>'+
    '<div style="display:flex;gap:6px;margin-top:9px;flex-wrap:wrap">'+
    '<button class="btn sm" onclick="openWa('+p.id+')">💬 WhatsApp</button>'+
    '<button class="btn sm" onclick="openRep('+c.id+')">🔄 Reprogramar</button>'+
    '<button class="btn sm" onclick="openPacById('+p.id+',\'his\')">📖 Historia</button>'+
    '<button class="btn sm" onclick="eliminarCita('+c.id+')">🗑️ Eliminar</button>'+
    '<button class="btn sm pri" onclick="atender('+c.id+')">🩺 Atender</button></div></div></div></div>';
  }).join(""):'<p class="hint" style="padding:14px">Sin citas agendadas para este día. Usa «Crear Cita» para agendar manualmente en cualquier horario.</p>');
  const ge=_gcalEventos[SEL]||[];
  if(ge.length){ dayList.innerHTML+='<div class="sect" style="margin-top:15px;padding-top:10px;border-top:1px solid var(--bd)">En Google Calendar</div>'+ge.map(e=>'<div style="display:flex;gap:9px;padding:8px 0;border-bottom:1px solid var(--bd);align-items:center"><div style="flex:1;min-width:0"><b style="font-size:12.5px">'+escapeHtml(e.titulo)+'</b><div class="muted" style="font-size:11.5px">'+(e.hora?e.hora+(e.fin?' a '+e.fin:''):'Todo el día')+'</div></div>'+(e.link?'<a class="btn sm" href="'+e.link+'" target="_blank" style="text-decoration:none">Abrir</a>':'')+'</div>').join(''); }
}

function openCita(cid){
  const c=C(cid), p=P(c.p), t=T(c.t), uv=ultimaVisita(p.id), dObj=docInfo(c.doc);
  document.getElementById("drwT").textContent="Cita de "+p.n+" "+p.a;
  document.getElementById("drwB").innerHTML=
    '<div style="display:flex;gap:11px;align-items:center;margin-bottom:14px"><span class="av" style="width:46px;height:46px;flex:0 0 46px;font-size:15px">'+IN(p.id)+'</span>'+
    '<div><div style="font-size:16px;font-weight:660">'+p.n+" "+p.a+'</div><div class="muted" style="font-size:12px">'+p.ci+' · '+edadCorta(p)+' · '+p.tel+'</div></div></div>'+
    (p.alerg!=="Ninguna conocida" && p.alerg!=="Ninguna" ? '<div class="card pad" style="box-shadow:none;background:var(--redS);margin-bottom:12px"><b style="color:var(--red)">⚠ Alergia: '+p.alerg+'</b></div>' : '')+
    '<div class="kv"><span>Fecha</span><span>'+fCorta(c.f)+'</span></div>'+
    '<div class="kv"><span>Hora</span><span>'+c.h+' a '+addMin(c.h,t.m)+'</span></div>'+
    '<div class="kv"><span>Tipo de consulta</span><span>'+t.n+'</span></div>'+
    '<div class="kv"><span>Duración</span><span>'+t.m+' min</span></div>'+
    '<div class="kv"><span>Especialista</span><span>'+dObj.n+'</span></div>'+
    '<div class="kv"><span>Estado</span><span>'+tagEst(c.est)+'</span></div>'+
    (uv?'<div class="sect">Última atención · '+fCorta(uv.f)+'</div><p style="font-size:12.5px;line-height:1.6;color:var(--text2)">'+(uv.dx || uv.trat)+'</p>':'')+
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:16px">'+
    '<button class="btn sm" onclick="openWa('+p.id+')">💬 WhatsApp</button>'+
    '<button class="btn sm" onclick="openRep('+c.id+')">🔄 Reprogramar</button>'+
    '<button class="btn sm" onclick="closeDrw();openPacById('+p.id+',\'his\')">📖 Historia</button>'+
    '<button class="btn sm pri" onclick="closeDrw();atender('+c.id+')">🩺 Atender</button></div>';
  document.getElementById("drw").classList.add("on");
}

function openWa(pid){
  const p=P(pid);
  document.getElementById("waTo").value=p.n+" "+p.a+" · "+p.tel;
  document.getElementById("mWa").dataset.p=pid;
  fillWa(); openM("mWa");
}
function fillWa(){
  const pid=document.getElementById("mWa").dataset.p, p=P(pid);
  const c=CITAS.find(x=>x.p===+pid&&x.f>=DIA);
  const tpl=document.getElementById("waTpl").value;
  const dObj = c ? docInfo(c.doc) : docInfo('ac');
  const cita=c?(fCorta(c.f)+" a las "+c.h+" con "+dObj.n):"tu próxima consulta";
  const m={
    "Recordatorio de cita":"Hola "+p.n+" 👋 Te recordamos tu consulta psiquiátrica del "+cita+" ("+CLINICA_INFO.nombre+"). ¡Te esperamos!",
    "Confirmar asistencia":"Hola "+p.n+", ¿confirmas tu consulta del "+cita+"? Responde *1* para confirmar o *2* para reagendar.",
    "Indicaciones post operatorias":"Hola "+p.n+", te compartimos tus pautas e indicaciones de la consulta:\n\n• Mantener el tratamiento indicado según horario\n• No suspender ni modificar dosis sin evaluación médica\n• Cualquier duda o síntoma inusual, escríbenos por este medio.",
    "Enviar presupuesto":"Hola "+p.n+", te enviamos el resumen de honorarios y plan de atención de la "+dObj.n+". Cualquier consulta estamos a tu orden.",
    "Mensaje libre":""
  };
  document.getElementById("waTx").value=m[tpl]||"";
}

function openRep(cid){
  const c=C(cid), p=P(c.p), dObj=docInfo(c.doc);
  document.getElementById("mRep").dataset.c=cid;
  document.getElementById("rpNm").textContent=p.n+" "+p.a+" · "+p.tel;
  document.getElementById("rpOld").textContent=fCorta(c.f)+" a las "+c.h+" con "+dObj.n;
  document.getElementById("rpTra").textContent=T(c.t).n+" · "+T(c.t).m+" min";
  document.getElementById("rpF").value=c.f;
  let h=""; for(let x=HINI*60;x<=HFIN*60-60;x+=60){ h+='<option>'+String(Math.floor(x/60)).padStart(2,"0")+":00</option>"; }
  document.getElementById("rpH").innerHTML=h;
  document.getElementById("rpH").value=c.h;
  prevMsg(); openM("mRep");
}
function prevMsg(){
  const c=C(document.getElementById("mRep").dataset.c), p=P(c.p), dObj=docInfo(c.doc);
  const f=document.getElementById("rpF").value, hh=document.getElementById("rpH").value;
  const av=f&&!esHabil(f);
  document.getElementById("rpPrev").innerHTML=(av?'<b style="color:var(--red)">⚠ '+fLarga(f)+' no es día hábil.</b><br><br>':'')+
    "Hola "+p.n+" 👋 Reprogramamos tu consulta de "+T(c.t).n.toLowerCase()+".<br><br>"+
    "🗓️ Nueva fecha: <b>"+(f?fLarga(f):"—")+"</b><br>"+
    "⏰ Hora: <b>"+hh+"</b><br>"+
    "🩺 "+dObj.n+"<br><br>"+
    "Responde <b>1</b> para confirmar o <b>2</b> si necesitas otro horario.";
}
async function doRep(){
  const c=C(document.getElementById("mRep").dataset.c);
  const f=document.getElementById("rpF").value;
  if(!f){ toast("Selecciona una fecha"); return; }
  const h=document.getElementById("rpH").value;
  try{
    await API.patch('citas/'+c.id,{fecha:f,hora:h,estado:"pendiente"});
    c.f=f; c.h=h; c.est="pendiente";
    closeM("mRep"); renderHoy(); renderCal(); if(typeof fillCitaSel==='function') fillCitaSel();
    toast("Cita reprogramada al "+fCorta(c.f)+" "+c.h);
  }catch(e){ toast('Error: '+e.message); }
}
async function cancelarCita(id){
  if(!confirm('¿Cancelar esta consulta?')) return;
  try{
    await API.patch('citas/'+id,{estado:'cancelada'});
    const c=C(id); if(c) c.est='cancelada';
    renderHoy(); renderCal(); if(typeof fillCitaSel==='function') fillCitaSel();
    toast('Cita cancelada');
  }catch(e){ toast('Error: '+e.message); }
}
async function confirmarCita(id){
  try{
    await API.patch('citas/'+id,{estado:'confirmada'});
    const cc=C(id); if(cc) cc.est='confirmada';
    renderHoy(); renderCal();
    toast('Cita confirmada');
  }catch(e){ toast('Error: '+e.message); }
}
async function addCita(){
  const pid=document.getElementById('cNpac').value;
  const tid=document.getElementById('cNtrat').value;
  const doc=document.getElementById('cNdoc')?.value || docInfo('ac').id;
  const f=document.getElementById('cF').value;
  const h=document.getElementById('cH').value;
  if(!pid||!tid){ toast("Seleccione paciente y tipo de consulta"); return; }
  try{
    await API.post('citas',{ paciente_id: pid, fecha: f, hora: h, tratamiento_id: tid, doc_id: doc, nota: '' });
    closeM('mCita'); toast("Cita agendada con éxito");
    await syncDB(); go('cal');
  }catch(e){ toast("Error agendando cita: "+e.message); }
}
async function enviarAgenda(){
  const hoy=HOY;
  const cs=CITAS.filter(c=>c.f===hoy);
  if(!cs.length){ toast('No hay citas para hoy'); return; }
  try{
    const doc = docInfo('ac');
    if (!doc.tel) { toast('Configura el WhatsApp de la Dra. Ariagnes Corona en Configuración'); return; }
    const msg='Agenda de hoy ('+hoy+'):\n'+cs.map(c=>c.h+' - '+NP(c.p)+' - '+T(c.t).n).join('\n');
    await API.post('whatsapp/send',{telefono:doc.tel,texto:msg});
    toast('Agenda enviada a la Dra. Ariagnes Corona');
  }catch(e){ toast('Error: '+e.message); }
}

let _citaManualPacienteId = null;
function abrirCitaManual(fecha) {
  _citaManualPacienteId = null;
  if (document.getElementById("mCitaManual_BuscarCi")) document.getElementById("mCitaManual_BuscarCi").value = "";
  if (document.getElementById("mCitaManual_ResBusc")) document.getElementById("mCitaManual_ResBusc").innerHTML = "";
  if (document.getElementById("mCitaManual_Nota")) document.getElementById("mCitaManual_Nota").value = "";
  const inF = document.getElementById("mCitaManual_F");
  if (inF) inF.value = fecha || DIA;
  const selH = document.getElementById("mCitaManual_H");
  if (selH) {
    let hOpts = "";
    for (let h = 8; h <= 15; h++) { const hh = String(h).padStart(2,"0"); hOpts += `<option value="${hh}:00">${hh}:00</option>`; }
    selH.innerHTML = hOpts; selH.value = "08:00";
  }
  const selectT = document.getElementById("mCitaManual_Trat");
  if (selectT && Array.isArray(TRAT)) selectT.innerHTML = TRAT.map(t => `<option value="${t.id}">${t.n} (${t.m} min)</option>`).join("");
  const radEx = document.querySelector('input[name="mCitaManualTipo"][value="existente"]');
  if (radEx) radEx.checked = true;
  openM("mCitaManual");
}
function toggleCitaManualTipo() {
  const rad = document.querySelector('input[name="mCitaManualTipo"]:checked');
  if (rad && rad.value === "nuevo") {
    const f = document.getElementById("mCitaManual_F")?.value || DIA;
    const h = document.getElementById("mCitaManual_H")?.value || "08:00";
    closeM('mCitaManual');
    const radEx = document.querySelector('input[name="mCitaManualTipo"][value="existente"]');
    if (radEx) radEx.checked = true;
    if (typeof window.abrirModalNuevoPacienteConCita === 'function') window.abrirModalNuevoPacienteConCita(f, h);
  }
}
async function buscarPacienteManual() {
  const query = (document.getElementById("mCitaManual_BuscarCi")?.value || "").trim();
  const resDiv = document.getElementById("mCitaManual_ResBusc");
  if (!resDiv) return;
  _citaManualPacienteId = null;
  try {
    const lista = query ? await API.get(`pacientes?q=${encodeURIComponent(query)}`) : await API.get('pacientes');
    if (!lista || !lista.length) {
      resDiv.innerHTML = `<div style="color:var(--red);font-size:12.5px">No se encontraron pacientes. Elige "Paciente Nuevo" arriba.</div>`;
      return;
    }
    resDiv.innerHTML = `<div style="max-height:165px;overflow-y:auto;border:1px solid var(--bd);border-radius:8px;padding:5px;display:flex;flex-direction:column;gap:4px;">` +
      lista.map(p => {
        const nom = `${p.nombre||''} ${p.apellido||''}`.trim();
        const safeNom = nom.replace(/'/g,"\\'"), safeCi=(p.cedula||'').replace(/'/g,"\\'"), safeTel=(p.telefono||'').replace(/'/g,"\\'");
        return `<div onclick="seleccionarPacienteManual(${p.id},'${safeNom}','${safeCi}','${safeTel}')" style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:6px;background:rgba(255,255,255,0.06);cursor:pointer;">
          <div><div style="font-weight:600;font-size:13px">${nom}</div><div style="font-size:11.5px;color:var(--text2)">CI: ${p.cedula||'—'} · Tel: ${p.telefono||'—'}</div></div>
          <span class="btn xs pri">Elegir</span></div>`;
      }).join('') + `</div>`;
  } catch(e) {
    resDiv.innerHTML = `<div style="color:var(--red)">Error: ${e.message}</div>`;
  }
}
function seleccionarPacienteManual(id, nom, ci, tel) {
  _citaManualPacienteId = id;
  if (document.getElementById("mCitaManual_BuscarCi")) document.getElementById("mCitaManual_BuscarCi").value = `${nom} (${ci})`;
  const resDiv = document.getElementById("mCitaManual_ResBusc");
  if (resDiv) resDiv.innerHTML = `<div style="background:rgba(0,230,118,0.14);border:1px solid var(--green);border-radius:7px;padding:8px 12px;">✅ Seleccionado: <b>${nom}</b> (${ci})</div>`;
}
async function guardarCitaManual() {
  if (!_citaManualPacienteId) { toast("⚠️ Busca y selecciona un paciente primero"); return; }
  const f = document.getElementById("mCitaManual_F")?.value || "";
  const h = document.getElementById("mCitaManual_H")?.value || "08:00";
  const doc = document.getElementById("mCitaManual_Doc")?.value || docInfo('ac').id;
  const trat = document.getElementById("mCitaManual_Trat")?.value || (TRAT[0]?.id || 'p01');
  const nota = document.getElementById("mCitaManual_Nota")?.value.trim() || "";
  try{
    await API.post("citas", { paciente_id: _citaManualPacienteId, fecha: f, hora: h, tratamiento_id: trat, doc_id: doc, nota });
    closeM('mCitaManual');
    await syncDB(); renderHoy(); renderCal(); if(typeof fillCitaSel==='function') fillCitaSel();
    toast('✅ Consulta agendada con éxito');
  }catch(e){ toast("Error: "+e.message); }
}
async function eliminarCita(id) {
  const c = C(id);
  const borrarGoogle = confirm(`¿Eliminar la cita de ${NP(c.p)} el ${fCorta(c.f)} a las ${c.h}?\nAceptar: borrar BD y Google Calendar.\nCancelar: borrar solo de BD.`);
  try{
    await API.delete(`citas/${id}?google=${borrarGoogle ? 'true' : 'false'}`);
    await syncDB(); renderHoy(); renderCal(); if(typeof fillCitaSel==='function') fillCitaSel();
    toast('Cita eliminada');
  }catch(err){ alert('No se pudo eliminar: '+err.message); }
}

Object.assign(window, {
  renderHoy, atender, cargarGcalEventos, renderCal, pickDay, mesDelta, renderDay,
  openCita, openWa, fillWa, openRep, prevMsg, doRep, cancelarCita, confirmarCita,
  addCita, enviarAgenda, abrirCitaManual, toggleCitaManualTipo, buscarPacienteManual,
  seleccionarPacienteManual, guardarCitaManual, eliminarCita
});
})();
