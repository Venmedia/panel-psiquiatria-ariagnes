(function () {
  "use strict";

let editingTraId = null;

function renderTra(){
  const body = document.getElementById("traBody");
  if (body) {
    body.innerHTML = TRAT.map(t =>
      '<tr><td><b>'+t.n+'</b></td><td><span class="tag">'+t.c+'</span></td><td class="nw"><b>'+t.m+'</b> min</td>'+
      '<td>'+t.b+' min</td><td>'+t.s+'</td><td>$'+t.p+'</td>'+
      '<td><button class="btn sm" style="color:#ff5252" onclick="delTra(\''+t.id+'\')">✕</button> <button class="btn sm" style="color:var(--pri)" onclick="editTra(\''+t.id+'\')">✎</button></td></tr>'
    ).join("");
  }
  const npT = document.getElementById("npT");
  if (npT) npT.innerHTML = TRAT.map(t => '<option value="'+t.id+'">'+t.n+' · '+t.m+' min</option>').join("");
}

async function addTra(){
  const n = document.getElementById("ntN").value.trim();
  if (!n) { toast("Ponle nombre al tipo de consulta"); return; }
  const t = {
    id: editingTraId || ("p" + (TRAT.length + 40)),
    n,
    c: document.getElementById("ntC").value,
    m: +document.getElementById("ntM").value || 45,
    b: 10,
    s: +document.getElementById("ntS").value || 1,
    p: +document.getElementById("ntP").value || 40,
    e: ''
  };
  try {
    if (editingTraId) {
      await API.patch('tratamientos/' + editingTraId, { nombre: t.n, categoria: t.c, minutos: t.m, buffer: t.b, sesiones: t.s, precio: t.p });
      const ti = TRAT.findIndex(x => x.id === editingTraId);
      if (ti !== -1) TRAT[ti] = t;
      editingTraId = null;
      toast('Servicio actualizado');
    } else {
      await API.post('tratamientos', { id: t.id, nombre: t.n, categoria: t.c, minutos: t.m, buffer: t.b, sesiones: t.s, precio: t.p });
      TRAT.push(t);
      toast('Tipo de consulta agregado al catálogo');
    }
    closeM("mTra");
    renderTra();
    if (typeof renderPre === 'function') renderPre();
    document.getElementById("ntN").value = "";
    const btn = document.querySelector('#mTra button.btn.pri');
    if (btn) btn.innerHTML = 'Guardar servicio';
  } catch(e) { toast('Error: ' + e.message); }
}

function editTra(id){
  const t = TRAT.find(x => x.id === id);
  if (!t) return;
  editingTraId = id;
  document.getElementById("ntN").value = t.n;
  document.getElementById("ntC").value = t.c;
  document.getElementById("ntM").value = t.m;
  document.getElementById("ntS").value = t.s;
  document.getElementById("ntP").value = t.p;
  const btn = document.querySelector('#mTra button.btn.pri');
  if (btn) btn.innerHTML = 'Actualizar servicio';
  openM("mTra");
}

async function delTra(id){
  if (!confirm('¿Eliminar este tipo de consulta del catálogo?')) return;
  try {
    await API.delete('tratamientos/' + id);
    TRAT = TRAT.filter(t => t.id !== id);
    renderTra();
    if (typeof renderPre === 'function') renderPre();
    toast('Eliminado del catálogo');
  } catch(e) { toast('Error: ' + e.message); }
}

Object.assign(window, { renderTra, addTra, editTra, delTra });
})();
