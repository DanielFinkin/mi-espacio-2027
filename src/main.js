/**
 * Mi Espacio 2027 - Punto de Entrada Principal (Main)
 */

import { openDatabase, getById, STORES } from './database/db.js';
import { Router } from './core/router.js';
import { renderDashboard } from './modules/dashboard/dashboard.view.js';
import { renderFinances } from './modules/finances/finances.view.js';
import { renderGoalsSection } from './modules/finances/components/goals.view.js';
import { renderSettings } from './modules/settings/settings.view.js';
import { eventBus } from './core/events.js';

// Capturar evento de instalación PWA para botón en Ajustes
window.__miEspacioInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__miEspacioInstallPrompt = e;
});

// Configuración de rutas de la aplicación
const routes = {
  dashboard: {
    title: 'Panel General',
    render: renderDashboard
  },
  finances: {
    title: 'Finanzas Personales',
    render: renderFinances
  },
  goals: {
    title: 'Metas de Ahorro',
    render: renderGoalsSection
  },
  settings: {
    title: 'Ajustes y Respaldos',
    render: renderSettings
  }
};

/**
 * Aplica la personalización editable del espacio guardada en IndexedDB.
 */
async function applyWorkspaceBranding() {
  try {
    const profile = await getById(STORES.SYSTEM_METADATA, 'workspace_profile');
    if (!profile) return;
    const titleEl = document.getElementById('brand-title-el');
    const badgeEl = document.getElementById('brand-badge-el');
    const iconEl = document.getElementById('brand-icon-el');

    if (titleEl && profile.title) {
      titleEl.textContent = profile.title;
      document.title = profile.title;
    }
    if (badgeEl && profile.subtitle) {
      badgeEl.textContent = profile.subtitle;
    }
    if (iconEl && profile.icon_letter) {
      iconEl.textContent = profile.icon_letter;
    }
  } catch (_) {}
}

/**
 * Inicialización de la aplicación
 */
async function bootstrap() {
  console.info('[Mi Espacio 2027] Iniciando aplicación en modo Local-First...');

  try {
    await openDatabase();
    await applyWorkspaceBranding();
    console.info('[Mi Espacio 2027] IndexedDB inicializado correctamente.');
  } catch (err) {
    console.warn('[Mi Espacio 2027] Advertencia en IndexedDB:', err);
  }

  eventBus.on('profile:changed', applyWorkspaceBranding);

  // Registrar Service Worker con ruta relativa (compatible con GitHub Pages y subcarpetas)
  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[Mi Espacio 2027] Service Worker no registrado:', err);
    });
  }

  // Inicializar Enrutador SPA
  const router = new Router(routes, 'app-view', 'header-page-title');
  router.init();

  // Monitor de Conectividad Local
  const syncStatusText = document.getElementById('sync-status-text');
  const syncDot = document.querySelector('.sync-dot');

  function updateNetworkStatus() {
    if (navigator.onLine) {
      if (syncStatusText) syncStatusText.textContent = 'Modo Local (Red activa)';
      if (syncDot) syncDot.className = 'sync-dot online-synced';
    } else {
      if (syncStatusText) syncStatusText.textContent = 'Modo Local (Offline activo)';
      if (syncDot) syncDot.className = 'sync-dot offline-local';
    }
  }

  window.addEventListener('online', updateNetworkStatus);
  window.addEventListener('offline', updateNetworkStatus);
  updateNetworkStatus();

  console.info('[Mi Espacio 2027] Aplicación lista.');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
