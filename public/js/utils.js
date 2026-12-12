(function () {
  'use strict';

  const DOW = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  function getFechaVenezuela() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
  }

  function getHoraVenezuela(d = new Date()) {
    return d.toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function getNowVenezuela() {
    return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Caracas' }));
  }

  function D(iso) {
    const raw = String(iso || getFechaVenezuela()).trim();
    const datePart = raw.slice(0, 10);
    return new Date(datePart + 'T12:00:00');
  }

  function esHabil(iso) {
    if (!iso) return false;
    const d = D(iso).getDay();
    return d >= 1 && d <= 5;
  }

  function proxHabil(iso) {
    const d = D(iso);
    while (!(d.getDay() >= 1 && d.getDay() <= 5)) d.setDate(d.getDate() + 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function fLarga(iso) {
    const d = D(iso);
    return DOW[d.getDay()] + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()] + ' de ' + d.getFullYear();
  }

  function fCorta(iso) {
    const d = D(iso);
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
  }

  function addMin(h, m) {
    const a = String(h || '00:00').split(':').map(Number);
    const t = a[0] * 60 + a[1] + (Number(m) || 0);
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  }

  function hora() {
    return getHoraVenezuela();
  }

  function escapeHtml(s) {
    const e = document.createElement('div');
    e.textContent = String(s ?? '');
    return e.innerHTML;
  }

  window.ClinidentUtils = { DOW, MESES, getFechaVenezuela, getHoraVenezuela, getNowVenezuela, D, esHabil, proxHabil, fLarga, fCorta, addMin, hora, escapeHtml };
  Object.assign(window, window.ClinidentUtils);
})();
