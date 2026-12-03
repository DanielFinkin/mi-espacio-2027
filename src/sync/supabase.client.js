/**
 * Mi Espacio 2027 - Cliente Ligero Nativo de Supabase (Auth + PostgREST)
 * Cero dependencias externas: compatible 100% con Vanilla JS, GitHub Pages, PWA Offline y Node.js.
 */

import { SUPABASE_CONFIG } from './supabase.config.js';

const SESSION_STORAGE_KEY = 'mi_espacio_2027_supabase_session';

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export class SupabaseClient {
  constructor({
    url = SUPABASE_CONFIG.url,
    publishableKey = SUPABASE_CONFIG.publishableKey,
    fetchFn = typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null,
    storage = getStorage()
  } = {}) {
    this.url = url.replace(/\/+$/, '');
    this.publishableKey = publishableKey;
    this.fetchFn = fetchFn;
    this.storage = storage;
    this.session = this._loadSession();
  }

  _loadSession() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.access_token ? parsed : null;
    } catch {
      return null;
    }
  }

  _saveSession(session) {
    this.session = session || null;
    if (!this.storage) return;
    try {
      if (session) {
        this.storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      } else {
        this.storage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch (_) {}
  }

  getSession() {
    return this.session;
  }

  getUser() {
    return this.session?.user || null;
  }

  isAuthenticated() {
    return Boolean(this.session && this.session.access_token && this.session.user?.id);
  }

  _buildHeaders(extra = {}, includeAuth = true) {
    const headers = {
      apikey: this.publishableKey,
      'Content-Type': 'application/json',
      ...extra
    };
    if (includeAuth && this.session?.access_token) {
      headers.Authorization = `Bearer ${this.session.access_token}`;
    }
    return headers;
  }

  async _parseError(res) {
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    const msg = payload?.msg || payload?.error_description || payload?.message || payload?.error || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.payload = payload;
    return err;
  }

  /**
   * Registra un usuario nuevo con correo y contraseña.
   */
  async signUp(email, password) {
    const redirectTo = (typeof window !== 'undefined' && window.location)
      ? `${window.location.origin}${window.location.pathname}`
      : undefined;

    const body = { email: email.trim().toLowerCase(), password };
    if (redirectTo) body.options = { emailRedirectTo: redirectTo };

    const res = await this.fetchFn(`${this.url}/auth/v1/signup`, {
      method: 'POST',
      headers: this._buildHeaders({}, false),
      body: JSON.stringify(body)
    });

    if (!res.ok) throw await this._parseError(res);
    const data = await res.json();

    if (data.access_token && data.user) {
      const expiresAt = data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600);
      this._saveSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: expiresAt,
        user: data.user
      });
      return { session: this.session, user: data.user, requiresEmailConfirmation: false };
    }

    return { session: null, user: data.user || data, requiresEmailConfirmation: true };
  }

  /**
   * Inicia sesión con correo y contraseña.
   */
  async signIn(email, password) {
    const res = await this.fetchFn(`${this.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: this._buildHeaders({}, false),
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password
      })
    });

    if (!res.ok) throw await this._parseError(res);
    const data = await res.json();
    const expiresAt = data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600);

    const session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: expiresAt,
      user: data.user
    };
    this._saveSession(session);
    return session;
  }

  /**
   * Renueva el token JWT si está próximo a vencer (margen de 60 segundos).
   */
  async ensureValidSession() {
    if (!this.session) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (this.session.expires_at && this.session.expires_at - nowSec > 60) {
      return this.session;
    }
    if (!this.session.refresh_token) {
      this._saveSession(null);
      return null;
    }

    const res = await this.fetchFn(`${this.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: this._buildHeaders({}, false),
      body: JSON.stringify({ refresh_token: this.session.refresh_token })
    });

    if (!res.ok) {
      if (res.status === 400 || res.status === 401) {
        this._saveSession(null);
      }
      throw await this._parseError(res);
    }

    const data = await res.json();
    const expiresAt = data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600);
    const refreshed = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || this.session.refresh_token,
      expires_at: expiresAt,
      user: data.user || this.session.user
    };
    this._saveSession(refreshed);
    return refreshed;
  }

  /**
   * Cierra la sesión actual sin borrar los datos locales de IndexedDB.
   */
  async signOut() {
    try {
      if (this.session?.access_token) {
        await this.fetchFn(`${this.url}/auth/v1/logout`, {
          method: 'POST',
          headers: this._buildHeaders({}, true)
        });
      }
    } catch (_) {
      // Continuar limpiando sesión local aunque no haya conexión
    } finally {
      this._saveSession(null);
    }
  }

  /**
   * Consulta todos los registros del usuario autenticado en una tabla (filtrado por RLS).
   */
  async fetchTable(tableName) {
    await this.ensureValidSession();
    if (!this.isAuthenticated()) throw new Error('Sesión no iniciada.');

    const res = await this.fetchFn(`${this.url}/rest/v1/${tableName}?select=*`, {
      method: 'GET',
      headers: this._buildHeaders({ Accept: 'application/json' }, true)
    });

    if (!res.ok) throw await this._parseError(res);
    return await res.json();
  }

  /**
   * Inserta o actualiza registros en lote (upsert por clave primaria compuesta user_id,id o user_id).
   */
  async upsertRows(tableName, rows, onConflict = 'user_id,id') {
    if (!Array.isArray(rows) || rows.length === 0) return;
    await this.ensureValidSession();
    if (!this.isAuthenticated()) throw new Error('Sesión no iniciada.');

    const res = await this.fetchFn(
      `${this.url}/rest/v1/${tableName}?on_conflict=${encodeURIComponent(onConflict)}`,
      {
        method: 'POST',
        headers: this._buildHeaders({
          Prefer: 'resolution=merge-duplicates,return=minimal'
        }, true),
        body: JSON.stringify(rows)
      }
    );

    if (!res.ok) throw await this._parseError(res);
  }

  /**
   * Elimina físicamente un registro por ID del usuario autenticado (protegido por RLS).
   */
  async deleteRow(tableName, id) {
    if (!id) return;
    await this.deleteRowsByIds(tableName, [id]);
  }

  /**
   * Elimina físicamente uno o varios registros por ID del usuario autenticado (en lotes seguros).
   */
  async deleteRowsByIds(tableName, ids) {
    const uniqueIds = Array.from(new Set((ids || []).filter(Boolean)));
    if (uniqueIds.length === 0) return;

    const session = await this.ensureValidSession();
    if (!session || !this.isAuthenticated()) throw new Error('Sesión no iniciada.');

    const userId = session.user.id;
    const chunkSize = 50;

    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const chunk = uniqueIds.slice(i, i + chunkSize);
      const url = chunk.length === 1
        ? `${this.url}/rest/v1/${tableName}?id=eq.${encodeURIComponent(chunk[0])}&user_id=eq.${encodeURIComponent(userId)}`
        : `${this.url}/rest/v1/${tableName}?id=in.(${chunk.map(encodeURIComponent).join(',')})&user_id=eq.${encodeURIComponent(userId)}`;

      const res = await this.fetchFn(url, {
        method: 'DELETE',
        headers: this._buildHeaders({ Prefer: 'return=minimal' }, true)
      });

      if (!res.ok) throw await this._parseError(res);
    }
  }

  /**
   * Elimina físicamente TODOS los registros del usuario autenticado en una tabla (protegido por RLS).
   */
  async deleteAllUserRows(tableName) {
    const session = await this.ensureValidSession();
    if (!session || !this.isAuthenticated()) throw new Error('Sesión no iniciada.');

    const userId = session.user.id;
    const res = await this.fetchFn(
      `${this.url}/rest/v1/${tableName}?user_id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'DELETE',
        headers: this._buildHeaders({ Prefer: 'return=minimal' }, true)
      }
    );

    if (!res.ok) throw await this._parseError(res);
  }
}

export const supabaseClient = new SupabaseClient();
