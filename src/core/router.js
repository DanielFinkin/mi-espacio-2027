/**
 * Mi Espacio 2027 - Enrutador SPA Ligero basado en Hash
 */

export class Router {
  constructor(routes, rootElementId = 'app-view', titleElementId = 'header-page-title') {
    this.routes = routes;
    this.root = document.getElementById(rootElementId);
    this.titleEl = document.getElementById(titleElementId);
    this.currentRoute = null;

    window.addEventListener('hashchange', () => this.handleRoute());
  }

  init() {
    if (!window.location.hash) {
      window.location.hash = '#/dashboard';
    } else {
      this.handleRoute();
    }
  }

  handleRoute() {
    const hash = window.location.hash.slice(1) || '/dashboard';
    const [rawPath, rawQuery] = hash.split('?');
    const cleanRoute = rawPath.replace(/^\//, '');
    const params = new URLSearchParams(rawQuery || '');
    const subtab = params.get('tab');

    const routeConfig = this.routes[cleanRoute] || this.routes['dashboard'];
    this.currentRoute = cleanRoute;

    // Actualizar título en header
    if (this.titleEl && routeConfig.title) {
      this.titleEl.textContent = routeConfig.title;
    }

    // Determinar ítem activo en navegación lateral/móvil
    const activeNavKey = (cleanRoute === 'finances' && (subtab === 'debts' || subtab === 'budgets'))
      ? subtab
      : cleanRoute;

    document.querySelectorAll('[data-route]').forEach(el => {
      const elRoute = el.getAttribute('data-route');
      if (elRoute === activeNavKey || (el.classList.contains('bottom-nav-item') && elRoute === cleanRoute)) {
        el.classList.add('active');
      } else {
        el.classList.remove('active');
      }
    });

    // Renderizar vista
    if (this.root && typeof routeConfig.render === 'function') {
      this.root.innerHTML = '';
      const viewElement = routeConfig.render();
      if (viewElement instanceof Node) {
        this.root.appendChild(viewElement);
      } else if (typeof viewElement === 'string') {
        this.root.innerHTML = viewElement;
      }

      if (typeof routeConfig.onMount === 'function') {
        routeConfig.onMount(this.root);
      }
    }
  }
}
