/* ─── Sincronización Real con Backend ─── */
async function syncDB() {
  try {
    const data = await API.get('sync');

    PAC = (data.pacientes || []).map(p => ({
      id: p.id, n: p.nombre, a: p.apellido, ci: p.cedula,
      ed: p.edad, tel: p.telefono, doc: p.doc_id || 'ac',
      tipo: p.tipo, alerg: p.alergias, ant: p.antecedentes,
      visitas: p.num_visitas || 0,
      drive_url: p.drive_url || null,
      correo: p.correo || '',
      direccion: p.direccion || '',
      ocupacion: p.ocupacion || '',
      fecha_nacimiento: p.fecha_nacimiento || '',
      enfermedades_preexistentes: p.enfermedades_preexistentes || 'Ninguna',
      medicacion_actual: p.medicacion_actual || 'Ninguna',
      cirugias_previas: p.cirugias_previas || 'Ninguna',
      habitos: p.habitos || 'Ninguno',
      motivo_consulta_inicial: p.motivo_consulta_inicial || '',
      notas_internas: p.notas_internas || '',
      antecedentes_psiquiatricos: p.antecedentes_psiquiatricos || 'Ninguno referido',
      antecedentes_familiares: p.antecedentes_familiares || 'Ninguno referido',
      historia_farmacologica: p.historia_farmacologica || 'Sin psicofármacos previos',
      red_apoyo: p.red_apoyo || '',
      contacto_emergencia: p.contacto_emergencia || ''
    }));

    CITAS = (data.citas || []).map(c => ({
      id: c.id, p: c.paciente_id, f: c.fecha, h: c.hora,
      t: c.tratamiento_id, doc: c.doc_id || 'ac', est: c.estado, nota: c.nota
    }));

    TRAT = (data.tratamientos || []).map(t => ({
      id: t.id, n: t.nombre, m: t.minutos, c: t.categoria,
      b: t.buffer, s: t.sesiones, p: t.precio, e: t.marca_odo
    }));

    PRE = TRAT.map(t => ({ t: t.id, p: t.c || 'Psiquiatría', on: false }));

    VIS = {};
    const procPorVisita = {};
    (data.procedimientos || []).forEach(pr => {
      if (!procPorVisita[pr.visita_id]) procPorVisita[pr.visita_id] = [];
      procPorVisita[pr.visita_id].push({
        p: pr.pieza, s: pr.superficies, t: pr.tratamiento, e: pr.estado, m: pr.minutos, c: pr.costo
      });
    });

    const adjPorVisita = {};
    (data.adjuntos || []).forEach(a => {
      if (!adjPorVisita[a.visita_id]) adjPorVisita[a.visita_id] = [];
      const imgData = a.data || a.url || '';
      adjPorVisita[a.visita_id].push({
        id: a.id, n: a.n || 'estudio.jpg',
        t: a.descripcion || a.n || 'Documento clínico',
        descripcion: a.descripcion || a.n || 'Documento clínico',
        tipo: a.tipo || 'Informe / Estudio',
        k: 'img', url: imgData, data: imgData, base64: imgData
      });
    });

    (data.visitas || []).forEach(v => {
      if (!VIS[v.paciente_id]) VIS[v.paciente_id] = [];
      let em = {};
      try { em = typeof v.examen_mental === 'string' ? JSON.parse(v.examen_mental || '{}') : (v.examen_mental || {}); } catch(e) {}
      VIS[v.paciente_id].push({
        id: v.id, cita_id: v.cita_id || null, f: v.fecha, h: v.hora, doc: v.doc_id || 'ac',
        trat: v.tratamiento, dur: v.duracion, motivo: v.motivo, dx: v.diagnostico,
        bit: v.bitacora, ind: v.indicaciones,
        examen_mental: em,
        plan_terapeutico: v.plan_terapeutico || '',
        nivel_riesgo: v.nivel_riesgo || 'Bajo / Sin riesgo',
        escalas_resumen: v.escalas_resumen || '',
        costo: v.costo, abono: v.abono, prox: v.prox_control,
        proc: procPorVisita[v.id] || [],
        adj: adjPorVisita[v.id] || []
      });
    });

    ESCALAS = {};
    (data.escalas || []).forEach(e => {
      if (!ESCALAS[e.paciente_id]) ESCALAS[e.paciente_id] = [];
      ESCALAS[e.paciente_id].push(e);
    });

    FAQ_LIST = Array.isArray(data.faq) ? data.faq : [];

    if (data.doctores && data.doctores.length > 0) {
      const newDocs = {};
      data.doctores.forEach(d => {
        newDocs[d.id] = {
          id: d.id, n: d.nombre, s: d.nombre_corto || d.nombre,
          c: d.color || '#7c6cff', esp: d.especialidad || 'Médico Psiquiatra',
          tel: d.telefono || '', col: d.colegio_odontologico || '',
          rif: d.rif || '', activo: d.activo
        };
      });
      DOCS = newDocs;
    }

    if (data.configuracion) {
      CLINICA_INFO = {
        nombre: data.configuracion.clinica_nombre || CLINICA_INFO.nombre,
        subtitulo: data.configuracion.clinica_subtitulo || CLINICA_INFO.subtitulo,
        ciudad: data.configuracion.clinica_ciudad || CLINICA_INFO.ciudad,
        direccion: data.configuracion.clinica_direccion || '',
        telefono: data.configuracion.clinica_telefono || '',
        moneda: data.configuracion.clinica_moneda || '$',
        costo_consulta: data.configuracion.costo_consulta || '40',
        horario_texto: data.configuracion.horario_texto || 'Atención 24/7 por WhatsApp (respuestas y citas todos los días)'
      };
      SEDE = CLINICA_INFO.ciudad || 'Maturín';
      if (typeof aplicarIdentidadClinica === 'function') aplicarIdentidadClinica(CLINICA_INFO);
    }

    if (typeof actualizarSelectoresDoctores === 'function') actualizarSelectoresDoctores();
    if (typeof actualizarConvDesdeMensajes === 'function') actualizarConvDesdeMensajes(data.mensajes || []);
    _lastMsgTime = data.mensajes && data.mensajes.length ? data.mensajes[data.mensajes.length - 1].created_at : null;
  } catch(e) {
    console.error('Error syncDB:', e);
    if (typeof toast === 'function') toast('❌ Error sincronizando base de datos');
  }
}

function aplicarIdentidadClinica(info) {
  if (!info) return;
  document.title = `${info.nombre} — Dra. Ariagnes Corona`;
  const logoText = document.getElementById('brandTitle');
  if (logoText) logoText.textContent = info.nombre;
  const brandSub = document.getElementById('brandSubtitle');
  if (brandSub) brandSub.textContent = info.subtitulo || 'Dra. Ariagnes Corona · Psiquiatría';
  const badgeSede = document.getElementById('badgeSede');
  if (badgeSede) badgeSede.textContent = '📍 ' + (info.ciudad || 'Consultorio');
  const badgeHor = document.getElementById('badgeHorario');
  if (badgeHor) badgeHor.textContent = '🕒 Bot 24/7 · Citas L-X-J';
  const sbVersion = document.getElementById('sbFootVersion');
  if (sbVersion) sbVersion.textContent = `${info.nombre} · Local`;
}

function actualizarSelectoresDoctores() {
  if (!DOCS || typeof DOCS !== 'object') return;
  const docList = Object.values(DOCS);
  if (!docList.length) return;
  const firstId = docList[0].id;
  const optsHtml = docList.map(d => `<option value="${d.id}">${d.n}</option>`).join('');

  ['vDoc', 'ficDoc', 'pDoc_new', 'mPac_Doc', 'cNdoc', 'mCitaManual_Doc', 'convDoc', 'secRecDoc', 'recDoc', 'secInfDoc'].forEach(selId => {
    const el = document.getElementById(selId);
    if (el) {
      const cur = el.value;
      el.innerHTML = optsHtml;
      el.value = DOCS[cur] ? cur : firstId;
    }
  });
}

function actualizarConvDesdeMensajes(mensajes) {
  const porTel = {};
  (mensajes || []).forEach(m => {
    const tel = (m.telefono || '').replace(/\D/g, '');
    if (!tel) return;
    if (!porTel[tel]) {
      const pac = PAC.find(p => (p.tel || '').replace(/\D/g, '').endsWith(tel.slice(-10)));
      porTel[tel] = {
        tel, jid: `${tel}@s.whatsapp.net`,
        nombre: pac ? `${pac.n} ${pac.a}` : `+${tel}`,
        est: 'bot', ultimo: m.texto, ts: m.created_at
      };
    } else {
      porTel[tel].ultimo = m.texto;
      porTel[tel].ts = m.created_at;
    }
  });
  CONV = Object.values(porTel);
}
