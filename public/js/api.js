(function () {
  'use strict';

  const API = {
    base: '',
    getToken() { return localStorage.getItem('clinident_token') || ''; },
    setToken(t) { localStorage.setItem('clinident_token', t); },
    clearToken() { localStorage.removeItem('clinident_token'); },
    _headers(extra) {
      const h = { 'Authorization': 'Bearer ' + this.getToken() };
      if (extra) Object.assign(h, extra);
      return h;
    },

    async get(path) {
      const r = await fetch(this.base + '/api/' + path, { headers: this._headers() });
      if (r.status === 401) { this.clearToken(); if (window.showLogin) window.showLogin(); throw new Error('Sesion expirada'); }
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },

    async post(path, data) {
      const r = await fetch(this.base + '/api/' + path, {
        method: 'POST',
        headers: this._headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(data)
      });
      if (r.status === 401) { this.clearToken(); if (window.showLogin) window.showLogin(); throw new Error('Sesion expirada'); }
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },

    async put(path, data) {
      const r = await fetch(this.base + '/api/' + path, {
        method: 'PUT',
        headers: this._headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(data)
      });
      if (r.status === 401) { this.clearToken(); if (window.showLogin) window.showLogin(); throw new Error('Sesion expirada'); }
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },

    async patch(path, data) {
      const r = await fetch(this.base + '/api/' + path, {
        method: 'PATCH',
        headers: this._headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(data)
      });
      if (r.status === 401) { this.clearToken(); if (window.showLogin) window.showLogin(); throw new Error('Sesion expirada'); }
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },

    async delete(path) {
      const r = await fetch(this.base + '/api/' + path, {
        method: 'DELETE',
        headers: this._headers()
      });
      if (r.status === 401) { this.clearToken(); if (window.showLogin) window.showLogin(); throw new Error('Sesion expirada'); }
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    }
  };

  window.API = API;
})();
