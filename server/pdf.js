'use strict';
/**
 * pdf.js — Generador de PDF mínimo, CERO dependencias (PDF 1.4, Helvetica, WinAnsi).
 * Soporta tildes y eñes (áéíóúñ) vía codificación Latin-1.
 *
 * Uso:
 *   const { DocPDF } = require('./pdf');
 *   const doc = new DocPDF();
 *   doc.titulo('Informe de visita');
 *   doc.campo('Paciente', 'María Paz');
 *   doc.tabla(['Pieza','Tratamiento'], [['46','Resina']]);
 *   const buf = doc.buffer();  // Buffer listo para res.send o subir a Drive
 */

const FUERA_WIN_ANSI = /[^\x20-\x7E\xA0-\xFF\n\t]/g;

function esc(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(FUERA_WIN_ANSI, '?')
    .replace(/\\/g, '\\').replace(/\(/g, '\(').replace(/\)/g, '\)');
}

class DocPDF {
  constructor(opciones) {
    const o = opciones || {};
    this.W = o.ancho || 612;
    this.H = o.alto || 792;
    this.ML = o.margen || 50;
    this.MT = this.H - 50;
    this.pages = [];
    this.ops = [];
    this.y = this.MT;
    this._nuevaPagina();
  }

  _nuevaPagina() {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = this.MT;
  }

  nuevaPagina() { this._nuevaPagina(); }

  _check(salto) {
    if (this.y - salto < 50) this._nuevaPagina();
  }

  _texto(t, x, y, size, bold) {
    this.ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + x + ' ' + y + ' Td (' + esc(t) + ') Tj ET');
  }

  _wrap(t, size, anchoMax) {
    const cpl = Math.max(20, Math.floor(anchoMax / (size * 0.52)));
    const palabras = String(t || '').split(/\s+/);
    const lineas = [];
    let cur = '';
    for (const p of palabras) {
      if ((cur + ' ' + p).trim().length > cpl) { lineas.push(cur.trim()); cur = p; }
      else cur = cur + ' ' + p;
    }
    if (cur.trim()) lineas.push(cur.trim());
    return lineas.length ? lineas : [''];
  }

  espacio(n) { this.y -= (n || 8); }

  titulo(t) {
    this._check(34);
    this._texto(t, this.ML, this.y, 16, true);
    this.y -= 12;
    this._lineaH();
    this.y -= 14;
  }

  subtitulo(t) {
    this._check(22);
    this._texto(t, this.ML, this.y, 12, true);
    this.y -= 16;
  }

  linea(t, size) {
    const s = size || 10;
    const lineas = this._wrap(t, s, this.W - this.ML * 2);
    for (const ln of lineas) {
      this._check(s + 6);
      this._texto(ln, this.ML, this.y, s, false);
      this.y -= s + 4;
    }
  }

  campo(label, valor) {
    this._check(16);
    this._texto(label + ':', this.ML, this.y, 10, true);
    const lineas = this._wrap(String(valor || '—'), 10, this.W - this.ML * 2 - 120);
    let primero = true;
    for (const ln of lineas) {
      this._texto(ln, this.ML + 120, this.y, 10, false);
      this.y -= 13;
      if (!primero) this._check(13);
      primero = false;
    }
    this.y -= 2;
  }

  tabla(headers, filas, anchos) {
    const anchoTotal = this.W - this.ML * 2;
    const ws = anchos || headers.map(() => anchoTotal / headers.length);
    const rowH = 15;
    this._check(rowH * 2);
    let x = this.ML;
    headers.forEach((h, i) => { this._texto(h, x + 3, this.y - 11, 9, true); x += ws[i]; });
    this._rect(this.ML, this.y - rowH, anchoTotal, rowH, true);
    this.y -= rowH;
    for (const fila of filas) {
      this._check(rowH);
      x = this.ML;
      fila.forEach((celda, i) => {
        const t = String(celda === null || celda === undefined ? '' : celda);
        const max = Math.max(4, Math.floor(ws[i] / 5.2));
        const corto = t.length > max ? t.slice(0, max - 1) + '…' : t;
        this._texto(corto, x + 3, this.y - 11, 9, false);
        x += ws[i];
      });
      this._rect(this.ML, this.y - rowH, anchoTotal, rowH, false);
      this.y -= rowH;
    }
    this.y -= 8;
  }

  sep() {
    this._check(14);
    this._lineaH();
    this.y -= 10;
  }

  nota(t) {
    const lineas = this._wrap(t, 8, this.W - this.ML * 2);
    for (const ln of lineas) {
      this._check(11);
      this._texto(ln, this.ML, this.y, 8, false);
      this.y -= 10;
    }
  }

  _lineaH() {
    this.ops.push(this.ML + ' ' + this.y + ' m ' + (this.W - this.ML) + ' ' + this.y + ' l S');
  }

  _rect(x, y, w, h, relleno) {
    this.ops.push('0.92 0.95 0.98 rg ' + x + ' ' + y + ' ' + w + ' ' + h + ' re ' + (relleno ? 'f' : 'S') + ' 0 g');
    if (!relleno) this.ops.push(x + ' ' + y + ' ' + w + ' ' + h + ' re S');
  }

  buffer() {
    const latin1 = s => Buffer.from(s, 'latin1');
    const objetos = {};
    const nPag = this.pages.length;
    const pageNums = [];
    let next = 5;
    for (let i = 0; i < nPag; i++) { pageNums.push(next); next += 2; }

    objetos[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objetos[2] = '<< /Type /Pages /Kids [' + pageNums.map(n => n + ' 0 R').join(' ') + '] /Count ' + nPag + ' >>';
    objetos[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objetos[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

    for (let i = 0; i < nPag; i++) {
      const pageNum = pageNums[i];
      const contNum = pageNum + 1;
      objetos[pageNum] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + this.W + ' ' + this.H + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + contNum + ' 0 R >>';
      objetos[contNum] = { stream: this.pages[i].join('\n') };
    }

    const partes = [latin1('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
    const offsets = [0];
    let pos = partes[0].length;
    for (let n = 1; n < next; n++) {
      if (!objetos[n]) continue;
      offsets[n] = pos;
      if (typeof objetos[n] === 'string') {
        const b = latin1(n + ' 0 obj\n' + objetos[n] + '\nendobj\n');
        partes.push(b);
        pos += b.length;
      } else {
        const st = latin1(objetos[n].stream);
        const head = latin1(n + ' 0 obj\n<< /Length ' + st.length + ' >>\nstream\n');
        const tail = latin1('\nendstream\nendobj\n');
        partes.push(head, st, tail);
        pos += head.length + st.length + tail.length;
      }
    }
    const xrefPos = pos;
    let xref = 'xref\n0 ' + next + '\n0000000000 65535 f \n';
    for (let n = 1; n < next; n++) {
      xref += String(offsets[n] || 0).padStart(10, '0') + ' 00000 n \n';
    }
    xref += 'trailer\n<< /Size ' + next + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n';
    partes.push(latin1(xref));
    return Buffer.concat(partes);
  }
}

module.exports = { DocPDF };
