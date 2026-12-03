/**
 * Mi Espacio 2027 - Vista de Componente de Cuentas Financieras (Fase 1.1)
 * Muestra saldos reales y disponibles en céntimos, gestión CRUD y diseño oscuro responsive.
 */

import { accountService } from '../services/account.service.js';
import { 
  ACCOUNT_TYPES, 
  ACCOUNT_TYPE_LABELS, 
  DEFAULT_COLORS, 
  DEFAULT_ICONS 
} from '../models/account.model.js';
import { formatPEN, toCents, centsToDecimalString } from '../../../core/money.js';
import { eventBus } from '../../../core/events.js';

export function renderAccountsSection() {
  const container = document.createElement('div');
  container.className = 'accounts-section';

  let currentAccounts = [];
  let showArchived = false;

  async function loadDataAndRender() {
    container.innerHTML = `
      <div style="padding: var(--space-8); text-align: center; color: var(--text-muted);">
        Cargando cuentas desde IndexedDB local...
      </div>
    `;

    try {
      currentAccounts = await accountService.getAccounts(showArchived);
      const summary = await accountService.getSummary();
      renderContent(summary);
    } catch (err) {
      container.innerHTML = `
        <div class="card" style="border-left: 4px solid var(--color-expense);">
          <h3 style="color: var(--color-expense);">Error al acceder a IndexedDB</h3>
          <p style="color: var(--text-secondary); margin-top: var(--space-2);">${err.message}</p>
        </div>
      `;
    }
  }

  function renderContent(summary) {
    const isNetPositive = summary.total_real_cents >= 0;
    const isProjectedPositive = summary.total_projected_cents >= 0;

    container.innerHTML = `
      <!-- 1. Barra Superior con Resumen Financiero y Acciones -->
      <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: var(--space-4); margin-bottom: var(--space-6);">
        <div>
          <h2 style="font-size: 1.5rem; font-weight: 700; color: var(--text-primary);">Cuentas y Saldos</h2>
          <p style="color: var(--text-secondary); font-size: 0.875rem; margin-top: var(--space-1);">
            Administra tus cuentas de banco, efectivo y tarjetas con precisión de céntimos enteros.
          </p>
        </div>

        <div style="display: flex; gap: var(--space-3); align-items: center; flex-wrap: wrap;">
          <label style="display: inline-flex; align-items: center; gap: var(--space-2); font-size: 0.875rem; color: var(--text-secondary); cursor: pointer; user-select: none;">
            <input type="checkbox" id="chk-show-archived" ${showArchived ? 'checked' : ''} style="cursor: pointer;">
            <span>Ver archivadas</span>
          </label>
          <button id="btn-create-account" class="btn btn-primary">
            <span>+ Nueva Cuenta</span>
          </button>
        </div>
      </div>

      <!-- 2. Tarjetas de Resumen Consolidado -->
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--space-4); margin-bottom: var(--space-6);">
        <!-- Patrimonio Neto Real -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Patrimonio Neto Real</span>
            <span class="badge ${isNetPositive ? 'badge-income' : 'badge-expense'}">
              ${isNetPositive ? 'Activo' : 'Deuda Neta'}
            </span>
          </div>
          <div class="balance-display">
            <div class="balance-amount ${isNetPositive ? 'balance-positive' : 'balance-negative'} money">
              ${formatPEN(summary.total_real_cents)}
            </div>
            <div class="balance-subtext">
              ${summary.accounts_count} ${summary.accounts_count === 1 ? 'cuenta activa' : 'cuentas activas'} en total
            </div>
          </div>
        </div>

        <!-- Patrimonio Proyectado a Fin de Mes -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Neto Proyectado</span>
            <span class="badge badge-projected">Proyección</span>
          </div>
          <div class="balance-display">
            <div class="balance-amount money" style="color: ${isProjectedPositive ? 'var(--color-income)' : 'var(--color-expense)'};">
              ${formatPEN(summary.total_projected_cents)}
            </div>
            <div class="balance-subtext">
              Incluye movimientos previstos futuros
            </div>
          </div>
        </div>
      </div>

      <!-- 3. Lista de Cuentas o Estado Vacío -->
      <div id="accounts-list-container">
        ${renderAccountsList(currentAccounts)}
      </div>

      <!-- Contenedor de Modales Dinámicos -->
      <div id="modal-container"></div>
    `;

    // Eventos de la barra superior
    const chkArchived = container.querySelector('#chk-show-archived');
    if (chkArchived) {
      chkArchived.addEventListener('change', (e) => {
        showArchived = e.target.checked;
        loadDataAndRender();
      });
    }

    const btnCreate = container.querySelector('#btn-create-account');
    if (btnCreate) {
      btnCreate.addEventListener('click', () => openAccountModal());
    }

    // Vincular botones de cada tarjeta de cuenta
    attachAccountCardEvents();
  }

  function renderAccountsList(accounts) {
    if (!accounts || accounts.length === 0) {
      return `
        <div class="card" style="text-align: center; padding: var(--space-8) var(--space-4); background-color: var(--bg-surface-elevated);">
          <div style="font-size: 3rem; margin-bottom: var(--space-3);">🏦</div>
          <h3 style="font-size: 1.25rem; font-weight: 600; color: var(--text-primary); margin-bottom: var(--space-2);">
            ${showArchived ? 'No hay cuentas archivadas' : 'No tienes cuentas registradas todavía'}
          </h3>
          <p style="color: var(--text-secondary); max-width: 480px; margin: 0 auto var(--space-5); font-size: 0.95rem;">
            Crea tu primera cuenta (efectivo, cuenta de banco o billetera) para comenzar a llevar el control 
            de tu dinero localmente en céntimos sin conexión.
          </p>
          ${!showArchived ? `
            <button id="btn-empty-create" class="btn btn-primary" style="margin: 0 auto;">
              <span>+ Crear mi primera cuenta</span>
            </button>
          ` : ''}
        </div>
      `;
    }

    return `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: var(--space-4);">
        ${accounts.map(acc => renderAccountCard(acc)).join('')}
      </div>
    `;
  }

  function renderAccountCard(acc) {
    const typeLabel = ACCOUNT_TYPE_LABELS[acc.type] || 'Cuenta';
    const isCredit = acc.type === ACCOUNT_TYPES.CREDIT_CARD;
    const isCurrentPositive = acc.current_balance_cents >= 0;
    const isAvailablePositive = acc.available_balance_cents >= 0;

    return `
      <div class="card" style="border-top: 4px solid ${acc.color || '#3B82F6'}; opacity: ${acc.is_active ? '1' : '0.6'};">
        <!-- Encabezado de la Tarjeta -->
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: var(--space-3);">
          <div style="display: flex; align-items: center; gap: var(--space-3);">
            <span style="font-size: 1.5rem;">${acc.icon || '💰'}</span>
            <div>
              <h4 style="font-size: 1.1rem; font-weight: 600; color: var(--text-primary);">${escapeHtml(acc.name)}</h4>
              <span style="font-size: 0.75rem; color: var(--text-muted);">${typeLabel}</span>
            </div>
          </div>
          <div>
            ${!acc.is_active ? '<span class="badge" style="background: var(--bg-surface-elevated); color: var(--text-muted);">Archivada</span>' : ''}
            ${!acc.include_in_net ? '<span class="badge" title="No suma al patrimonio neto total" style="background: var(--bg-surface-elevated); color: var(--text-secondary);">Excluida de Neto</span>' : ''}
          </div>
        </div>

        <!-- Cifras de Saldo -->
        <div style="margin: var(--space-4) 0; padding: var(--space-3) 0; border-top: 1px solid var(--border-subtle); border-bottom: 1px solid var(--border-subtle);">
          <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: var(--space-2);">
            <span style="font-size: 0.85rem; color: var(--text-secondary);">Saldo Contable:</span>
            <span class="money ${isCurrentPositive ? 'balance-positive' : 'balance-negative'}" style="font-size: 1.35rem; font-weight: 700;">
              ${formatPEN(acc.current_balance_cents)}
            </span>
          </div>

          <div style="display: flex; justify-content: space-between; align-items: baseline;">
            <span style="font-size: 0.85rem; color: var(--text-muted);">
              ${isCredit ? 'Disponible (Línea):' : 'Disponible:'}
            </span>
            <span class="money" style="font-size: 1.05rem; font-weight: 600; color: ${isAvailablePositive ? 'var(--color-income)' : 'var(--color-expense)'};">
              ${formatPEN(acc.available_balance_cents)}
            </span>
          </div>

          ${isCredit && acc.credit_limit_cents > 0 ? `
            <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--text-muted); margin-top: var(--space-1);">
              <span>Línea total de crédito:</span>
              <span class="money">${formatPEN(acc.credit_limit_cents)}</span>
            </div>
          ` : ''}

          ${acc.projected_balance_cents !== acc.current_balance_cents ? `
            <div style="display: flex; justify-content: space-between; font-size: 0.8rem; color: var(--color-projected); margin-top: var(--space-2); padding-top: var(--space-1); border-top: 1px dashed var(--border-subtle);">
              <span>Proyección fin de mes:</span>
              <span class="money" style="font-weight: 600;">${formatPEN(acc.projected_balance_cents)}</span>
            </div>
          ` : ''}
        </div>

        <!-- Acciones de Cuenta -->
        <div style="display: flex; justify-content: flex-end; gap: var(--space-2);">
          <button class="btn btn-secondary btn-sm btn-edit-account" data-id="${acc.id}">
            ✏️ Editar
          </button>
          ${acc.is_active ? `
            <button class="btn btn-secondary btn-sm btn-archive-account" data-id="${acc.id}" title="Archivar cuenta">
              📦 Archivar
            </button>
          ` : `
            <button class="btn btn-secondary btn-sm btn-unarchive-account" data-id="${acc.id}" title="Restaurar a activas">
              🔄 Restaurar
            </button>
          `}
          <button class="btn btn-secondary btn-sm btn-delete-account" data-id="${acc.id}" style="color: var(--color-expense);" title="Eliminar cuenta">
            🗑️
          </button>
        </div>
      </div>
    `;
  }

  function attachAccountCardEvents() {
    const btnEmpty = container.querySelector('#btn-empty-create');
    if (btnEmpty) {
      btnEmpty.addEventListener('click', () => openAccountModal());
    }

    container.querySelectorAll('.btn-edit-account').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const acc = currentAccounts.find(a => a.id === id);
        if (acc) openAccountModal(acc);
      });
    });

    container.querySelectorAll('.btn-archive-account').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (confirm('¿Deseas archivar esta cuenta? Dejará de mostrarse en la lista activa pero conservará su historial intacto.')) {
          await accountService.archive(id);
          loadDataAndRender();
        }
      });
    });

    container.querySelectorAll('.btn-unarchive-account').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        await accountService.unarchive(id);
        loadDataAndRender();
      });
    });

    container.querySelectorAll('.btn-delete-account').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        if (confirm('¿Estás seguro de eliminar esta cuenta? Se aplicará un borrado lógico seguro sin pérdida física.')) {
          await accountService.delete(id);
          loadDataAndRender();
        }
      });
    });
  }

  function openAccountModal(accountToEdit = null) {
    const modalContainer = container.querySelector('#modal-container');
    const isEditing = Boolean(accountToEdit);

    const initialColor = isEditing ? accountToEdit.color : DEFAULT_COLORS[0];
    const initialIcon = isEditing ? accountToEdit.icon : DEFAULT_ICONS[ACCOUNT_TYPES.CASH];
    const initialType = isEditing ? accountToEdit.type : ACCOUNT_TYPES.BANK_CHECKING;
    const initialBalanceStr = isEditing 
      ? centsToDecimalString(accountToEdit.initial_balance_cents) 
      : '0.00';
    const creditLimitStr = isEditing && accountToEdit.credit_limit_cents 
      ? centsToDecimalString(accountToEdit.credit_limit_cents) 
      : '0.00';

    modalContainer.innerHTML = `
      <div style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.75); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4);">
        <div class="card" style="width: 100%; max-width: 480px; max-height: 90vh; overflow-y: auto; background: var(--bg-surface-elevated); border: 1px solid var(--border-active); box-shadow: var(--shadow-lg);">
          
          <div class="card-header" style="border-bottom: 1px solid var(--border-subtle); padding-bottom: var(--space-3);">
            <h3 style="font-size: 1.2rem; font-weight: 700; color: var(--text-primary);">
              ${isEditing ? 'Editar Cuenta' : 'Nueva Cuenta Financiera'}
            </h3>
            <button id="btn-close-modal" style="font-size: 1.25rem; color: var(--text-muted); cursor: pointer;">✕</button>
          </div>

          <form id="form-account" style="margin-top: var(--space-4); display: flex; flex-direction: column; gap: var(--space-4);">
            <!-- Nombre -->
            <div class="form-group">
              <label class="form-label" for="acc-name">Nombre de la cuenta *</label>
              <input type="text" id="acc-name" class="form-input" required maxlength="100" 
                     placeholder="Ej. BCP Sueldo, Efectivo, Billetera Yape" 
                     value="${isEditing ? escapeHtml(accountToEdit.name) : ''}">
            </div>

            <!-- Tipo de Cuenta -->
            <div class="form-group">
              <label class="form-label" for="acc-type">Tipo de cuenta *</label>
              <select id="acc-type" class="form-select" ${isEditing ? 'disabled title="El tipo de cuenta no se modifica una vez creada"' : ''}>
                ${Object.entries(ACCOUNT_TYPE_LABELS).map(([val, label]) => `
                  <option value="${val}" ${val === initialType ? 'selected' : ''}>${label}</option>
                `).join('')}
              </select>
            </div>

            <!-- Saldo Inicial -->
            <div class="form-group">
              <label class="form-label" for="acc-balance">
                Saldo Inicial (Soles) *
                ${isEditing ? '<span style="font-size: 0.75rem; color: var(--text-muted);">(Fijo al dar de alta)</span>' : ''}
              </label>
              <input type="text" id="acc-balance" class="form-input tabular-nums" required
                     placeholder="0.00" 
                     ${isEditing ? 'disabled' : ''}
                     value="${initialBalanceStr}">
              <span style="font-size: 0.75rem; color: var(--text-muted);">
                Admite valores positivos, cero o negativos (ej. deuda de tarjeta de crédito).
              </span>
            </div>

            <!-- Límite de Crédito (solo visible para tarjetas de crédito) -->
            <div class="form-group" id="grp-credit-limit" style="display: ${initialType === ACCOUNT_TYPES.CREDIT_CARD ? 'flex' : 'none'};">
              <label class="form-label" for="acc-credit-limit">Línea de Crédito Total (Soles)</label>
              <input type="text" id="acc-credit-limit" class="form-input tabular-nums" 
                     placeholder="0.00" 
                     value="${creditLimitStr}">
              <span style="font-size: 0.75rem; color: var(--text-muted);">
                Utilizado para calcular tu saldo disponible para compras.
              </span>
            </div>

            <!-- Color e Icono -->
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-4);">
              <div class="form-group">
                <label class="form-label" for="acc-color">Color Distintivo</label>
                <div style="display: flex; gap: var(--space-2); align-items: center;">
                  <input type="color" id="acc-color" value="${initialColor}" style="width: 44px; height: 38px; border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); cursor: pointer; background: transparent;">
                  <span id="color-hex-label" style="font-family: var(--font-mono); font-size: 0.8rem; color: var(--text-secondary);">${initialColor}</span>
                </div>
              </div>

              <div class="form-group">
                <label class="form-label" for="acc-icon">Icono Visual</label>
                <input type="text" id="acc-icon" class="form-input" maxlength="4" style="text-align: center; font-size: 1.2rem;" value="${initialIcon}">
              </div>
            </div>

            <!-- Casilla Patrimonio Neto -->
            <div style="display: flex; align-items: center; gap: var(--space-2); margin-top: var(--space-1);">
              <input type="checkbox" id="acc-include-net" ${(!isEditing || accountToEdit.include_in_net) ? 'checked' : ''} style="cursor: pointer;">
              <label for="acc-include-net" style="font-size: 0.875rem; color: var(--text-secondary); cursor: pointer;">
                Incluir en el patrimonio neto total consolidado
              </label>
            </div>

            <div id="modal-error-msg" style="display: none; padding: var(--space-2); border-radius: var(--radius-sm); background: var(--color-expense-bg); color: var(--color-expense); font-size: 0.85rem;"></div>

            <!-- Botones -->
            <div style="display: flex; justify-content: flex-end; gap: var(--space-3); margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--border-subtle);">
              <button type="button" id="btn-cancel-modal" class="btn btn-secondary">Cancelar</button>
              <button type="submit" class="btn btn-primary">
                ${isEditing ? 'Guardar Cambios' : 'Crear Cuenta'}
              </button>
            </div>
          </form>
        </div>
      </div>
    `;

    // Lógica del formulario modal
    const modalEl = modalContainer.firstElementChild;
    const form = modalEl.querySelector('#form-account');
    const selectType = modalEl.querySelector('#acc-type');
    const grpCreditLimit = modalEl.querySelector('#grp-credit-limit');
    const inputColor = modalEl.querySelector('#acc-color');
    const labelHex = modalEl.querySelector('#color-hex-label');
    const errorMsg = modalEl.querySelector('#modal-error-msg');
    const inputIcon = modalEl.querySelector('#acc-icon');

    // Cerrar modal
    function closeModal() {
      modalContainer.innerHTML = '';
    }
    modalEl.querySelector('#btn-close-modal').addEventListener('click', closeModal);
    modalEl.querySelector('#btn-cancel-modal').addEventListener('click', closeModal);

    // Conmutar límite de crédito según tipo
    selectType.addEventListener('change', () => {
      const type = selectType.value;
      if (type === ACCOUNT_TYPES.CREDIT_CARD) {
        grpCreditLimit.style.display = 'flex';
      } else {
        grpCreditLimit.style.display = 'none';
      }
      if (!isEditing) {
        inputIcon.value = DEFAULT_ICONS[type] || '💰';
      }
    });

    inputColor.addEventListener('input', () => {
      labelHex.textContent = inputColor.value.toUpperCase();
    });

    // Guardar
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorMsg.style.display = 'none';

      try {
        const name = form.querySelector('#acc-name').value.trim();
        const type = selectType.value;
        const color = inputColor.value;
        const icon = inputIcon.value.trim() || '💰';
        const includeInNet = form.querySelector('#acc-include-net').checked;

        if (isEditing) {
          let creditLimitCents = 0;
          if (type === ACCOUNT_TYPES.CREDIT_CARD) {
            creditLimitCents = toCents(form.querySelector('#acc-credit-limit').value);
          }

          await accountService.update(accountToEdit.id, {
            name,
            color,
            icon,
            include_in_net: includeInNet,
            credit_limit_cents: creditLimitCents
          });
        } else {
          const initialBalanceCents = toCents(form.querySelector('#acc-balance').value);
          let creditLimitCents = 0;
          if (type === ACCOUNT_TYPES.CREDIT_CARD) {
            creditLimitCents = toCents(form.querySelector('#acc-credit-limit').value);
          }

          await accountService.create({
            name,
            type,
            initial_balance_cents: initialBalanceCents,
            credit_limit_cents: creditLimitCents,
            color,
            icon,
            include_in_net: includeInNet,
            currency: 'PEN'
          });
        }

        closeModal();
        loadDataAndRender();
      } catch (err) {
        errorMsg.textContent = err.message;
        errorMsg.style.display = 'block';
      }
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Refrescar automáticamente cuando sincronización o movimientos modifiquen cuentas
  eventBus.on('accounts:changed', () => {
    if (container.isConnected) {
      loadDataAndRender();
    }
  });

  // Cargar datos iniciales
  loadDataAndRender();

  return container;
}
