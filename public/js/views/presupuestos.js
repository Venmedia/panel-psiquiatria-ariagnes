(function () {
  "use strict";

function renderPre(){
  const body = document.getElementById("preBody");
  if (!body) return;
  if (!TRAT.length) {
    body.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center;padding:16px">Sin servicios disponibles</td></tr>';
    return;
  }
  if (!PRE.length) PRE = TRAT.map(t => ({ t: t.id, p: t.c || 'Psiquiatría', on: false }));
  body.innerHTML = PRE.map((r,i) => {
    const t = T(r.t);
    return '<tr><td><input type="checkbox" '+(r.on?"checked":"")+' onchange="PRE['+i+'].on=this.checked;calcPre()"></td>'+
    '<td><b>'+(t.n||'—')+'</b><div class="muted" style="font-size:11px">'+(t.c||'—')+'</div></td>'+
    '<td>'+(r.p||"—")+'</td><td>'+(t.s||1)+'</td><td>'+((t.m||45)*(t.s||1))+'</td><td>$'+(t.p||0)+'</td></tr>';
  }).join("");
  calcPre();
}

function calcPre(){
  const on = PRE.filter(r=>r.on);
  const tot = on.reduce((a,r)=>a+(T(r.t)?.p||0),0);
  const ses = on.reduce((a,r)=>a+(T(r.t)?.s||1),0);
  const min = on.reduce((a,r)=>a+((T(r.t)?.m||45)*(T(r.t)?.s||1)),0);
  const prDesc=document.getElementById("prDesc"); if(prDesc) prDesc.textContent=on.length;
  const prSes=document.getElementById("prSes"); if(prSes) prSes.textContent=ses;
  const prMin=document.getElementById("prMin"); if(prMin) prMin.textContent=min+" min ("+(min/60).toFixed(1)+" h)";
  const prTot=document.getElementById("prTot"); if(prTot) prTot.textContent=tot+" USD";
  const prSub=document.getElementById("prSub"); if(prSub) prSub.textContent=on.length+" seleccionados · $"+tot;
}

async function guardarPre(){
  const pid=document.getElementById('prePac').value;
  if(!pid){ toast('Selecciona un paciente'); return; }
  const items=PRE.filter(r=>r.on).map(r=>({tratamiento:T(r.t).n,precio:T(r.t).p,sesiones:T(r.t).s}));
  if(!items.length){ toast('Selecciona al menos una consulta o servicio'); return; }
  const total=PRE.filter(r=>r.on).reduce((a,r)=>a+T(r.t).p,0);
  try{
    await API.post('presupuestos',{paciente_id:+pid,items,total});
    toast('Plan de atención guardado');
    if(typeof cargarPresupuestos==='function') cargarPresupuestos();
  }catch(e){ toast('Error: '+e.message); }
}

function fillPrePac(){
  const sel=document.getElementById('prePac'); if(!sel) return;
  sel.innerHTML='<option value="">Seleccionar paciente...</option>'+PAC.map(p=>'<option value="'+p.id+'">'+p.n+' '+p.a+' · '+p.ci+'</option>').join('');
}

async function enviarPre(){
  const pid=document.getElementById('prePac').value;
  if(!pid){ toast('Selecciona un paciente'); return; }
  const p=P(pid);
  const tel=p?.tel||p?.telefono;
  if(!tel){ toast('Paciente sin teléfono'); return; }
  try{
    const totalEl = document.getElementById('prTot');
    const total = totalEl ? totalEl.textContent.replace(' USD', '').trim() : '0';
    const msg = 'Hola ' + NP(pid) + ', te compartimos el presupuesto de tu plan de atención psiquiátrica con la Dra. Ariagnes Corona. Total estimado: $' + total + '.';
    await API.post('whatsapp/send',{telefono:tel,mensaje:msg});
    toast('Presupuesto enviado por WhatsApp');
  }catch(e){ toast('Error: '+e.message); }
}

Object.assign(window, { renderPre, calcPre, guardarPre, fillPrePac, enviarPre });
})();
