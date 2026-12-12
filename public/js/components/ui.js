(function () {
  "use strict";

  function toast(t) {
    const e = document.getElementById("toast");
    if (!e) return;
    e.textContent = t;
    e.classList.add("on");
    clearTimeout(e._t);
    e._t = setTimeout(function () {
      e.classList.remove("on");
    }, 3200);
  }

  function openM(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add("on");
  }

  function closeM(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove("on");
  }

  function closeDrw() {
    const el = document.getElementById("drw");
    if (el) el.classList.remove("on");
  }

  window.ClinidentUI = { toast, openM, closeM, closeDrw };
  Object.assign(window, window.ClinidentUI);
})();
