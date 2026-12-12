let _waPollTimer = null;
let _lastMsgTime = null;
let _msgPollTimer = null;

const { getFechaVenezuela, getHoraVenezuela, getNowVenezuela, esHabil, proxHabil } = window.ClinidentUtils;
var HOY = getFechaVenezuela();
var SEDE = "Maturín";
var HINI = 7, HFIN = 20;
var DIA = esHabil(HOY) ? HOY : proxHabil(HOY);

var CLINICA_INFO = {
  nombre: "Gestión de Consultas Psiquiátricas",
  subtitulo: "Dra. Ariagnes Corona · Médico Psiquiatra",
  ciudad: "Maturín",
  direccion: "",
  telefono: "",
  moneda: "$",
  costo_consulta: "40",
  horario_texto: "Atención 24/7 por WhatsApp (respuestas automáticas y reserva de citas todos los días)"
};

var DOCS = {
  ac: { id: 'ac', n: "Dra. Ariagnes Corona", s: "Dra. Ariagnes Corona", c: "#7c6cff", esp: "Médico Psiquiatra", col: "", rif: "" }
};

function getDocObj(docId) {
  if (DOCS && DOCS[docId]) return DOCS[docId];
  const first = Object.values(DOCS || {})[0];
  return first || { id: 'ac', n: "Dra. Ariagnes Corona", s: "Dra. Ariagnes Corona", c: "#7c6cff", esp: "Médico Psiquiatra" };
}

const _FALLBACK_TRAT = { id: 'p01', n: 'Consulta Psiquiátrica', c: 'Evaluación', s: 1, m: 45, p: 40, b: 10, d: '' };
var TRAT = [];
function T(id){ return (TRAT.length ? (TRAT.find(t=>t.id===id) || TRAT[0]) : null) || _FALLBACK_TRAT; }
function Tn(nom){ return (TRAT.length ? (TRAT.find(t=>t.n===nom) || TRAT[0]) : null) || _FALLBACK_TRAT; }

const _FALLBACK_PAC = { id: 0, n: 'Paciente', a: '', ci: '', tel: '', tipo: 'Nuevo', doc: 'ac', alerg: 'Ninguna conocida', ant: '', ed: '—' };
var PAC = [];
function P(id){ return (PAC.length ? (PAC.find(p=>p.id===+id) || PAC[0]) : null) || _FALLBACK_PAC; }
function NP(id){ const p=P(id); return p ? (p.n+" "+(p.a||'')).trim() : 'Desconocido'; }
function IN(id){ const p=P(id); return p && p.n ? (p.n[0]+(p.a&&p.a[0]?p.a[0]:'')).toUpperCase() : '?'; }

const _FALLBACK_CITA = { id: 0, p: 0, f: '', h: '08:00', doc: 'ac', t: 'p01', est: 'pendiente', nota: '' };
var CITAS = [];
function C(id){ return (CITAS.length ? (CITAS.find(c=>c.id===+id) || CITAS[0]) : null) || _FALLBACK_CITA; }

var HOR = [
  { dow: 1, dia: "Lunes",     activo: true,  bloques: [{ inicio: "14:00", fin: "17:00" }] },
  { dow: 2, dia: "Martes",    activo: false, bloques: [{ inicio: "14:00", fin: "17:00" }] },
  { dow: 3, dia: "Miércoles", activo: true,  bloques: [{ inicio: "14:00", fin: "17:00" }] },
  { dow: 4, dia: "Jueves",    activo: true,  bloques: [{ inicio: "09:00", fin: "13:00" }] },
  { dow: 5, dia: "Viernes",   activo: false, bloques: [{ inicio: "09:00", fin: "13:00" }] },
  { dow: 6, dia: "Sábado",    activo: false, bloques: [{ inicio: "09:00", fin: "13:00" }] },
  { dow: 0, dia: "Domingo",   activo: false, bloques: [{ inicio: "09:00", fin: "13:00" }] }
];

var AUDIT = [];
var CONV = [];
var VIS = {};
var ESCALAS = {};
var FAQ_LIST = [];
var PRE = [];
var CUR = null;
var SEL = DIA;
var MES = new Date(DIA + 'T12:00:00');
var SELVIS = 0;
var VCITA = null;
var VPROC = [];
var VADJ = [];
function visitas(pid){ return (VIS[pid] || []).slice().sort((a,b)=>(b.f||'').localeCompare(a.f||'')); }
