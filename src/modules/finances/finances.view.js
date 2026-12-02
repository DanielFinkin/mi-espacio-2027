/**
 * Mi Espacio 2027 - Módulo de Finanzas Personales (Fase 1 Completa)
 * Navegación modular completa: Cuentas, Movimientos, Categorías, Presupuestos, Deudas y Metas.
 */

import { renderAccountsSection } from './components/accounts.view.js';
import { renderTransactionsSection } from './components/transactions.view.js';
import { renderCategoriesSection } from './components/categories.view.js';
import { renderBudgetsSection } from './components/budgets.view.js';
import { renderDebtsSection } from './components/debts.view.js';
import { renderGoalsSection } from './components/goals.view.js';

const VALID_SUBTABS = ['accounts', 'transactions', 'categories', 'budgets', 'debts', 'goals'];

function getInitialSubtabFromHash() {
  const hash = window.location.hash || '';
  const queryIdx = hash.indexOf('?');
  if (queryIdx === -1) return 'accounts';
  const params = new URLSearchParams(hash.slice(queryIdx + 1));
  const requested = params.get('tab');
  return VALID_SUBTABS.includes(requested) ? requested : 'accounts';
}

export function renderFinances() {
  const container = document.createElement('div');
  container.className = 'finances-module';

  let currentSubtab = getInitialSubtabFromHash();

  container.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: var(--space-5);">
      <!-- Pestañas de Navegación del Módulo de Finanzas -->
      <div style="display: flex; gap: var(--space-2); border-bottom: 1px solid var(--border-subtle); padding-bottom: var(--space-2); overflow-x: auto;">
        <button class="btn btn-secondary btn-sm" data-subtab="accounts">
          💳 Cuentas y Saldos
        </button>
        <button class="btn btn-secondary btn-sm" data-subtab="transactions">
          📝 Movimientos
        </button>
        <button class="btn btn-secondary btn-sm" data-subtab="categories">
          🏷️ Categorías
        </button>
        <button class="btn btn-secondary btn-sm" data-subtab="budgets">
          📊 Presupuestos
        </button>
        <button class="btn btn-secondary btn-sm" data-subtab="debts">
          🤝 Deudas y Cuotas
        </button>
        <button class="btn btn-secondary btn-sm" data-subtab="goals">
          🎯 Metas de Ahorro
        </button>
      </div>

      <!-- Contenedor del Submódulo Activo -->
      <div id="finances-subview"></div>
    </div>
  `;

  const subviewContainer = container.querySelector('#finances-subview');

  function renderActiveSubtab() {
    subviewContainer.innerHTML = '';

    container.querySelectorAll('[data-subtab]').forEach(btn => {
      const tabKey = btn.dataset.subtab;
      if (tabKey === currentSubtab) {
        btn.classList.add('active');
        btn.style.borderBottom = '2px solid var(--color-primary)';
        btn.style.borderRadius = 'var(--radius-sm) var(--radius-sm) 0 0';
      } else {
        btn.classList.remove('active');
        btn.style.borderBottom = 'none';
      }
    });

    if (currentSubtab === 'accounts') {
      subviewContainer.appendChild(renderAccountsSection());
    } else if (currentSubtab === 'transactions') {
      subviewContainer.appendChild(renderTransactionsSection());
    } else if (currentSubtab === 'categories') {
      subviewContainer.appendChild(renderCategoriesSection());
    } else if (currentSubtab === 'budgets') {
      subviewContainer.appendChild(renderBudgetsSection());
    } else if (currentSubtab === 'debts') {
      subviewContainer.appendChild(renderDebtsSection());
    } else if (currentSubtab === 'goals') {
      subviewContainer.appendChild(renderGoalsSection());
    }
  }

  container.querySelectorAll('[data-subtab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.subtab;
      if (!VALID_SUBTABS.includes(target)) return;
      currentSubtab = target;
      renderActiveSubtab();
    });
  });

  renderActiveSubtab();
  return container;
}
