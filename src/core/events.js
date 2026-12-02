/**
 * Mi Espacio 2027 - Bus de Eventos Ligero (Pub/Sub)
 */

class EventBus {
  constructor() {
    this.listeners = new Map();
  }

  /**
   * Suscribe una función a un evento.
   * @param {string} event 
   * @param {Function} callback 
   * @returns {Function} Función para cancelar la suscripción
   */
  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(callback);
    return () => this.off(event, callback);
  }

  /**
   * Desuscribe una función de un evento.
   * @param {string} event 
   * @param {Function} callback 
   */
  off(event, callback) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).delete(callback);
    }
  }

  /**
   * Emite un evento a todos los suscriptores.
   * @param {string} event 
   * @param {any} [data] 
   */
  emit(event, data) {
    if (this.listeners.has(event)) {
      for (const callback of this.listeners.get(event)) {
        try {
          callback(data);
        } catch (err) {
          console.error(`[EventBus] Error en suscriptor de "${event}":`, err);
        }
      }
    }
  }
}

export const eventBus = new EventBus();
