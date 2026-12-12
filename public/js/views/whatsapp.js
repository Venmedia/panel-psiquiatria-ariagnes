(function () {
  'use strict';

  const state = {
    chats: [],
    openJid: null,
    openChat: null,
    activeFilter: 'todos',
    searchQuery: '',
    messages: [],
    audioPlayer: {
      audio: null,
      msgId: null,
      isPlaying: false
    },
    sse: null,
    pollTimer: null,
    isSubmitting: false,
    presence: {}
  };

  function S() { return window.ClinidentState || {}; }
  function API() { return window.API; }
  
  function esc(v) {
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(String(v ?? ''));
    return String(v ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
  }

  function telefonoDeJid(jid) {
    return String(jid || '').split('@')[0].replace(/\D/g, '');
  }

  function jidCoincide(a, b) {
    const ta = telefonoDeJid(a).slice(-10);
    const tb = telefonoDeJid(b).slice(-10);
    return !!ta && !!tb && ta === tb;
  }

  function pacientePorTel(tel) {
    const t = String(tel || '').replace(/\D/g, '');
    if (!t) return null;
    return (S().PAC || []).find(p => String(p.tel || '').replace(/\D/g, '').slice(-10) === t.slice(-10)) || null;
  }

  function estadoControlChat(c) {
    return c && c.control && c.control.estado === 'humano' ? 'humano' : 'bot';
  }

  function formatearHora(isoString) {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true });
    } catch(e) {
      return '';
    }
  }

  function formatearFechaCabecera(isoString) {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      const hoy = new Date();
      const ayer = new Date();
      ayer.setDate(hoy.getDate() - 1);

      if (d.toDateString() === hoy.toDateString()) return 'Hoy';
      if (d.toDateString() === ayer.toDateString()) return 'Ayer';

      return d.toLocaleDateString('es-VE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    } catch(e) {
      return '';
    }
  }

  function formatearFechaItemChat(isoString) {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      const hoy = new Date();
      const ayer = new Date();
      ayer.setDate(hoy.getDate() - 1);

      if (d.toDateString() === hoy.toDateString()) {
        return d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true });
      }
      if (d.toDateString() === ayer.toDateString()) return 'Ayer';
      
      const difDias = Math.floor((hoy - d) / (1000 * 60 * 60 * 24));
      if (difDias < 7) {
        return d.toLocaleDateString('es-VE', { weekday: 'short' });
      }
      return d.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: '2-digit' });
    } catch(e) {
      return '';
    }
  }

  function toast(msg) {
    if (typeof window.toast === 'function') window.toast(msg);
  }

  function formatearTelefonoDisplay(tel) {
    if (!tel) return '';
    const clean = String(tel).replace(/\D/g, '');
    if (clean.startsWith('58') && clean.length === 12) {
      return `+58 ${clean.slice(2, 5)} ${clean.slice(5, 8)} ${clean.slice(8)}`;
    }
    if (clean.length === 11 && clean.startsWith('0')) {
      return `${clean.slice(0, 4)} ${clean.slice(4, 7)} ${clean.slice(7)}`;
    }
    if (clean.length === 10) {
      return `0${clean.slice(0, 3)} ${clean.slice(3, 6)} ${clean.slice(6)}`;
    }
    return `+${clean}`;
  }

  function esNombrePersonaValido(n) {
    if (!n || typeof n !== 'string') return false;
    const t = n.trim();
    const s = t.toLowerCase();
    if (!s || ['você', 'voce', 'you', 'null', 'undefined', '—', '?'].includes(s)) return false;
    if (/^\+?\d[\d\s\-()]{5,}$/.test(t)) return false;
    return true;
  }

  function etiquetaContacto(c) {
    if (c && c.telefono && !String(c.telefono).includes('@') && c.telefono.length <= 13) {
      return formatearTelefonoDisplay(c.telefono);
    }
    const jidRef = String(c?.jidReal || c?.jid || '');
    if (jidRef.includes('@s.whatsapp.net')) {
      const tel = telefonoDeJid(jidRef);
      if (tel) return formatearTelefonoDisplay(tel);
    }
    if ((c && c.lid) || String(c?.jid || '').includes('@lid')) {
      return 'Número oculto (@lid)';
    }
    const tel = telefonoDeJid(jidRef);
    return tel ? formatearTelefonoDisplay(tel) : 'Sin número resuelto';
  }

  function telefonoEnvioChat(chat) {
    if (!chat) return '';
    const candidatos = [chat.telefono, chat.jidReal, chat.jid].filter(Boolean);
    for (const v of candidatos) {
      const s = String(v);
      if (!s.includes('@s.whatsapp.net') && s.includes('@')) continue;
      const digits = s.replace(/\D/g, '');
      if (digits.length >= 8) return digits;
    }
    return '';
  }

  function presenciaActiva(jid) {
    const tel = telefonoDeJid(jid).slice(-10);
    const p = tel ? state.presence[tel] : null;
    if (!p || !p.until || p.until < Date.now()) return null;
    return p.label || 'escribiendo...';
  }

  // ── Renderizado de la lista de chats ──
  function renderChatsEvo() {
    const list = document.getElementById('waChatList') || document.getElementById('cvList');
    if (!list) return;

    const q = (state.searchQuery || '').toLowerCase().trim();
    const f = state.activeFilter || 'todos';

    const chatsFiltrados = state.chats.filter(c => {
      const tel = c.telefono || telefonoDeJid(c.jidReal || c.jid);
      const pacNom = c.paciente ? `${c.paciente.nombre || ''} ${c.paciente.apellido || ''}` : '';
      const agNom = c.agenda ? `${c.agenda.nombre || ''} ${c.agenda.apellido || ''}` : '';
      const texto = [c.nombre, tel, c.ultimo, pacNom, agNom].join(' ').toLowerCase();

      if (q && !texto.includes(q)) return false;
      if (f === 'bot' && (c.botGlobalActivo === false || estadoControlChat(c) !== 'bot')) return false;
      if (f === 'humano' && (c.botGlobalActivo !== false && estadoControlChat(c) !== 'humano')) return false;
      if (f === 'no_leidos' && !(Number(c.unread) > 0)) return false;
      if (f === 'pacientes' && !c.paciente) return false;
      if (f === 'agenda') return false; // Se muestran abajo desde agenda
      return true;
    });

    // Contactos de agenda/WhatsApp coincidentes si busca o si activa filtro 'agenda'
    let contactosAgendaHtml = '';
    if ((q || f === 'agenda') && _contactosCache && _contactosCache.length) {
      const matchingContactos = q
        ? _contactosCache.filter(c => c.nombre.toLowerCase().includes(q) || c.telefono.includes(q)).slice(0, 80)
        : _contactosCache.slice(0, 200);

      if (matchingContactos.length) {
        contactosAgendaHtml = `
          <div style="padding:10px 14px 4px; font-size:11px; font-weight:700; color:var(--wa-text-secondary); text-transform:uppercase; letter-spacing:0.5px;">
            📇 Contactos sincronizados (${_contactosCache.length})
          </div>
          ${matchingContactos.map(c => {
            const isSelected = c.jid === state.openJid;
            const iniciales = (c.nombre || '?').slice(0, 2).toUpperCase();
            const telFmt = formatearTelefonoDisplay(c.telefono);
            const tagColor = c.tipo === 'paciente' ? '#00d4ff' : (c.tipo === 'agenda' ? '#00e676' : '#a78bfa');
            const tagBg = c.tipo === 'paciente' ? 'rgba(0,212,255,0.15)' : (c.tipo === 'agenda' ? 'rgba(0,230,118,0.15)' : 'rgba(167,139,250,0.15)');
            const tagLabel = c.tipo === 'paciente' ? 'Paciente' : (c.tipo === 'agenda' ? 'Agenda' : 'WhatsApp');
            return `
              <div class="wa-chat-item ${isSelected ? 'active' : ''}" onclick="ClinidentWhatsapp.seleccionarContactoNuevoChat('${esc(c.jid)}', '${esc(c.nombre)}', '${esc(c.telefono)}')">
                <div class="wa-chat-avatar">${iniciales}</div>
                <div class="wa-chat-info">
                  <div class="wa-chat-top-row">
                    <div class="wa-chat-name">${esc(c.nombre)}</div>
                    <span style="font-size:10px; font-weight:600; padding:1px 5px; border-radius:4px; background:${tagBg}; color:${tagColor};">
                      ${tagLabel}
                    </span>
                  </div>
                  <div class="wa-chat-bottom-row">
                    <div class="wa-chat-last-msg">${telFmt} · Toca para chatear</div>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        `;
      }
    }

    if (!chatsFiltrados.length && !contactosAgendaHtml) {
      list.innerHTML = `
        <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; padding:40px 20px; color:var(--wa-text-secondary); text-align:center;">
          <div style="font-size:32px; margin-bottom:8px">💬</div>
          <div style="font-size:14px; font-weight:600">No hay conversaciones</div>
          <div style="font-size:12px; opacity:0.8; margin-top:4px">No se encontraron chats ni contactos con el filtro actual.</div>
        </div>
      `;
      return;
    }

    let chatsHtml = chatsFiltrados.map((c, idx) => {
      const isSelected = c.jid === state.openJid;
      const tel = c.telefono || '';
      const telFmt = etiquetaContacto(c);
      let nombre = c.nombre;
      if (!esNombrePersonaValido(nombre)) {
        nombre = c.paciente ? `${c.paciente.nombre} ${c.paciente.apellido || ''}`.trim() : (c.agenda ? `${c.agenda.nombre} ${c.agenda.apellido || ''}`.trim() : telFmt);
      }
      const iniciales = (nombre || '?').slice(0, 2).toUpperCase();
      const hora = formatearFechaItemChat(c.ts);
      const unreadCount = Number(c.unread) || 0;
      const esBot = window._botEnabled !== false && c.botGlobalActivo !== false && estadoControlChat(c) === 'bot';

      let iconoTipo = '';
      if (c.ultimoTipo === 'image') iconoTipo = '📷 ';
      else if (c.ultimoTipo === 'audio') iconoTipo = '🎙️ ';
      else if (c.ultimoTipo === 'document') iconoTipo = '📄 ';
      else if (c.ultimoTipo === 'video') iconoTipo = '🎥 ';
      else if (c.ultimoTipo === 'sticker') iconoTipo = '🎭 ';

      let tickHtml = '';
      if (c.fromMe) {
        tickHtml = '<span class="wa-tick grey">✓✓</span> ';
      }

      let badgeTipo = '';
      if (c.paciente) badgeTipo = '<span style="font-size:10px; background:rgba(0,212,255,0.15); color:#00d4ff; padding:1px 5px; border-radius:4px; margin-left:4px">Paciente</span>';
      else if (c.agenda) badgeTipo = '<span style="font-size:10px; background:rgba(0,230,118,0.15); color:#00e676; padding:1px 5px; border-radius:4px; margin-left:4px">Agenda</span>';

      return `
        <div class="wa-chat-item ${isSelected ? 'active' : ''} ${unreadCount > 0 ? 'has-unread' : ''}" onclick="ClinidentWhatsapp.abrirChatEvoPorJid('${esc(c.jid)}')">
          <div class="wa-chat-avatar">
            ${c.profilePic ? `<img src="${esc(c.profilePic)}" alt="">` : iniciales}
            <div class="wa-bot-badge" title="${esBot ? 'PsicoBot IA activo' : 'Atención manual'}">${esBot ? '🤖' : '👩‍⚕️'}</div>
          </div>
          <div class="wa-chat-info">
            <div class="wa-chat-top-row">
              <div class="wa-chat-name">${esc(nombre)} ${badgeTipo}</div>
              <div class="wa-chat-time">${hora}</div>
            </div>
            ${nombre !== telFmt ? `<div style="font-size:11px; color:var(--wa-text-secondary); margin-bottom:2px">${esc(telFmt)}</div>` : ''}
            <div class="wa-chat-bottom-row">
              <div class="wa-chat-last-msg">
                ${tickHtml}${iconoTipo}${esc(c.ultimo || 'Inicia una conversación')}
              </div>
              ${unreadCount > 0 ? `<div class="wa-unread-badge">${unreadCount}</div>` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');

    list.innerHTML = chatsHtml + contactosAgendaHtml;
  }

  // ── Filtrado rápido ──
  function setFiltroChats(filtro) {
    state.activeFilter = filtro;
    document.querySelectorAll('.wa-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === filtro);
    });
    renderChatsEvo();
  }

  function setBusquedaChats(query) {
    state.searchQuery = query || '';
    renderChatsEvo();
  }

  // ── Cargar chats desde backend ──
  async function cargarChatsEvo(silencioso) {
    try {
      const r = await API().get('whatsapp/chats-evo?limit=500');
      if (!r.ok || !r.chats) throw new Error(r.error || 'Error en respuesta');
      state.chats = r.chats;
      renderChatsEvo();

      if (!_contactosCache || _contactosCache.length < 10) {
        API().get('whatsapp/contactos').then(rc => {
          if (rc && rc.ok && Array.isArray(rc.contactos)) _contactosCache = rc.contactos;
        }).catch(() => {});
      }

      // Si hay un chat pendiente por abrir
      if (state.pendingOpen) {
        const target = state.pendingOpen;
        state.pendingOpen = null;
        abrirChatEvoPorJid(target);
      } else if (state.openJid) {
        // Actualizar datos del chat abierto
        const actualizado = state.chats.find(x => x.jid === state.openJid || jidCoincide(x.jidReal || x.jid, state.openJid));
        if (actualizado) {
          state.openChat = actualizado;
          actualizarCabeceraChat();
        }
      } else if (state.chats.length > 0 && window.innerWidth > 768) {
        // Auto-abrir la primera conversación para visualización inmediata
        abrirChatEvoPorJid(state.chats[0].jid, true);
      }
    } catch(e) {
      if (!silencioso) {
        console.error('[WhatsApp Web] Error cargando chats:', e);
      }
    }
  }

  // ── Abrir Chat ──
  async function abrirChatEvoPorJid(jid, silencioso) {
    if (!jid) return;
    state.openJid = jid;
    state.openChat = state.chats.find(x => x.jid === jid || x.jidOriginal === jid || x.jidReal === jid || jidCoincide(x.jidReal || x.jid, jid)) || { jid, telefono: telefonoDeJid(jid), nombre: jid };

    // En móviles, mostrar el chat principal
    const mainChatEl = document.querySelector('.wa-main-chat');
    const sidebarEl = document.querySelector('.wa-sidebar');
    if (mainChatEl) mainChatEl.classList.add('show-mobile');
    if (sidebarEl) sidebarEl.classList.add('hide-mobile');

    actualizarCabeceraChat();
    actualizarPanelContextoPaciente();
    renderChatsEvo();

    // Marcar como leído en backend
    API().post('whatsapp/marcar-leido', { jid }).catch(() => {});
    if (state.openChat.unread) state.openChat.unread = 0;

    // Cargar mensajes
    await cargarMensajesChat(jid, silencioso);
  }

  function volverAListaMovil() {
    const mainChatEl = document.querySelector('.wa-main-chat');
    const sidebarEl = document.querySelector('.wa-sidebar');
    if (mainChatEl) mainChatEl.classList.remove('show-mobile');
    if (sidebarEl) sidebarEl.classList.remove('hide-mobile');
    state.openJid = null;
    state.openChat = null;
    renderChatsEvo();
  }

  // ── Actualizar cabecera del chat abierto ──
  function actualizarCabeceraChat() {
    const c = state.openChat;
    if (!c) return;

    const tel = c.telefono || '';
    const telFmt = etiquetaContacto(c);
    let nombre = c.nombre;
    if (!esNombrePersonaValido(nombre)) {
      nombre = c.paciente ? `${c.paciente.nombre} ${c.paciente.apellido || ''}`.trim() : (c.agenda ? `${c.agenda.nombre} ${c.agenda.apellido || ''}`.trim() : telFmt);
    }
    const esBot = estadoControlChat(c) === 'bot';
    const botGlobal = window._botEnabled !== false && c.botGlobalActivo !== false;

    const elAv = document.getElementById('waHeaderAvatar');
    const elNm = document.getElementById('waHeaderName');
    const elSt = document.getElementById('waHeaderStatus');
    const elBanner = document.getElementById('waBotBanner');
    const elBannerTx = document.getElementById('waBotBannerText');
    const elToggleBtn = document.getElementById('waBotToggleBtn');

    if (elAv) elAv.textContent = (nombre || '?').slice(0, 2).toUpperCase();
    if (elNm) elNm.textContent = nombre;
    if (elSt) {
      const presencia = presenciaActiva(c.jidReal || c.jid);
      if (presencia) {
        elSt.textContent = presencia;
      } else if (c.paciente) {
        elSt.textContent = `Paciente: ${c.paciente.nombre} ${c.paciente.apellido || ''} · CI: ${c.paciente.cedula || c.paciente.ci || 'S/C'} · ${telFmt}`;
      } else if (c.agenda) {
        elSt.textContent = `Contacto de Agenda · ${telFmt}`;
      } else {
        elSt.textContent = `WhatsApp · ${telFmt}`;
      }
    }

    if (elBanner && elBannerTx && elToggleBtn) {
      elBanner.style.display = 'flex';
      if (!botGlobal) {
        elBanner.className = 'wa-bot-banner mode-human';
        elBannerTx.innerHTML = '👩‍⚕️ <b>Modo Manual Activo:</b> PsicoBot está apagado globalmente. Puedes responder directamente.';
        elToggleBtn.innerHTML = '⚙️ Configuración';
        elToggleBtn.onclick = () => { if (typeof window.go === 'function') window.go('cfg'); };
      } else if (esBot) {
        elBanner.className = 'wa-bot-banner mode-bot';
        elBannerTx.innerHTML = '🤖 <b>PsicoBot IA activo:</b> El asistente virtual está respondiendo automáticamente a este paciente.';
        elToggleBtn.innerHTML = '👩‍⚕️ Tomar Control (Pausar Bot)';
        elToggleBtn.onclick = () => ClinidentWhatsapp.alternarControlDentiBot();
      } else {
        elBanner.className = 'wa-bot-banner mode-human';
        elBannerTx.innerHTML = '👩‍⚕️ <b>Control Manual de la Especialista:</b> PsicoBot está pausado en esta conversación.';
        elToggleBtn.innerHTML = '🤖 Devolver a PsicoBot';
        elToggleBtn.onclick = () => ClinidentWhatsapp.alternarControlDentiBot();
      }
    }
  }

  // ── Cargar mensajes del chat ──
  async function cargarMensajesChat(jid, silencioso) {
    const box = document.getElementById('waMessagesContainer') || document.getElementById('msgs');
    if (!box) return;

    if (!silencioso && (!state.messages || !state.messages.length || state.openJid !== jid)) {
      box.innerHTML = `
        <div style="display:flex; justify-content:center; align-items:center; height:100%; color:var(--wa-text-secondary); font-size:13px;">
          ⏳ Cargando mensajes en tiempo real...
        </div>
      `;
    }

    try {
      const r = await API().get('whatsapp/chats-evo/messages?jid=' + encodeURIComponent(jid) + '&limit=1000&sync=' + (silencioso ? '0' : '1'));
      if (!r.ok) throw new Error(r.error || 'Error al obtener mensajes');

      const nuevosMsgs = r.messages || [];
      const hayCambios = nuevosMsgs.length !== state.messages.length ||
        (nuevosMsgs.length > 0 && state.messages.length > 0 && nuevosMsgs[nuevosMsgs.length-1].ts !== state.messages[state.messages.length-1].ts);

      if (hayCambios || !silencioso) {
        state.messages = nuevosMsgs;
        renderMensajes(box, state.messages);
      }
    } catch(e) {
      if (!silencioso) {
        box.innerHTML = `<div style="padding:20px; color:var(--red); text-align:center; font-size:13px;">Error: ${esc(e.message)}</div>`;
      }
    }
  }

  // ── Renderizar burbujas de mensajes estilo WhatsApp Web ──
  function renderMensajes(container, msgs) {
    if (!container) return;

    if (!msgs || !msgs.length) {
      container.innerHTML = `
        <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--wa-text-secondary); text-align:center;">
          <div style="background:var(--wa-bg-header); padding:10px 18px; border-radius:8px; font-size:12.5px; box-shadow:0 1px 3px rgba(0,0,0,0.3)">
            🔒 Los mensajes están protegidos de extremo a extremo. Nadie fuera de este chat puede verlos.
          </div>
        </div>
      `;
      return;
    }

    let html = '';
    let lastDateStr = '';

    msgs.forEach((m, i) => {
      const msgDateStr = formatearFechaCabecera(m.ts);
      if (msgDateStr && msgDateStr !== lastDateStr) {
        html += `<div class="wa-date-divider">${esc(msgDateStr)}</div>`;
        lastDateStr = msgDateStr;
      }

      const isOut = !!m.fromMe;
      const hora = formatearHora(m.ts);
      const tipo = (m.tipo || 'text').toLowerCase();

      let contenidoHtml = '';

      // 1. Audio / Nota de voz
      if (tipo === 'audio' || (m.mimeType && m.mimeType.includes('audio'))) {
        const audioUrl = m.mediaUrl || '';
        const msgUniqueId = m.msgId || `audio_${i}`;
        contenidoHtml = `
          <div class="wa-audio-player" id="waAudio_${msgUniqueId}">
            <div class="wa-audio-avatar">
              <span>🎙️</span>
              <span class="wa-audio-mic-badge">🟢</span>
            </div>
            <button class="wa-audio-play-btn" onclick="ClinidentWhatsapp.toggleAudio('${esc(audioUrl)}', '${esc(msgUniqueId)}')">
              <span id="waPlayIco_${msgUniqueId}">▶️</span>
            </button>
            <div class="wa-audio-waveform-wrap">
              <input type="range" class="wa-audio-slider" id="waSeek_${msgUniqueId}" value="0" min="0" max="100" onchange="ClinidentWhatsapp.seekAudio(this.value)">
              <div class="wa-audio-time" id="waTime_${msgUniqueId}">Nota de voz</div>
            </div>
          </div>
        `;
      }
      // 2. Imagen / Foto
      else if (tipo === 'image' || (m.mimeType && m.mimeType.includes('image'))) {
        const imgUrl = m.mediaUrl || '';
        contenidoHtml = `
          <div class="wa-img-card" onclick="window.open('${esc(imgUrl)}')">
            <img src="${esc(imgUrl)}" alt="Imagen de WhatsApp" loading="lazy">
          </div>
          ${m.caption || m.texto ? `<div class="wa-msg-text">${esc(m.caption || m.texto)}</div>` : ''}
        `;
      }
      // 3. Documento / PDF
      else if (tipo === 'document' || (m.mimeType && m.mimeType.includes('pdf'))) {
        const docUrl = m.mediaUrl || '';
        const docName = m.texto || m.caption || 'Documento PDF';
        contenidoHtml = `
          <div class="wa-doc-card" onclick="${docUrl ? `window.open('${esc(docUrl)}')` : ''}">
            <div class="wa-doc-icon">📄</div>
            <div class="wa-doc-info">
              <div class="wa-doc-name">${esc(docName)}</div>
              <div class="wa-doc-meta">${docUrl ? 'Clic para descargar' : 'Documento adjunto'}</div>
            </div>
          </div>
        `;
      }
      // 4. Sticker
      else if (tipo === 'sticker') {
        contenidoHtml = `<img src="${esc(m.mediaUrl || '')}" style="max-width:120px; max-height:120px; display:block;" alt="Sticker">`;
      }
      // 5. Texto regular
      else {
        contenidoHtml = `<div class="wa-msg-text">${esc(m.texto || '')}</div>`;
      }

      let tickHtml = '';
      if (isOut) {
        tickHtml = `<span class="wa-tick blue" title="Entregado">✓✓</span>`;
      }

      html += `
        <div class="wa-msg-bubble ${isOut ? 'outgoing' : 'incoming'}">
          ${!isOut && m.pushName ? `<div class="wa-msg-author">${esc(m.pushName)}</div>` : ''}
          ${contenidoHtml}
          <div class="wa-msg-meta">
            <span>${hora}</span>
            ${tickHtml}
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
    container.scrollTop = container.scrollHeight;
  }

  // ── Reproductor de Audio / Notas de Voz ──
  function toggleAudio(url, msgId) {
    if (!url) {
      toast('Audio no disponible o expirado');
      return;
    }

    const playIco = document.getElementById(`waPlayIco_${msgId}`);
    const timeEl = document.getElementById(`waTime_${msgId}`);
    const seekEl = document.getElementById(`waSeek_${msgId}`);

    if (state.audioPlayer.audio && state.audioPlayer.msgId === msgId) {
      if (state.audioPlayer.isPlaying) {
        state.audioPlayer.audio.pause();
        state.audioPlayer.isPlaying = false;
        if (playIco) playIco.textContent = '▶️';
      } else {
        state.audioPlayer.audio.play();
        state.audioPlayer.isPlaying = true;
        if (playIco) playIco.textContent = '⏸️';
      }
      return;
    }

    if (state.audioPlayer.audio) {
      state.audioPlayer.audio.pause();
      const prevIco = document.getElementById(`waPlayIco_${state.audioPlayer.msgId}`);
      if (prevIco) prevIco.textContent = '▶️';
    }

    const audio = new Audio(url);
    state.audioPlayer.audio = audio;
    state.audioPlayer.msgId = msgId;
    state.audioPlayer.isPlaying = true;
    if (playIco) playIco.textContent = '⏸️';

    audio.ontimeupdate = () => {
      if (audio.duration && seekEl) {
        seekEl.value = (audio.currentTime / audio.duration) * 100;
        const curM = Math.floor(audio.currentTime / 60);
        const curS = Math.floor(audio.currentTime % 60).toString().padStart(2, '0');
        if (timeEl) timeEl.textContent = `${curM}:${curS}`;
      }
    };

    audio.onended = () => {
      state.audioPlayer.isPlaying = false;
      if (playIco) playIco.textContent = '▶️';
      if (seekEl) seekEl.value = 0;
    };

    audio.play().catch(e => {
      console.warn('Error al reproducir audio:', e);
      state.audioPlayer.isPlaying = false;
      if (playIco) playIco.textContent = '▶️';
    });
  }

  function seekAudio(percent) {
    if (state.audioPlayer.audio && state.audioPlayer.audio.duration) {
      state.audioPlayer.audio.currentTime = (percent / 100) * state.audioPlayer.audio.duration;
    }
  }

  // ── Enviar mensaje de texto ──
  async function enviarMensajeActual() {
    const input = document.getElementById('waChatInput');
    if (!input) return;
    const txt = input.value.trim();
    if (!txt || state.isSubmitting) return;

    if (!state.openJid) {
      toast('Selecciona una conversación primero');
      return;
    }

    const chat = state.openChat;
    const tel = telefonoEnvioChat(chat);
    if (!tel) {
      toast('Este chat no tiene número telefónico resuelto. Puedes leerlo, pero no enviar desde el panel.');
      return;
    }
    const pacId = chat.paciente?.id || pacientePorTel(tel)?.id || null;

    input.value = '';
    state.isSubmitting = true;

    try {
      state.messages.push({
        fromMe: true,
        texto: txt,
        tipo: 'text',
        ts: new Date().toISOString()
      });
      const box = document.getElementById('waMessagesContainer');
      renderMensajes(box, state.messages);

      const r = await API().post('whatsapp/send', {
        telefono: tel,
        texto: txt,
        paciente_id: pacId
      });

      if (!r.ok) throw new Error(r.error || 'Error al enviar');
      
      if (chat.control) chat.control.estado = 'humano';
      actualizarCabeceraChat();
      cargarChatsEvo(true);
    } catch(e) {
      toast('Error enviando mensaje: ' + e.message);
    } finally {
      state.isSubmitting = false;
    }
  }

  // ── Alternar Control Bot / Doctor ──
  async function alternarControlDentiBot() {
    if (!state.openJid) return;
    const chat = state.openChat;
    if (!chat) return;

    const tel = telefonoEnvioChat(chat);
    if (!tel) {
      toast('Este chat no tiene número telefónico resuelto. No se puede pausar/devolver el bot desde aquí.');
      return;
    }
    const actual = estadoControlChat(chat);
    const nuevo = (actual === 'humano') ? 'bot' : 'humano';

    try {
      toast(nuevo === 'humano' ? '👩‍⚕️ Tomando control manual...' : '🤖 Activando PsicoBot IA...');
      const r = await API().post('whatsapp/control', {
        telefono: tel,
        estado: nuevo,
        pause_min: 120,
        tomado_por: 'panel_whatsapp',
        motivo: nuevo === 'humano' ? 'Toma manual desde WhatsApp Web' : 'Devuelto a IA'
      });

      chat.control = r.control || { estado: nuevo };
      actualizarCabeceraChat();
      renderChatsEvo();
      toast(nuevo === 'humano' ? '✓ La especialista tiene el control. PsicoBot pausado.' : '✓ PsicoBot IA activo y respondiendo.');
    } catch(e) {
      toast('Error al cambiar modo de atención: ' + e.message);
    }
  }

  // ── Actualizar Panel Lateral de Información del Paciente ──
  function actualizarPanelContextoPaciente() {
    const drawer = document.getElementById('waPatientDrawer');
    if (!drawer) return;

    const chat = state.openChat;
    if (!chat) {
      drawer.innerHTML = `
        <div style="color:var(--wa-text-secondary); text-align:center; padding:30px 10px; font-size:13px;">
          Selecciona una conversación para ver la ficha clínica.
        </div>
      `;
      return;
    }

    const tel = chat.telefono || '';
    const telLabel = etiquetaContacto(chat);
    const telFmt = telLabel;
    const pac = chat.paciente || pacientePorTel(tel);
    const ag = chat.agenda;
    const nombre = esNombrePersonaValido(chat.nombre) ? chat.nombre : (pac ? `${pac.nombre} ${pac.apellido || ''}`.trim() : (ag ? `${ag.nombre} ${ag.apellido || ''}`.trim() : telLabel));
    const iniciales = (nombre || '?').slice(0, 2).toUpperCase();

    if (pac) {
      drawer.innerHTML = `
        <div class="wa-patient-drawer-header">Ficha del Paciente</div>
        <div class="wa-drawer-profile-card">
          <div class="wa-drawer-avatar">${iniciales}</div>
          <div class="wa-drawer-name">${esc(pac.nombre)} ${esc(pac.apellido || '')}</div>
          <div class="wa-drawer-phone">${esc(telFmt)}</div>
          <div style="font-size:12px; color:var(--wa-text-secondary); margin-top:4px">
            Cédula: <b>${esc(pac.cedula || pac.ci || 'S/C')}</b> · ${esc(pac.tipo || 'Paciente')}
          </div>
        </div>

        <div class="wa-drawer-actions">
          <button class="wa-drawer-btn" onclick="openPacById(${pac.id}, 'his')">
            <span>📖</span>
            <div>
              <div>Historia Clínica</div>
              <div style="font-size:11px; opacity:0.7">Ver antecedentes y consultas</div>
            </div>
          </button>

          <button class="wa-drawer-btn" onclick="abrirModalRecipe(${pac.id})">
            <span>💊</span>
            <div>
              <div>Emitir Récipe / Rp.</div>
              <div style="font-size:11px; opacity:0.7">Generar récipe e indicaciones</div>
            </div>
          </button>

          <button class="wa-drawer-btn" onclick="openPacById(${pac.id}, 'esc')">
            <span>📊</span>
            <div>
              <div>Escalas Psicométricas</div>
              <div style="font-size:11px; opacity:0.7">PHQ-9, GAD-7 y seguimiento clínico</div>
            </div>
          </button>

          <button class="wa-drawer-btn" onclick="nuevaVisita(${pac.id})">
            <span>🩺</span>
            <div>
              <div>Registrar Visita</div>
              <div style="font-size:11px; opacity:0.7">Consulta del día de hoy</div>
            </div>
          </button>

          <button class="wa-drawer-btn" onclick="abrirDrive(${pac.id})">
            <span>📂</span>
            <div>
              <div>Google Drive</div>
              <div style="font-size:11px; opacity:0.7">Carpeta en la nube</div>
            </div>
          </button>
        </div>
      `;
    } else if (ag) {
      drawer.innerHTML = `
        <div class="wa-patient-drawer-header">Contacto de Agenda</div>
        <div class="wa-drawer-profile-card">
          <div class="wa-drawer-avatar">${iniciales}</div>
          <div class="wa-drawer-name">${esc(ag.nombre)} ${esc(ag.apellido || '')}</div>
          <div class="wa-drawer-phone">${esc(telFmt)}</div>
          <div style="font-size:12px; color:var(--wa-text-secondary); margin-top:4px">
            Registrado en agenda telefónica
          </div>
        </div>

        <div class="wa-drawer-actions">
          <button class="wa-drawer-btn pri" onclick="abrirModalNuevoPacienteConDatos('${esc(ag.nombre)} ${esc(ag.apellido || '')}', '${esc(tel)}')">
            <span>➕</span>
            <div>
              <div>Crear Ficha de Paciente</div>
              <div style="font-size:11px; opacity:0.7">Vincular a historia clínica</div>
            </div>
          </button>
        </div>
      `;
    } else {
      drawer.innerHTML = `
        <div class="wa-patient-drawer-header">Contacto No Registrado</div>
        <div class="wa-drawer-profile-card">
          <div class="wa-drawer-avatar">${iniciales}</div>
          <div class="wa-drawer-name">${esc(nombre)}</div>
          <div class="wa-drawer-phone">${esc(telLabel)}</div>
          <div style="font-size:12px; color:var(--wa-text-secondary); margin-top:4px">
            Este número no está registrado aún en pacientes ni en la agenda.
          </div>
        </div>

        <div class="wa-drawer-actions">
          <button class="wa-drawer-btn pri" onclick="abrirModalNuevoPacienteConDatos('${esc(nombre)}', '${esc(tel)}')">
            <span>➕</span>
            <div>
              <div>Crear Nuevo Paciente</div>
              <div style="font-size:11px; opacity:0.7">Registrar con este número</div>
            </div>
          </button>
        </div>
      `;
    }
  }

  function limpiarPanelChatVacio() {
    state.openJid = null;
    state.openChat = null;
    state.messages = [];
    const nameEl = document.getElementById('waHeaderName');
    const stEl = document.getElementById('waHeaderStatus');
    const avEl = document.getElementById('waHeaderAvatar');
    const banEl = document.getElementById('waBotBanner');
    const box = document.getElementById('waMessagesContainer');
    if (nameEl) nameEl.textContent = 'Selecciona una conversación';
    if (stEl) stEl.textContent = 'Respuestas automáticas FAQ + Agente IA';
    if (avEl) avEl.textContent = '💬';
    if (banEl) banEl.style.display = 'none';
    if (box) {
      box.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:var(--wa-text-secondary);text-align:center;">
          <div style="font-size:48px;margin-bottom:12px">📱</div>
          <div style="font-size:18px;font-weight:700;color:#fff">WhatsApp Consultorio Dra. Ariagnes Corona</div>
          <div style="font-size:13px;max-width:360px;opacity:0.8;margin-top:6px">
            Las preguntas frecuentes (ubicación, costo, horario) se responden sin consumir IA. Las citas se agendan automáticamente.
          </div>
        </div>
      `;
    }
  }

  async function eliminarChatActual() {
    if (!state.openJid) return;
    const nombre = (state.openChat && state.openChat.nombre) || state.openChat?.telefono || state.openJid;
    if (!confirm(`¿Eliminar la conversación con "${nombre}" en el panel y archivarla/limpiarla en WhatsApp?`)) return;
    try {
      const tel = (state.openChat && state.openChat.telefono) || telefonoDeJid(state.openJid);
      const r = await API().delete(`whatsapp/chat?jid=${encodeURIComponent(state.openJid)}&telefono=${encodeURIComponent(tel || '')}`);
      if (r && r.ok) {
        const deletedJid = state.openJid;
        state.chats = state.chats.filter(c => !jidCoincide(c.jidReal || c.jid, deletedJid) && c.jid !== deletedJid);
        limpiarPanelChatVacio();
        renderChatsEvo();
        cargarChatsEvo(true);
        if (typeof toast === 'function') toast('🗑️ Conversación eliminada del panel y sincronizada con WhatsApp');
      } else {
        if (typeof toast === 'function') toast('No se pudo eliminar la conversación', 'error');
      }
    } catch(e) {
      if (typeof toast === 'function') toast('Error eliminando chat: ' + (e.message || e), 'error');
    }
  }

  // ── Conexión SSE en Tiempo Real ──
  function conectarSSE() {
    if (state.sse && state.sse.readyState !== 2) return;
    if (state.sse) {
      try { state.sse.close(); } catch(e) {}
      state.sse = null;
    }
    try {
      state.sse = new EventSource('/api/whatsapp/stream?token=' + encodeURIComponent(API().getToken()));

      state.sse.onmessage = e => {
        try {
          const data = JSON.parse(e.data);
          const matchOpen = state.openJid && (
            (data.jid && (data.jid === state.openJid || jidCoincide(data.jid, state.openJid))) ||
            (data.jidReal && (data.jidReal === state.openJid || jidCoincide(data.jidReal, state.openJid))) ||
            (data.sub10 && telefonoDeJid(state.openJid).slice(-10) === data.sub10)
          );

          if (data.tipo === 'nuevo_mensaje' || data.tipo === 'recargar_chats') {
            cargarChatsEvo(true);
            if (matchOpen || (data.tipo === 'recargar_chats' && state.openJid)) {
              cargarMensajesChat(state.openJid, true);
            }
          } else if (data.tipo === 'mensaje_eliminado') {
            cargarChatsEvo(true);
            if (matchOpen) {
              cargarMensajesChat(state.openJid, true);
            }
          } else if (data.tipo === 'chat_eliminado') {
            state.chats = state.chats.filter(c => {
              const tel = telefonoDeJid(c.jidReal || c.jid);
              const hit = (data.jid && (c.jid === data.jid || c.jidOriginal === data.jid || jidCoincide(c.jidReal || c.jid, data.jid)))
                || (data.jidReal && jidCoincide(c.jidReal || c.jid, data.jidReal))
                || (data.sub10 && tel.slice(-10) === data.sub10);
              return !hit;
            });
            if (matchOpen) limpiarPanelChatVacio();
            renderChatsEvo();
            cargarChatsEvo(true);
          } else if (data.tipo === 'contactos_actualizados') {
            API().get('whatsapp/contactos').then(rc => {
              if (rc && rc.ok && Array.isArray(rc.contactos)) {
                _contactosCache = rc.contactos;
                if (state.activeFilter === 'agenda' || state.searchQuery) renderChatsEvo();
              }
            }).catch(() => {});
          } else if (data.tipo === 'solicitud_cambio_cita') {
            cargarChatsEvo(true);
            if (typeof toast === 'function') {
              toast('🔄 Paciente solicitó cambio/cancelación de cita — Secretaria notificada');
            }
          } else if (data.tipo === 'cita_agendada' || data.tipo === 'cita_actualizada' || data.tipo === 'paciente_nuevo') {
            if (typeof syncDB === 'function') {
              syncDB().then(() => {
                if (typeof renderHoy === 'function') renderHoy();
                if (typeof renderCal === 'function') renderCal();
                if (typeof fillCitaSel === 'function') fillCitaSel();
                if (typeof renderPacList === 'function') renderPacList();
                if (data.tipo === 'cita_agendada' && typeof toast === 'function') {
                  toast('📅 Nueva cita agendada por PsicoBot');
                }
              }).catch(() => {});
            }
          } else if (data.tipo === 'presence_update') {
            manejarPresenceUpdate(data.data || {});
          }
        } catch(err) {}
      };

      state.sse.onerror = () => {
        if (state.sse) {
          try { state.sse.close(); } catch(e) {}
          state.sse = null;
        }
        setTimeout(conectarSSE, 4000);
      };
    } catch(e) {}
  }

  function manejarPresenceUpdate(data) {
    const jid = data.remoteJid || data.id || data.jid || data.key?.remoteJid || Object.keys(data.presences || {})[0] || '';
    const tel = telefonoDeJid(jid).slice(-10);
    if (!tel) return;
    const info = (data.presences && data.presences[jid]) || data;
    const raw = String(info.lastKnownPresence || info.presence || info.status || '').toLowerCase();
    let label = '';
    if (raw.includes('composing') || raw.includes('typing')) label = 'escribiendo...';
    if (raw.includes('recording')) label = 'grabando audio...';
    if (!label) {
      delete state.presence[tel];
    } else {
      state.presence[tel] = { label, until: Date.now() + 9000 };
    }
    if (state.openJid && jidCoincide(jid, state.openJid)) actualizarCabeceraChat();
  }

  // Heartbeat / Fallback Polling en tiempo real (cada 5s)
  function iniciarHeartbeat() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      const sec = document.getElementById('v-chat');
      if (sec && sec.classList.contains('on')) {
        cargarChatsEvo(true);
        if (state.openJid) {
          cargarMensajesChat(state.openJid, true);
        }
      }
    }, 5000);
  }

  // ── Nuevo Chat: Modal y Búsqueda de Contactos ──
  let _contactosCache = [];

  async function abrirModalNuevoChat() {
    if (typeof openM === 'function') openM('mNuevoChatWa');
    const inp = document.getElementById('nuevoChatTelInput');
    if (inp) { inp.value = ''; inp.focus(); }
    const srch = document.getElementById('nuevoChatBuscarContacto');
    if (srch) srch.value = '';
    const resBox = document.getElementById('nuevoChatResultadosContactos');
    if (resBox) resBox.innerHTML = '<div style="padding:15px; text-align:center; color:var(--text2); font-size:12px;">Cargando contactos...</div>';

    try {
      const r = await API().get('whatsapp/contactos');
      if (r && r.ok && r.contactos) {
        _contactosCache = r.contactos;
        filtrarContactosNuevoChat('');
      } else {
        if (resBox) resBox.innerHTML = '<div style="padding:15px; text-align:center; color:var(--text2); font-size:12px;">No se pudieron cargar los contactos.</div>';
      }
    } catch(e) {
      if (resBox) resBox.innerHTML = `<div style="padding:15px; text-align:center; color:var(--text2); font-size:12px;">Error: ${e.message}</div>`;
    }
  }

  function filtrarContactosNuevoChat(q) {
    const resBox = document.getElementById('nuevoChatResultadosContactos');
    if (!resBox) return;
    const query = (q || '').trim().toLowerCase();
    const list = query ? _contactosCache.filter(c => c.nombre.toLowerCase().includes(query) || c.telefono.includes(query)) : _contactosCache.slice(0, 40);

    if (!list.length) {
      resBox.innerHTML = '<div style="padding:15px; text-align:center; color:var(--text2); font-size:12px;">No se encontraron contactos.</div>';
      return;
    }

    resBox.innerHTML = list.map(c => {
      const telFmt = formatearTelefonoDisplay(c.telefono);
      const tagColor = c.tipo === 'paciente' ? '#00d4ff' : '#00e676';
      const tagBg = c.tipo === 'paciente' ? 'rgba(0,212,255,0.15)' : 'rgba(0,230,118,0.15)';
      return `
        <div style="display:flex; align-items:center; justify-content:space-between; padding:8px 12px; border-bottom:1px solid var(--bd); cursor:pointer; transition:background 0.1s;"
             onmouseover="this.style.background='var(--surf2)'" onmouseout="this.style.background='transparent'"
             onclick="ClinidentWhatsapp.seleccionarContactoNuevoChat('${esc(c.jid)}', '${esc(c.nombre)}', '${esc(c.telefono)}')">
          <div>
            <div style="font-weight:600; font-size:13px; color:var(--text);">${esc(c.nombre)}</div>
            <div style="font-size:11.5px; color:var(--text2);">${telFmt}</div>
          </div>
          <span style="font-size:10px; font-weight:600; padding:2px 6px; border-radius:4px; background:${tagBg}; color:${tagColor};">
            ${c.tipo === 'paciente' ? 'Paciente' : 'Agenda'}
          </span>
        </div>
      `;
    }).join('');
  }

  function seleccionarContactoNuevoChat(jid, nombre, tel) {
    if (typeof closeM === 'function') closeM('mNuevoChatWa');
    let chatExistente = state.chats.find(x => x.jid === jid || x.jidReal === jid || x.telefono === tel);
    if (!chatExistente) {
      chatExistente = {
        jid,
        jidReal: jid,
        telefono: tel,
        nombre: nombre || tel,
        ultimo: '',
        ultimoTipo: 'text',
        ts: new Date().toISOString(),
        unread: 0
      };
      state.chats.unshift(chatExistente);
      renderChatsEvo();
    }
    abrirChatEvoPorJid(jid);
  }

  function abrirChatDirectoPorInput() {
    const inp = document.getElementById('nuevoChatTelInput');
    if (!inp) return;
    const raw = inp.value.trim();
    if (!raw) {
      toast('Ingresa un número de teléfono');
      return;
    }
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 8) {
      toast('Número de teléfono inválido (mínimo 8 dígitos)');
      return;
    }
    const telNorm = digits.startsWith('58') ? digits : ('58' + (digits.startsWith('0') ? digits.slice(1) : digits));
    const jid = `${telNorm}@s.whatsapp.net`;
    seleccionarContactoNuevoChat(jid, `+${telNorm}`, telNorm);
  }

  function irAChatEvo(jid) {
    state.pendingOpen = jid;
    if (typeof window.go === 'function') window.go('chat');
    cargarChatsEvo();
  }

  // Exportar al objeto global
  window.ClinidentWhatsapp = {
    state,
    renderChatsEvo,
    cargarChatsEvo,
    abrirChatEvoPorJid,
    volverAListaMovil,
    setFiltroChats,
    setBusquedaChats,
    enviarMensajeActual,
    alternarControlDentiBot,
    toggleAudio,
    seekAudio,
    irAChatEvo,
    conectarSSE,
    iniciarHeartbeat,
    abrirModalNuevoChat,
    filtrarContactosNuevoChat,
    seleccionarContactoNuevoChat,
    abrirChatDirectoPorInput,
    eliminarChatActual
  };

  // Aliases de compatibilidad
  window.renderChatsEvo = renderChatsEvo;
  window.cargarChatsEvo = cargarChatsEvo;
  window.abrirChatEvoPorJid = abrirChatEvoPorJid;
  window.abrirChatEvo = (idx) => {
    const c = state.chats[idx];
    if (c) abrirChatEvoPorJid(c.jid);
  };
  window.takeover = alternarControlDentiBot;
  window.sendDoc = enviarMensajeActual;
  window.irAChatEvo = irAChatEvo;
  window.conectarSSE = conectarSSE;

  // Iniciar al cargar
  setTimeout(() => {
    conectarSSE();
    iniciarHeartbeat();
    API().get('whatsapp/contactos').then(r => {
      if (r && r.ok && r.contactos) {
        _contactosCache = r.contactos;
      }
    }).catch(() => {});
  }, 1000);

})();
