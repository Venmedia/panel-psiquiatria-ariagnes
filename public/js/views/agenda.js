(function () {
  "use strict";
/* ---------------- AGENDA TELEFÓNICA ---------------- */
let AGENDA = [];

async function cargarAgenda(q = '') {
  const tbody = document.getElementById('agendaBody');
  const countEl = document.getElementById('agendaCount');
  if (tbody && (!tbody.innerHTML.trim() || q)) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--text2)">Cargando contactos...</td></tr>';
  }
  try {
    const url = q ? `agenda?q=${encodeURIComponent(q)}` : 'agenda';
    const res = await API.get(url);
    if (res.ok) {
      AGENDA = res.contactos || [];
      if (countEl) countEl.textContent = `${AGENDA.length} contactos`;
      renderAgenda(AGENDA);
    }
  } catch(e) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--red)">Error cargando agenda: ${e.message}</td></tr>`;
  }
}

function renderAgenda(lista) {
  const tbody = document.getElementById('agendaBody');
  if (!tbody) return;
  const items = lista || AGENDA;
  if (!items.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:32px;color:var(--text2)">No se encontraron contactos en la agenda. Pulsa <b>"🔄 Sincronizar con WhatsApp"</b> para importar contactos.</td></tr>';
    return;
  }

  tbody.innerHTML = items.map(c => {
    const nombre = c.push_name || c.name || 'Sin Nombre';
    const iniciales = (nombre || '??').slice(0, 2).toUpperCase();
    const tel = c.telefono || '';
    const esPaciente = !!c.paciente_id;
    const pacBadge = esPaciente 
      ? `<span class="tag t-green" style="cursor:pointer" onclick="openPacById(${c.paciente_id})" title="Ver historia clínica">✓ Paciente Registrado</span>`
      : `<span class="tag" style="opacity:.8">Solo en Agenda</span>`;
    
    const botonAccionPac = esPaciente
      ? `<button class="btn sm" onclick="openPacById(${c.paciente_id})" title="Abrir ficha clínica">📂 Ficha</button>`
      : `<button class="btn sm pri" onclick="abrirModalConvertir(${c.id})" title="Crear ficha de paciente para este contacto">+ Crear Paciente</button>`;

    const fechaAct = c.updated_at ? fCorta(c.updated_at.slice(0, 10)) : '—';

    return `<tr>
      <td>
        <div style="display:flex;align-items:center;gap:10px">
          <div class="av" style="width:34px;height:34px;flex:0 0 34px;font-size:12px">${iniciales}</div>
          <div>
            <div style="font-weight:600;font-size:13.5px">${escapeHtml(nombre)}</div>
            ${c.name && c.name !== c.push_name ? `<div class="muted" style="font-size:11px">${escapeHtml(c.name)}</div>` : ''}
          </div>
        </div>
      </td>
      <td>
        <span style="font-family:monospace;font-size:13px">+${escapeHtml(tel)}</span>
      </td>
      <td>${pacBadge}</td>
      <td style="font-size:12px;color:var(--text2)">${fechaAct}</td>
      <td>
        <div style="display:flex;gap:6px;align-items:center">
          ${botonAccionPac}
          <button class="btn sm" onclick="abrirChatEvoPorTel('${tel}')" title="Abrir chat de WhatsApp">💬 Chat</button>
          <button class="btn ico sm" onclick="abrirEditarContacto(${c.id})" title="Editar contacto">✏️</button>
          <button class="btn ico sm" onclick="eliminarContactoAgenda(${c.id})" title="Eliminar de agenda" style="color:var(--red)">🗑️</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

window.sincronizarAgendaDesdeWA = async function(btn) {
  const origText = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = '⏳ Sincronizando...'; }
  toast('📱 Sincronizando agenda de WhatsApp...');
  try {
    const res = await API.post('agenda/sync', {});
    if (res.ok) {
      toast(`✅ Sincronización completa: ${res.contactosDirectos || res.totalContactosWA} contactos en agenda`);
      await cargarAgenda();
    } else {
      toast('❌ Error: ' + (res.error || 'No se pudo sincronizar'));
    }
  } catch(e) {
    toast('❌ Error: ' + e.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = origText || '🔄 Sincronizar con WhatsApp'; }
  }
};

function abrirModalNuevoContacto() {
  document.getElementById('cId').value = '';
  document.getElementById('cNombre').value = '';
  document.getElementById('cTel').value = '';
  document.getElementById('mContactoT').textContent = 'Nuevo Contacto en Agenda';
  openM('mNuevoContacto');
}

function abrirEditarContacto(id) {
  const c = AGENDA.find(x => x.id === id);
  if (!c) return;
  document.getElementById('cId').value = c.id;
  document.getElementById('cNombre').value = c.push_name || c.name || '';
  document.getElementById('cTel').value = c.telefono || '';
  document.getElementById('mContactoT').textContent = 'Editar Contacto de Agenda';
  openM('mNuevoContacto');
}

async function guardarContactoAgenda() {
  const id = document.getElementById('cId').value;
  const nombre = document.getElementById('cNombre').value.trim();
  const telefono = document.getElementById('cTel').value.trim();
  if (!telefono) { toast('El teléfono es obligatorio'); return; }

  try {
    if (id) {
      await API.patch(`agenda/${id}`, { push_name: nombre, telefono });
      toast('✅ Contacto actualizado');
    } else {
      await API.post('agenda', { nombre, telefono });
      toast('✅ Contacto agregado a la agenda');
    }
    closeM('mNuevoContacto');
    cargarAgenda();
  } catch(e) {
    toast('❌ Error: ' + e.message);
  }
}

async function eliminarContactoAgenda(id) {
  if (!confirm('¿Deseas eliminar este contacto de la agenda telefónica?')) return;
  try {
    await API.delete(`agenda/${id}`);
    toast('Contacto eliminado de la agenda');
    cargarAgenda();
  } catch(e) {
    toast('❌ Error eliminando: ' + e.message);
  }
}

function abrirModalConvertir(id) {
  const c = AGENDA.find(x => x.id === id);
  if (!c) return;
  document.getElementById('convContactoId').value = c.id;
  
  let nombreLimpio = (c.push_name || c.name || '').replace(/[\(\)\[\]\{\}]/g, ' ').replace(/\s+/g, ' ').trim();
  let primerNombre = 'Paciente';
  let apellido = '';

  if (nombreLimpio && !/^[\d\s\+\-\.]+$/.test(nombreLimpio)) {
    const partes = nombreLimpio.split(' ').filter(Boolean);
    if (partes.length >= 2) {
      primerNombre = partes.slice(0, Math.ceil(partes.length / 2)).join(' ');
      apellido = partes.slice(Math.ceil(partes.length / 2)).join(' ');
    } else if (partes.length === 1) {
      primerNombre = partes[0];
      apellido = '';
    }
  }

  document.getElementById('convNombre').value = primerNombre;
  document.getElementById('convApellido').value = apellido;
  document.getElementById('convCedula').value = '';
  document.getElementById('convNac').value = '';
  document.getElementById('convTel').value = '+' + (c.telefono || '');
  document.getElementById('convDoc').value = 'md';
  openM('mConvertirContacto');
}

async function ejecutarConversionPaciente() {
  const contacto_id = document.getElementById('convContactoId').value;
  const nombre = document.getElementById('convNombre').value.trim();
  const apellido = document.getElementById('convApellido').value.trim();
  const cedula = document.getElementById('convCedula').value.trim();
  const fecha_nacimiento = document.getElementById('convNac').value;
  const edad = fecha_nacimiento ? calcularEdad(fecha_nacimiento) : null;
  const doc_id = document.getElementById('convDoc').value;

  if (!nombre) { toast('El nombre es obligatorio'); return; }

  try {
    toast('Creando ficha de paciente...');
    const res = await API.post('agenda/convert', { contacto_id, nombre, apellido, cedula, fecha_nacimiento, edad, doc_id });
    if (res.ok) {
      toast('✅ Paciente registrado con éxito');
      closeM('mConvertirContacto');
      await syncDB();
      await cargarAgenda();
      if (res.paciente_id) {
        openPacById(res.paciente_id);
      }
    } else {
      toast('❌ Error: ' + (res.error || 'No se pudo crear el paciente'));
    }
  } catch(e) {
    toast('❌ Error: ' + e.message);
  }
}

function abrirChatEvoPorTel(tel) {
  const t = String(tel || '').replace(/\D/g, '');
  go('chat');
  const chats = (window.ClinidentWhatsapp && window.ClinidentWhatsapp.chats) || [];
  if (chats.length) {
    const idx = chats.findIndex(c => telefonoDeJid(c.telefono || c.jid).slice(-10) === t.slice(-10));
    if (idx !== -1) {
      abrirChatEvo(idx);
      return;
    }
  }
  const jid = t + '@s.whatsapp.net';
  if (window.ClinidentWhatsapp) window.ClinidentWhatsapp.openJid = jid;
  document.getElementById('chNm').textContent = '+' + t;
  document.getElementById('chPh').textContent = '+' + t;
  cargarChatsEvo();
}

  Object.assign(window, {
    cargarAgenda,
    renderAgenda,
    abrirModalNuevoContacto,
    abrirEditarContacto,
    guardarContactoAgenda,
    eliminarContactoAgenda,
    abrirModalConvertir,
    ejecutarConversionPaciente,
    abrirChatEvoPorTel
  });
})();