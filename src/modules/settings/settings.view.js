/**
 * Mi Espacio 2027 - Vista de Ajustes, Respaldos, Exportación CSV y PWA
 * Soberanía total de datos locales en IndexedDB + instalación como App Web Progresiva.
 */

import { getAll, getById, putItem, putBatch, openDatabase, STORES } from '../../database/db.js';
import { accountService } from '../finances/services/account.service.js';
import { categoryService } from '../finances/services/category.service.js';
import { transactionService } from '../finances/services/transaction.service.js';
import { budgetService } from '../finances/services/budget.service.js';
import { debtService } from '../finances/services/debt.service.js';
import { goalService } from '../finances/services/goal.service.js';
import { ACCOUNT_TYPES } from '../finances/models/account.model.js';
import { CATEGORY_TYPES } from '../finances/models/category.model.js';
import { TRANSACTION_TYPES, TRANSACTION_STATUS } from '../finances/models/transaction.model.js';
import { DEBT_TYPES, DEBT_SUBTYPES } from '../finances/models/debt.model.js';
import { centsToDecimalString } from '../../core/money.js';
import { syncService } from '../../sync/sync.service.js';
import { eventBus } from '../../core/events.js';

const BACKUP_STORES = [
  STORES.ACCOUNTS,
  STORES.CATEGORIES,
  STORES.TRANSACTIONS,
  STORES.BUDGETS,
  STORES.DEBTS,
  STORES.DEBT_INSTALLMENTS,
  STORES.SAVINGS_GOALS
];

async function sha256Hex(text) {
  if (typeof crypto === 'undefined' || !crypto.subtle) return 'unavailable';
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  // Mitigar inyección de fórmulas en Excel
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes('"') || str.includes(',') || str.includes(';') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function renderSettings() {
  const container = document.createElement('div');
  container.className = 'settings-view';

  let statusMessage = null;

  async function loadAndRender() {
    const counts = {};
    for (const store of BACKUP_STORES) {
      const items = await getAll(store);
      counts[store] = items.filter(i => !i.deleted_at).length;
    }

    const savedProfile = (await getById(STORES.SYSTEM_METADATA, 'workspace_profile')) || {
      title: 'Mi Espacio',
      subtitle: '2027 • App Local',
      icon_letter: 'E'
    };

    const canInstallPwa = Boolean(window.__miEspacioInstallPrompt);
    const isStandalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
    const syncStatus = syncService.getStatus();
    const lastSyncLabel = syncStatus.lastSyncAt
      ? new Date(syncStatus.lastSyncAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : 'Pendiente';

    container.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: var(--space-5);">

        ${statusMessage ? `
          <div class="card" style="padding: var(--space-3) var(--space-4); border-left: 4px solid ${statusMessage.type === 'error' ? 'var(--color-expense)' : 'var(--color-income)'};">
            <span style="font-size: 0.9rem; color: var(--text-primary);">${statusMessage.text}</span>
          </div>
        ` : ''}

        <!-- Tarjeta Principal: Sincronización en la Nube Celular <-> PC (Supabase) -->
        <div class="card" style="border-left: 4px solid ${syncStatus.isAuthenticated ? 'var(--color-income)' : 'var(--color-primary)'};">
          <div class="card-header">
            <span class="card-title">☁️ Sincronización en la Nube (Celular ↔ Web)</span>
            <span class="badge ${syncStatus.isAuthenticated ? 'badge-income' : 'badge-projected'}">
              ${syncStatus.isAuthenticated ? (syncStatus.state === 'syncing' ? 'Sincronizando...' : 'Conectado') : 'Sin sesión'}
            </span>
          </div>

          ${syncStatus.isAuthenticated ? `
            <p style="color: var(--text-secondary); font-size: 0.9rem; margin-top: 0;">
              Sesión activa como <strong>${syncStatus.user?.email || 'Usuario'}</strong>.
              Todo lo que crees o edites en tu celular o PC se sincroniza automáticamente con tu bóveda privada (RLS).
            </p>
            <div style="font-size: 0.8rem; color: var(--text-muted); margin-bottom: var(--space-4);">
              Estado: <strong>${syncStatus.state}</strong> • Última sincronización: <strong>${lastSyncLabel}</strong>
              ${syncStatus.lastError ? `<div style="color: var(--color-expense); margin-top: 4px;">Detalle: ${syncStatus.lastError}</div>` : ''}
            </div>
            <div style="display: flex; gap: var(--space-3); flex-wrap: wrap;">
              <button id="btn-sync-now" class="btn btn-primary btn-sm">🔄 Sincronizar Ahora</button>
              <button id="btn-cloud-logout" class="btn btn-secondary btn-sm" style="color: var(--color-expense);">🚪 Cerrar Sesión</button>
            </div>
          ` : `
            <p style="color: var(--text-secondary); font-size: 0.9rem; margin-top: 0;">
              Inicia sesión o crea tu cuenta privada (gratis) con el mismo correo y contraseña en tu <strong>celular</strong> y tu <strong>PC</strong> para sincronizar automáticamente cuentas, movimientos, presupuestos, deudas y metas.
            </p>
            <form id="form-cloud-auth" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-3); align-items: end;">
              <div class="form-group" style="margin-bottom: 0;">
                <label class="form-label" for="cloud-email">Correo electrónico</label>
                <input type="email" id="cloud-email" class="form-input" placeholder="tu@correo.com" required autocomplete="email">
              </div>
              <div class="form-group" style="margin-bottom: 0;">
                <label class="form-label" for="cloud-password">Contraseña (mín. 6 caracteres)</label>
                <input type="password" id="cloud-password" class="form-input" placeholder="••••••••" minlength="6" required autocomplete="current-password">
              </div>
              <div style="display: flex; gap: var(--space-2); flex-wrap: wrap;">
                <button type="submit" id="btn-cloud-signin" data-auth-mode="signin" class="btn btn-primary btn-sm" style="height: 44px;">🔐 Iniciar Sesión</button>
                <button type="button" id="btn-cloud-signup" class="btn btn-secondary btn-sm" style="height: 44px;">✨ Crear Cuenta</button>
              </div>
            </form>
          `}
        </div>

        <!-- Tarjeta 0: Personalizar Espacio (Editable) -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">✏️ Personalizar Mi Espacio</span>
            <span class="badge badge-income">Editable</span>
          </div>
          <form id="form-workspace-profile" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--space-3); align-items: end;">
            <div class="form-group" style="margin-bottom: 0;">
              <label class="form-label" for="profile-title">Nombre de tu Espacio</label>
              <input type="text" id="profile-title" class="form-input" value="${savedProfile.title || 'Mi Espacio'}" maxlength="40" required>
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <label class="form-label" for="profile-subtitle">Subtítulo / Propietario</label>
              <input type="text" id="profile-subtitle" class="form-input" value="${savedProfile.subtitle || '2027 • App Local'}" maxlength="40">
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <label class="form-label" for="profile-icon">Inicial / Ícono</label>
              <input type="text" id="profile-icon" class="form-input" value="${savedProfile.icon_letter || 'E'}" maxlength="2">
            </div>
            <div>
              <button type="submit" class="btn btn-primary btn-sm" style="width: 100%; height: 44px;">💾 Guardar Perfil</button>
            </div>
          </form>
        </div>

        <!-- Tarjeta 1: App Instalable (PWA) -->
        <div class="card" style="border-left: 4px solid var(--color-primary);">
          <div class="card-header">
            <span class="card-title">📱 Aplicación Web Progresiva (PWA)</span>
            <span class="badge ${isStandalone ? 'badge-income' : 'badge-projected'}">
              ${isStandalone ? 'Instalada como App' : 'Navegador Web'}
            </span>
          </div>
          <p style="color: var(--text-secondary); font-size: 0.9rem; margin-top: 0;">
            Mi Espacio 2027 funciona 100% offline con almacenamiento local en IndexedDB y Service Worker.
            Puedes instalarla como aplicación nativa en Windows, Android o macOS directamente desde Edge o Chrome.
          </p>
          <div style="display: flex; gap: var(--space-3); flex-wrap: wrap; align-items: center;">
            ${canInstallPwa ? `
              <button id="btn-install-pwa" class="btn btn-primary btn-sm">⬇️ Instalar Mi Espacio 2027 como App</button>
            ` : `
              <span style="font-size: 0.82rem; color: var(--text-muted);">
                ${isStandalone ? 'Estás ejecutando la versión instalada como aplicación.' : 'En Edge/Chrome, haz clic en el ícono de instalación en la barra de direcciones (o Menú → Aplicaciones → Instalar este sitio como una aplicación).'}
              </span>
            `}
          </div>
        </div>

        <!-- Tarjeta 2: Resumen de Almacenamiento Local -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">🗄️ Base de Datos Local (IndexedDB)</span>
            <span class="badge badge-income">Operativa</span>
          </div>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: var(--space-3);">
            <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Cuentas</div>
              <div style="font-size: 1.3rem; font-weight: 700;">${counts[STORES.ACCOUNTS]}</div>
            </div>
            <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Categorías</div>
              <div style="font-size: 1.3rem; font-weight: 700;">${counts[STORES.CATEGORIES]}</div>
            </div>
            <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Movimientos</div>
              <div style="font-size: 1.3rem; font-weight: 700;">${counts[STORES.TRANSACTIONS]}</div>
            </div>
            <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Presupuestos</div>
              <div style="font-size: 1.3rem; font-weight: 700;">${counts[STORES.BUDGETS]}</div>
            </div>
            <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Deudas</div>
              <div style="font-size: 1.3rem; font-weight: 700;">${counts[STORES.DEBTS]}</div>
            </div>
            <div style="padding: var(--space-3); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
              <div style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase;">Metas</div>
              <div style="font-size: 1.3rem; font-weight: 700;">${counts[STORES.SAVINGS_GOALS]}</div>
            </div>
          </div>
        </div>

        <!-- Tarjeta 3: Exportación y Respaldos con Verificación SHA-256 -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">🔐 Respaldos y Exportación</span>
          </div>
          <p style="color: var(--text-secondary); font-size: 0.9rem; margin-top: 0;">
            Exporta tu base financiera completa en JSON verificado con huella SHA-256 o descarga tus movimientos en CSV compatible con Excel.
          </p>
          <div style="display: flex; gap: var(--space-3); flex-wrap: wrap;">
            <button id="btn-export-json" class="btn btn-primary btn-sm">💾 Exportar Respaldo JSON</button>
            <label class="btn btn-secondary btn-sm" style="cursor: pointer;">
              📂 Importar Respaldo JSON
              <input type="file" id="input-import-json" accept="application/json,.json" style="display: none;">
            </label>
            <button id="btn-export-csv" class="btn btn-secondary btn-sm">📊 Exportar Movimientos CSV (Excel)</button>
          </div>
        </div>

        <!-- Tarjeta 4: Datos de Demostración y Reinicio -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">✨ Datos de Demostración y Reinicio</span>
          </div>
          <p style="color: var(--text-secondary); font-size: 0.9rem; margin-top: 0;">
            Carga un conjunto de ejemplo en Soles (PEN) para explorar todos los módulos, o limpia tu base local para comenzar desde cero con tus datos reales.
          </p>
          <div style="display: flex; gap: var(--space-3); flex-wrap: wrap;">
            <button id="btn-seed-demo" class="btn btn-secondary btn-sm">🚀 Cargar Datos de Demostración</button>
            <button id="btn-clear-all-data" class="btn btn-secondary btn-sm" style="color: var(--color-expense);">🗑️ Limpiar Todos los Datos</button>
          </div>
        </div>

      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    // Eventos de Autenticación y Sincronización Cloud (Supabase)
    container.querySelector('#form-cloud-auth')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = container.querySelector('#cloud-email')?.value?.trim();
      const password = container.querySelector('#cloud-password')?.value;
      if (!email || !password) return;
      try {
        statusMessage = { type: 'success', text: 'Iniciando sesión y sincronizando con la nube...' };
        loadAndRender();
        await syncService.signIn(email, password);
        statusMessage = { type: 'success', text: `¡Sesión iniciada como ${email}! Tus datos ya están sincronizados.` };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `No se pudo iniciar sesión: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#btn-cloud-signup')?.addEventListener('click', async () => {
      const email = container.querySelector('#cloud-email')?.value?.trim();
      const password = container.querySelector('#cloud-password')?.value;
      if (!email || !password || password.length < 6) {
        statusMessage = { type: 'error', text: 'Ingresa un correo válido y una contraseña de al menos 6 caracteres.' };
        loadAndRender();
        return;
      }
      try {
        statusMessage = { type: 'success', text: 'Creando cuenta segura en Supabase...' };
        loadAndRender();
        const res = await syncService.signUp(email, password);
        if (res.requiresEmailConfirmation) {
          statusMessage = {
            type: 'success',
            text: `¡Cuenta creada para ${email}! Revisa tu correo para confirmar el enlace y luego haz clic en "Iniciar Sesión".`
          };
        } else {
          statusMessage = {
            type: 'success',
            text: `¡Cuenta creada e iniciada como ${email}! Ya puedes iniciar sesión con este mismo correo en tu celular.`
          };
        }
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al crear cuenta: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#btn-sync-now')?.addEventListener('click', async () => {
      try {
        const res = await syncService.syncAll();
        statusMessage = {
          type: 'success',
          text: `Sincronización completada (↑ ${res.pushed} enviados, ↓ ${res.pulled} recibidos).`
        };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al sincronizar: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#btn-cloud-logout')?.addEventListener('click', async () => {
      await syncService.signOut();
      statusMessage = { type: 'success', text: 'Sesión cerrada. Tus datos locales en este dispositivo se conservan intactos.' };
      loadAndRender();
    });

    container.querySelector('#form-workspace-profile')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const title = container.querySelector('#profile-title').value.trim() || 'Mi Espacio';
        const subtitle = container.querySelector('#profile-subtitle').value.trim() || '2027 • App Local';
        const icon_letter = container.querySelector('#profile-icon').value.trim().slice(0, 2) || 'E';

        await putItem(STORES.SYSTEM_METADATA, {
          key: 'workspace_profile',
          title,
          subtitle,
          icon_letter,
          updated_at: new Date().toISOString()
        });
        eventBus.emit('profile:changed');
        statusMessage = { type: 'success', text: `Perfil actualizado a "${title}".` };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al guardar perfil: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#btn-install-pwa')?.addEventListener('click', async () => {
      const promptEvt = window.__miEspacioInstallPrompt;
      if (!promptEvt) return;
      promptEvt.prompt();
      const choice = await promptEvt.userChoice;
      window.__miEspacioInstallPrompt = null;
      statusMessage = {
        type: 'success',
        text: choice.outcome === 'accepted' ? '¡Aplicación instalada correctamente!' : 'Instalación cancelada por el usuario.'
      };
      loadAndRender();
    });

    container.querySelector('#btn-export-json')?.addEventListener('click', async () => {
      try {
        const data = {};
        for (const store of BACKUP_STORES) {
          data[store] = await getAll(store);
        }
        const payloadStr = JSON.stringify(data);
        const checksum = await sha256Hex(payloadStr);
        const backup = {
          app: 'Mi Espacio 2027',
          schema_version: 1,
          exported_at: new Date().toISOString(),
          integrity_sha256: checksum,
          data
        };
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
        const dateTag = new Date().toISOString().split('T')[0];
        downloadBlob(blob, `mi-espacio-2027-backup-${dateTag}.json`);
        statusMessage = { type: 'success', text: `Respaldo JSON exportado (SHA-256: ${checksum.slice(0, 12)}...).` };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al exportar: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#input-import-json')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed.data !== 'object') {
          throw new Error('El archivo no tiene el formato de respaldo de Mi Espacio 2027.');
        }
        if (parsed.integrity_sha256 && parsed.integrity_sha256 !== 'unavailable') {
          const recomputed = await sha256Hex(JSON.stringify(parsed.data));
          if (recomputed !== 'unavailable' && recomputed !== parsed.integrity_sha256) {
            throw new Error('La verificación de integridad SHA-256 falló: el archivo fue alterado.');
          }
        }
        let restoredCount = 0;
        for (const store of BACKUP_STORES) {
          const rows = parsed.data[store];
          if (Array.isArray(rows) && rows.length > 0) {
            await putBatch(store, rows);
            restoredCount += rows.length;
          }
        }
        eventBus.emit('accounts:changed');
        eventBus.emit('categories:changed');
        eventBus.emit('transactions:changed');
        eventBus.emit('budgets:changed');
        eventBus.emit('debts:changed');
        eventBus.emit('goals:changed');
        statusMessage = { type: 'success', text: `Respaldo verificado e importado (${restoredCount} registros restaurados).` };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al importar: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#btn-export-csv')?.addEventListener('click', async () => {
      try {
        const [txs, accounts, categories] = await Promise.all([
          transactionService.getTransactions({ includeDeleted: false }),
          accountService.getAccounts(true),
          categoryService.getCategories(true)
        ]);
        const accMap = new Map(accounts.map(a => [a.id, a.name]));
        const catMap = new Map(categories.map(c => [c.id, c.name]));

        const headers = ['Fecha', 'Tipo', 'Naturaleza', 'Estado', 'Cuenta', 'Categoría', 'Importe (PEN)', 'Presupuestable', 'Descripción'];
        const rows = txs.map(tx => [
          tx.operation_date,
          tx.type,
          tx.accounting_nature || 'operating',
          tx.status,
          accMap.get(tx.account_id) || tx.account_id,
          tx.category_id ? (catMap.get(tx.category_id) || tx.category_id) : 'Transferencia',
          centsToDecimalString(tx.amount_cents),
          tx.is_budgetable === false ? 'No' : 'Sí',
          tx.description || ''
        ].map(escapeCsvCell).join(';'));

        const csvContent = '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const dateTag = new Date().toISOString().split('T')[0];
        downloadBlob(blob, `mi-espacio-2027-movimientos-${dateTag}.csv`);
        statusMessage = { type: 'success', text: `Archivo CSV exportado con ${txs.length} movimiento(s).` };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al exportar CSV: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#btn-seed-demo')?.addEventListener('click', async () => {
      try {
        await seedDemoData();
        statusMessage = { type: 'success', text: '¡Datos de demostración cargados! Revisa el Panel General y Finanzas.' };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al cargar demo: ${err.message}` };
        loadAndRender();
      }
    });

    container.querySelector('#btn-clear-all-data')?.addEventListener('click', async () => {
      const isCloudConnected = syncService.getStatus().isAuthenticated;
      const confirmMsg = isCloudConnected
        ? '¿Seguro que deseas borrar TODOS tus datos (cuentas, categorías, movimientos, presupuestos, deudas y metas) tanto de este dispositivo como de tu cuenta en Supabase? Esta acción es irreversible.'
        : '¿Seguro que deseas borrar TODOS tus datos locales (cuentas, movimientos, presupuestos, deudas y metas)? Exporta un respaldo JSON primero si deseas conservarlos.';

      if (!window.confirm(confirmMsg)) {
        return;
      }

      try {
        statusMessage = {
          type: 'success',
          text: isCloudConnected
            ? 'Eliminando todos los registros en Supabase, IndexedDB y localStorage...'
            : 'Limpiando base de datos local y localStorage...'
        };
        loadAndRender();

        const res = await syncService.clearAllData({ preserveSession: true });
        statusMessage = {
          type: 'success',
          text: res.cloudCleared
            ? `Limpieza total completada: se vaciaron ${res.tablesCleared.length} tablas en Supabase, IndexedDB y localStorage. Al recargar la página quedará 100% vacío.`
            : 'Base de datos local y localStorage limpiados por completo. Lista para comenzar desde cero.'
        };
        loadAndRender();
      } catch (err) {
        statusMessage = { type: 'error', text: `Error al limpiar datos: ${err.message}` };
        loadAndRender();
      }
    });
  }

  loadAndRender();
  return container;
}

async function seedDemoData() {
  const existingAccounts = await accountService.getAccounts(true);
  if (existingAccounts.length > 0) {
    throw new Error('Ya existen cuentas registradas en tu base local. Exporta un respaldo si deseas trabajar sobre datos reales.');
  }

  // 1. Categorías base
  const existingCats = await categoryService.getCategories(true);
  if (existingCats.length === 0 && typeof categoryService.seedDefaultCategories === 'function') {
    await categoryService.seedDefaultCategories();
  }
  let cats = await categoryService.getCategories(false);
  let catSalary = cats.find(c => c.type === CATEGORY_TYPES.INCOME);
  let catFood = cats.find(c => c.type === CATEGORY_TYPES.EXPENSE && /aliment/i.test(c.name)) || cats.find(c => c.type === CATEGORY_TYPES.EXPENSE);

  if (!catSalary) {
    catSalary = await categoryService.create({ name: 'Sueldo y Honorarios', type: CATEGORY_TYPES.INCOME, icon: '💼', color: '#10B981' });
  }
  if (!catFood) {
    catFood = await categoryService.create({ name: 'Alimentación', type: CATEGORY_TYPES.EXPENSE, icon: '🍽️', color: '#F59E0B' });
  }
  const catLoansExp = await categoryService.create({ name: 'Cuotas y Préstamos', type: CATEGORY_TYPES.EXPENSE, icon: '🏦', color: '#EF4444' }).catch(() => catFood);
  const catLoansInc = await categoryService.create({ name: 'Cobros de Préstamos', type: CATEGORY_TYPES.INCOME, icon: '🤝', color: '#3B82F6' }).catch(() => catSalary);

  // 2. Cuentas
  const bcp = await accountService.create({
    name: 'BCP Sueldo Soles',
    type: ACCOUNT_TYPES.BANK_CHECKING,
    initial_balance_cents: 450000, // S/ 4,500.00
    color: '#3B82F6',
    icon: '🏦'
  });
  await accountService.create({
    name: 'Efectivo Billetera',
    type: ACCOUNT_TYPES.CASH,
    initial_balance_cents: 38000, // S/ 380.00
    color: '#10B981',
    icon: '💵'
  });

  const today = new Date().toISOString().split('T')[0];
  const currentMonth = today.substring(0, 7);

  // 3. Movimientos del mes
  await transactionService.createTransaction({
    type: TRANSACTION_TYPES.INCOME,
    amount_cents: 380000,
    account_id: bcp.id,
    category_id: catSalary.id,
    status: TRANSACTION_STATUS.CLEARED,
    operation_date: today,
    description: 'Ingreso mensual neto'
  });

  await transactionService.createTransaction({
    type: TRANSACTION_TYPES.EXPENSE,
    amount_cents: 56000,
    account_id: bcp.id,
    category_id: catFood.id,
    status: TRANSACTION_STATUS.CLEARED,
    operation_date: today,
    description: 'Supermercado quincenal'
  });

  // 4. Presupuesto mensual
  await budgetService.createBudget({
    category_id: catFood.id,
    month_year: currentMonth,
    limit_cents: 80000 // S/ 800.00 (560/800 = 70% alerta preventiva visible!)
  });

  // 5. Deuda por pagar con 6 cuotas + 1 préstamo por cobrar
  const startDt = new Date();
  const due6 = new Date(startDt);
  due6.setMonth(due6.getMonth() + 6);
  const due2 = new Date(startDt);
  due2.setMonth(due2.getMonth() + 2);

  await debtService.createDebt({
    type: DEBT_TYPES.PAYABLE,
    subtype: DEBT_SUBTYPES.BANK_LOAN,
    title: 'Préstamo Personal BCP',
    counterparty_name: 'Banco BCP',
    original_amount_cents: 600000, // S/ 6,000.00
    interest_amount_cents: 48000,  // S/ 480.00
    start_date: today,
    due_date: due6.toISOString().split('T')[0],
    has_installments: true,
    installment_count: 6
  });

  await debtService.createDebt({
    type: DEBT_TYPES.RECEIVABLE,
    subtype: DEBT_SUBTYPES.PERSONAL,
    title: 'Préstamo a Carlos',
    counterparty_name: 'Carlos Mendoza',
    original_amount_cents: 80000, // S/ 800.00
    interest_amount_cents: 0,
    start_date: today,
    due_date: due2.toISOString().split('T')[0],
    has_installments: true,
    installment_count: 2
  });

  // 6. Meta de ahorro
  await goalService.createGoal({
    name: 'Fondo de Emergencia 2027',
    target_amount_cents: 1000000, // S/ 10,000.00
    saved_amount_cents: 320000,   // S/ 3,200.00
    target_date: '2027-12-31',
    icon: '🛡️',
    color: '#10B981',
    linked_account_id: bcp.id
  });
}
