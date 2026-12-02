# Plan de Desarrollo, Pruebas y Metodología de Ejecución
## Proyecto: Mi Espacio 2027
**Versión:** 3.0.0 (Actualizada con Decisiones Aprobadas: BIP-39, Céntimos BIGINT y Revocación Segura)  
**Fecha:** Noviembre 2026  
**Documento:** docs/PLAN_DESARROLLO.md  

---

## 1. Etapas de Desarrollo Progresivo

El desarrollo se realiza de forma estrictamente modular y secuencial dentro del directorio independiente `Mi-Espacio-2027/`. Ninguna fase comienza sin la validación previa de la etapa anterior.

```mermaid
flowchart LR
    Fase0["Fase 0:<br/>Fundamentos & Setup (Vite + Dark UI)"] --> Fase1["Fase 1:<br/>Finanzas Local (Céntimos BIGINT)"]
    Fase1 --> Fase2["Fase 2:<br/>Motor Sync & Detección Conflictos"]
    Fase2 --> Fase3["Fase 3:<br/>BIP-39, QR Efímero & Revocación"]
    Fase3 --> Fase4["Fase 4:<br/>Reportes & Respaldos HMAC"]
    Fase4 --> Fase5["Fase 5:<br/>PWA & Capacitor APK"]
```

---

### Fase 0: Fundamentos y Entorno en Directorio Independiente
- **Ubicación:** `Mi-Espacio-2027/`.
- **Objetivo:** Inicializar la base técnica sin alterar el portafolio existente.
- **Entregables:**
  1. Configuración de **Vite con Vanilla JavaScript** en `Mi-Espacio-2027/`.
  2. Implementación del sistema de diseño oscuro minimalista (variables CSS para modo oscuro, contrastes WCAG AA, tipografía sans-serif tabular).
  3. Estructura de navegación responsive (Barra lateral en escritorio, barra inferior fija en móvil).
  4. Módulo de aritmética monetaria exacta de céntimos enteros (`core/money.js` con `toCents`, `formatPEN`, división con residuos).
  5. Capa base de conexión IndexedDB con esquemas v1 y soporte de migraciones seguras `onupgradeneeded`.

### Fase 1: Módulo de Finanzas Personales (Local-First 100% Funcional)
- **Objetivo:** Implementar la lógica contable en céntimos y las vistas completas operando offline en IndexedDB.
- **Entregables:**
  1. **Cuentas Financieras:** Alta, edición y balance en céntimos (`current_balance_cents` para saldo liquidado y `projected_balance_cents` para saldo a fin de mes).
  2. **Categorías Jerárquicas:** Catálogo estructurado de gastos e ingresos con iconos y colores.
  3. **Registro de Movimientos:** Formulario con separación rigurosa:
     - `status: 'projected'`: Ingresos/gastos futuros que **NO** alteran el saldo disponible de las cuentas.
     - `status: 'cleared'`: Operaciones reales confirmadas que actualizan el saldo inmediatamente.
  4. **Deudas y Amortizaciones:** Gestión de deudas por pagar/cobrar, cuotas programadas y amortizaciones atómicas vinculadas a transacciones reales.
  5. **Presupuestos Mensuales:** Límites por categoría en céntimos y barras de progreso con alertas de sobregiro.
  6. **Gastos Recurrentes:** Plantillas automáticas y calendario de vencimientos a 30, 60 y 90 días.
  7. **Metas de Ahorro:** Diferenciación entre cuentas de ahorro bancarias y saldo virtual apartado.

### Fase 2: Motor de Sincronización Avanzado y Detección de Conflictos
- **Objetivo:** Conectar el almacenamiento local con Supabase garantizando que ninguna edición concurrente se sobrescriba a ciegas.
- **Entregables:**
  1. Esquemas en Supabase PostgreSQL con columnas `BIGINT` para céntimos y RLS estricto (`auth.uid() = user_id`).
  2. Almacén local `outbox_mutations` con seguimiento de `base_version`.
  3. Algoritmo de detección de conflictos (Control de Concurrencia Optimista - OCC).
  4. Fusión automática no destructiva para modificaciones concurrentes en campos disjuntos (*field-level merge*).
  5. Almacén local `sync_conflicts` y componente visual de resolución asistida para modificaciones concurrentes en un mismo campo.
  6. Propagación de eliminaciones mediante lápidas (*tombstones*) con `deleted_at`.
  7. Indicador visual de estado de sincronización en la cabecera (Sincronizado, Pendiente, Conflicto).

### Fase 3: Identidad BIP-39, Vinculación QR y Revocación No Destructiva
- **Objetivo:** Identidad soberana sin contraseñas manuales, vinculación ágil por QR y revocación segura.
- **Entregables:**
  1. Motor BIP-39 con diccionario oficial en español de 2,048 palabras y verificación de checksum.
  2. Función de derivación determinista HKDF (`vault_user_id`, `vault_password`, `K_backup_auth`).
  3. Módulo de emparejamiento de segundo dispositivo mediante código QR (que contiene clave simétrica temporal `K_pair` de 256 bits) con vigencia máxima de 3 minutos y destrucción tras uso único.
  4. Canal de comunicación seguro a través de WebSockets de Supabase Realtime con aprobación física en el dispositivo emisor.
  5. Módulo de revocación en Supabase que bloquea el acceso remoto pero **conserva intacta la base local en IndexedDB** y permite exportar o revincular.
  6. Pantalla de recuperación de emergencia asistida por frase mnemónica de 12 palabras.

### Fase 4: Reportes, Exportación CSV y Respaldos con Firma HMAC
- **Objetivo:** Análisis financiero y soberanía total sobre los datos sin depender de la nube.
- **Entregables:**
  1. Panel de análisis financiero mensual: Balances, tasa de ahorro y gráficos de distribución de gastos.
  2. Exportación a CSV formateado para Excel en español (UTF-8 BOM y neutralización de inyecciones de fórmulas).
  3. Exportador de respaldo completo en archivo JSON estructurado con firma criptográfica de autenticidad **HMAC-SHA256**.
  4. Importador con verificación de autenticidad e integridad, y detección de obsolescencia (alerta asistida ofreciendo Fusión Inteligente sin duplicados o Reemplazo Total tras escribir `"RESTAURAR Y REEMPLAZAR"`).

### Fase 5: PWA y Preparación para Capacitor
- **Objetivo:** Experiencia instalable en Android y empaquetado nativo a APK.
- **Entregables:**
  1. Configuración de `manifest.json`, iconos adaptativos y colores de tema oscuro.
  2. Service Worker con estrategia *Cache First* para el App Shell (carga inmediata sin conexión).
  3. Pruebas táctiles y de rendimiento en navegadores móviles reales.
  4. Preparación de `capacitor.config.json` para futura compilación directa con `npx cap run android`.

---

## 2. Batería de Pruebas Obligatorias

```mermaid
flowchart TD
    subgraph SuitePruebas ["Matriz de Calidad y Verificación"]
        T1["Pruebas Unitarias de Céntimos (core/money.js)"]
        T2["Pruebas de Diccionario, Checksum y KDF (BIP-39)"]
        T3["Pruebas de Separación Contable (Previsto vs Real)"]
        T4["Pruebas de Concurrencia y Sincronización (OCC)"]
        T5["Pruebas de Revocación No Destructiva"]
        T6["Pruebas de Integridad y Autenticidad HMAC en Respaldos"]
    end
```

### 2.1. Pruebas Unitarias (Lógica Contable y Criptográfica)
- **Aritmética de Céntimos (`money.test.js`):**
  - Parsing de inputs: `"15.20"` -> `1520`, `"15,2"` -> `1520`, `"0.05"` -> `5`.
  - Formateo visual: `1520` -> `"S/ 15.20"`, `10000000` -> `"S/ 100,000.00"`.
  - Sumas repetitivas sin pérdida de precisión: `10 + 20 = 30` céntimos.
  - Reparto de residuos en cuotas impares: S/ 100 en 3 cuotas = `[3334, 3333, 3333]` céntimos (suma exacta: 10000 céntimos).
- **Motor BIP-39 y KDF (`bip39.test.js`):**
  - Generación de 12 palabras válidas a partir de 128 bits de entropía.
  - Rechazo de palabras fuera del diccionario oficial en español.
  - Rechazo de frases con checksum incorrecto o palabras cambiadas de orden.
  - Verificación de que una misma frase genera deterministamente los mismos identificadores `vault_user_id` y `vault_password`.
- **Separación de Estados Financieros:**
  - Comprobar que transacciones con `status = 'projected'` no modifican `current_balance_cents`.
  - Al cambiar a `status = 'cleared'`, el balance se actualiza atómicamente.

### 2.2. Pruebas de Integración y Sincronización
- **Prueba de Fusión de Campos Disjuntos:**
  - Dispositivo A edita `notes` offline; Dispositivo B edita `category_id` offline.
  - Al sincronizar, ambos cambios se combinan sin conflicto y se incrementa `version`.
- **Prueba de Conflicto Duro:**
  - Dispositivo A edita `amount_cents = 6000`; Dispositivo B edita `amount_cents = 7000`.
  - El sistema detecta colisión en el mismo campo, protege la versión del servidor, almacena la propuesta en `sync_conflicts` y activa el diálogo de resolución.
- **Prueba de Revocación No Destructiva:**
  - Marcar un dispositivo como revocado en Supabase.
  - Intentar sincronizar -> Comprobar error 403 `DeviceRevoked`.
  - Comprobar que los datos en IndexedDB y las mutaciones en `outbox_mutations` permanecen intactos y que el usuario puede exportar su respaldo JSON.
- **Prueba de Autenticidad HMAC en Respaldos:**
  - Exportar un archivo JSON firmado.
  - Modificar un número en el bloque de datos con un editor de texto.
  - Intentar importar -> Comprobar que el validador HMAC-SHA256 detecta la manipulación y rechaza el archivo.
  - Importar un respaldo anterior a los datos locales -> Comprobar que se bloquea la sobrescritura silenciosa y se ofrece el modo fusión.
