'use strict';
const router = require('express').Router();
const crypto = require('crypto');

// Tokens activos en memoria: Map<token, { expires }>
const activeTokens = new Map();
const loginAttempts = new Map();
const MAX_ATTEMPTS = 5;
const LOCKOUT_TIME = 15 * 60 * 1000; // 15 minutos

// Password desde .env o default
const PANEL_PASSWORD = process.env.PANEL_PASSWORD || 'clinident2025';

const db = require('../db');
const { registrarAuditoria } = require('../services/audit_service');

const hashPassword = p => crypto.createHash('sha256').update(String(p)).digest('hex');

// POST /api/auth/login
router.post('/login', (req, res) => {
  const ip = req.ip || (req.connection && req.connection.remoteAddress) || 'unknown';
  const attempts = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
  if (attempts.lockedUntil > Date.now()) {
    return res.status(429).json({ error: 'Demasiados intentos. Intente más tarde.' });
  }
  const { usuario, password } = req.body;
  if (!password) return res.status(400).json({ error: 'Password requerida' });

  let matchedUser = null;

  // 1. Si se provee nombre de usuario, buscar en la tabla usuarios
  if (usuario && typeof usuario === 'string' && usuario.trim()) {
    const uClean = usuario.trim().toLowerCase();
    const uRow = db.prepare(`SELECT * FROM usuarios WHERE LOWER(usuario) = ? AND activo = 1`).get(uClean);
    if (uRow && uRow.password_hash) {
      if (uRow.password_hash === hashPassword(password)) {
        matchedUser = {
          id: uRow.id,
          nombre: uRow.nombre,
          usuario: uRow.usuario,
          doctor_id: uRow.doctor_id,
          role: uRow.usuario === 'admin' ? 'admin' : 'doctor'
        };
      }
    }
  }

  // 2. Si no hubo match por usuario específico, verificar contra la clave maestra PANEL_PASSWORD o usuario admin
  if (!matchedUser && password === PANEL_PASSWORD) {
    matchedUser = {
      id: 1,
      nombre: 'Administrador General',
      usuario: 'admin',
      doctor_id: null,
      role: 'admin'
    };
  }

  if (!matchedUser) {
    attempts.count++;
    if (attempts.count >= MAX_ATTEMPTS) {
      attempts.lockedUntil = Date.now() + LOCKOUT_TIME;
      attempts.count = 0;
    }
    loginAttempts.set(ip, attempts);
    return res.status(401).json({ error: 'Credenciales incorrectas' });
  }

  loginAttempts.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + 30 * 24 * 60 * 60 * 1000; // 30 días
  activeTokens.set(token, { expires, user: matchedUser });

  res.json({
    ok: true,
    token,
    user: matchedUser,
    expires: new Date(expires).toISOString()
  });
});

// GET /api/auth/check
router.get('/check', (req, res) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '') || req.query.token;
  const session = activeTokens.get(token);
  if (!session || session.expires < Date.now()) return res.json({ ok: false });
  res.json({ ok: true, user: session.user || null, expires: new Date(session.expires).toISOString() });
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '') || req.query.token;
  activeTokens.delete(token);
  res.json({ ok: true });
});

// Middleware de autenticación con soporte para Header y Query param
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.replace('Bearer ', '').trim() || (req.query && (req.query.token || req.query.auth || req.query.t));
  
  if (!token) {
    return res.status(401).json({ error: 'No autorizado - falta token' });
  }
  
  const session = activeTokens.get(token);
  if (!session || session.expires < Date.now()) {
    return res.status(401).json({ error: 'No autorizado' });
  }

  req.user = session.user || { role: 'admin', nombre: 'Administrador General' };
  req.tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 12);
  next();
}

// ── CRUD DE USUARIOS (Full control) ────────────────────────
// GET /api/auth/usuarios — listar usuarios
router.get('/usuarios', authMiddleware, (req, res) => {
  try {
    const rows = db.prepare(`SELECT id, nombre, correo, usuario, doctor_id, activo, created_at, (CASE WHEN password_hash IS NOT NULL AND length(password_hash) > 0 THEN 1 ELSE 0 END) as tiene_password FROM usuarios ORDER BY id ASC`).all();
    res.json({ ok: true, usuarios: rows });
  } catch(e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// POST /api/auth/usuarios — crear usuario nuevo
router.post('/usuarios', authMiddleware, (req, res) => {
  const { nombre, correo, usuario, password, doctor_id, activo } = req.body;
  if (!nombre || typeof nombre !== 'string' || !nombre.trim()) {
    return res.status(400).json({ error: 'Nombre requerido' });
  }
  const uClean = usuario && typeof usuario === 'string' && usuario.trim() ? usuario.trim().toLowerCase() : null;
  const pwdHash = password && typeof password === 'string' && password.trim() ? hashPassword(password.trim()) : null;

  try {
    if (uClean) {
      const existe = db.prepare(`SELECT id FROM usuarios WHERE LOWER(usuario) = ?`).get(uClean);
      if (existe) return res.status(400).json({ error: 'El nombre de usuario ya está en uso' });
    }

    const r = db.prepare(`
      INSERT INTO usuarios (nombre, correo, usuario, password_hash, doctor_id, activo)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      nombre.trim(),
      correo && typeof correo === 'string' ? correo.trim() : null,
      uClean,
      pwdHash,
      doctor_id || null,
      activo !== undefined ? (activo ? 1 : 0) : 1
    );

    const newId = r.lastInsertRowid;
    const despues = db.prepare(`SELECT id, nombre, correo, usuario, doctor_id, activo FROM usuarios WHERE id = ?`).get(newId);

    registrarAuditoria(req, {
      entidad: 'usuarios',
      entidad_id: newId,
      accion: 'crear',
      despues,
      detalle: `Usuario ${despues.nombre} (${despues.usuario || 'sin login'}) creado`
    });

    res.json({ ok: true, id: newId, usuario: despues });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// PATCH /api/auth/usuarios/:id — editar usuario (nombre, correo, login, clave, activo, doctor_id)
router.patch('/usuarios/:id', authMiddleware, (req, res) => {
  const uId = req.params.id;
  const antes = db.prepare(`SELECT id, nombre, correo, usuario, doctor_id, activo, password_hash FROM usuarios WHERE id = ?`).get(uId);
  if (!antes) return res.status(404).json({ error: 'Usuario no encontrado' });

  const { nombre, correo, usuario, password, doctor_id, activo } = req.body;
  const sets = [], vals = [];

  if (nombre !== undefined) {
    if (!nombre || typeof nombre !== 'string' || !nombre.trim()) return res.status(400).json({ error: 'Nombre no puede estar vacío' });
    sets.push('nombre = ?'); vals.push(nombre.trim());
  }

  if (correo !== undefined) {
    sets.push('correo = ?'); vals.push(correo ? correo.trim() : null);
  }

  if (usuario !== undefined) {
    const uClean = usuario ? usuario.trim().toLowerCase() : null;
    if (uClean) {
      const existe = db.prepare(`SELECT id FROM usuarios WHERE LOWER(usuario) = ? AND id != ?`).get(uClean, uId);
      if (existe) return res.status(400).json({ error: 'Ese nombre de usuario ya está ocupado' });
    }
    sets.push('usuario = ?'); vals.push(uClean);
  }

  if (password !== undefined && password !== '') {
    sets.push('password_hash = ?'); vals.push(hashPassword(password));
  }

  if (doctor_id !== undefined) {
    sets.push('doctor_id = ?'); vals.push(doctor_id || null);
  }

  if (activo !== undefined) {
    sets.push('activo = ?'); vals.push(activo ? 1 : 0);
  }

  if (!sets.length) return res.status(400).json({ error: 'Nada que actualizar' });

  vals.push(uId);
  db.prepare(`UPDATE usuarios SET ${sets.join(', ')} WHERE id = ?`).run(...vals);

  const despues = db.prepare(`SELECT id, nombre, correo, usuario, doctor_id, activo FROM usuarios WHERE id = ?`).get(uId);

  registrarAuditoria(req, {
    entidad: 'usuarios',
    entidad_id: uId,
    accion: 'actualizar',
    antes: { ...antes, password_hash: '[oculto]' },
    despues,
    detalle: `Usuario ${despues.nombre} modificado`
  });

  res.json({ ok: true, usuario: despues });
});

// DELETE /api/auth/usuarios/:id — eliminar usuario (no se permite borrar admin id=1)
router.delete('/usuarios/:id', authMiddleware, (req, res) => {
  const uId = req.params.id;
  if (Number(uId) === 1) return res.status(400).json({ error: 'No se puede eliminar el usuario administrador principal' });

  const antes = db.prepare(`SELECT id, nombre, correo, usuario FROM usuarios WHERE id = ?`).get(uId);
  if (!antes) return res.status(404).json({ error: 'Usuario no encontrado' });

  db.prepare(`DELETE FROM usuarios WHERE id = ?`).run(uId);

  registrarAuditoria(req, {
    entidad: 'usuarios',
    entidad_id: uId,
    accion: 'eliminar',
    antes,
    detalle: `Usuario ${antes.nombre} eliminado`
  });

  res.json({ ok: true });
});

// POST /api/auth/invite -- enviar invitación por correo (Protegido)
router.post('/invite', authMiddleware, async (req, res) => {
  const { email } = req.body;
  if (!email || typeof email !== 'string' || !email.includes('@')) {
    return res.status(400).json({ error: 'Email válido requerido' });
  }
  try {
    const { enviarCorreo } = require('./google');
    const panelUrl = process.env.PANEL_URL || 'https://clinidentmat.ddns.net';
    const cuerpo = `<h2>Invitación al Panel Clinident</h2>
<p>Has sido invitado a acceder al panel administrativo de Clinident.</p>
<p>Por favor accede a través del portal seguro: <a href="${panelUrl}">${panelUrl}</a></p>
<p>Contacte al administrador de la clínica para que le sea asignada su credencial de acceso personal.</p>`;
    await enviarCorreo(email, 'Invitación - Panel Clinident', cuerpo);
    res.json({ ok: true, mensaje: 'Invitación enviada' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
module.exports.authMiddleware = authMiddleware;
