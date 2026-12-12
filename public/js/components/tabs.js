(function () {
  "use strict";

  const VIEW_META = {
    hoy: ["Menú principal", function (ctx) { return (ctx.diaLabel || "") + " · Consultorio Dra. Ariagnes Corona"; }],
    cal: ["Calendario", "Agenda de la Dra. Ariagnes Corona · lunes a viernes de 8:00 a 16:00"],
    chat: ["WhatsApp en vivo", "Atención al público: Respuestas automáticas (sin IA) + Agente IA"],
    pac: ["Pacientes e Historias", "Expedientes psiquiátricos, anamnesis, escalas PHQ-9/GAD-7 y bitácoras"],
    agenda: ["Agenda Telefónica", "Contactos guardados en WhatsApp y libreta del consultorio"],
    vis: ["Bitácora de Atención", "Registro de consulta, examen del estado mental y plan terapéutico"],
    recipes: ["Récipes e Informes Médicos", "Emisión digital de récipes (Rp.), indicaciones e informes psiquiátricos para escuelas y seguros"],
    tra: ["Tipos de Consulta", "Catálogo de sesiones psiquiátricas, duraciones y tarifas referenciales"],
    rep: ["Reportes", "Indicadores de consultas, adherencia y actividad del bot"],
    cfg: ["Configuración", "Consultorio, respuestas automáticas (sin IA), bot, horario y conexiones"],
    usr: ["Usuarios y Auditoría", "Personal con acceso al panel y bitácora de confidencialidad"]
  };

  function subtitle(meta, ctx) {
    return typeof meta[1] === "function" ? meta[1](ctx || {}) : meta[1];
  }

  function activateView(v, ctx) {
    document.querySelectorAll(".nav").forEach(function (n) {
      n.classList.toggle("on", n.dataset.v === v);
    });
    document.querySelectorAll(".bnav-item").forEach(function (n) {
      n.classList.toggle("on", n.dataset.v === v);
    });
    document.querySelectorAll(".view").forEach(function (s) {
      s.classList.toggle("on", s.id === "v-" + v);
    });

    const meta = VIEW_META[v];
    if (!meta) return;

    const title = document.getElementById("tbT");
    const sub = document.getElementById("tbS");
    if (title) title.textContent = meta[0];
    if (sub) sub.textContent = subtitle(meta, ctx);
  }

  function bindMainNav(handler) {
    document.querySelectorAll(".nav, .bnav-item").forEach(function (n) {
      n.onclick = function () {
        handler(n.dataset.v);
      };
    });
  }

  function updateBadge(count) {
    const nb = document.getElementById("navBadge");
    const bb = document.getElementById("bnavBadge");
    if (nb) nb.textContent = count;
    if (bb) {
      bb.textContent = count;
      bb.style.display = count > 0 ? "inline-block" : "none";
    }
  }

  window.ClinidentTabs = { activateView, bindMainNav, updateBadge };
})();
