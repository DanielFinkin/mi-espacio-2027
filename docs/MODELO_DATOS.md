# Modelo de Datos y Esquemas de Base de Datos
## Proyecto: Mi Espacio 2027
**Versión:** 3.0.0 (Actualizada con Aritmética de Céntimos BIGINT y Rigor Contable)  
**Fecha:** Noviembre 2026  
**Documento:** docs/MODELO_DATOS.md  

---

## 1. Principios de Modelado y Aritmética de Céntimos

Para erradicar de forma definitiva los errores de redondeo de punto flotante binario en JavaScript (`0.1 + 0.2 = 0.30000000000000004`), el sistema adopta las siguientes reglas innegociables:

1. **Almacenamiento en Base de Datos Remota (Supabase / PostgreSQL):**
   - Todo importe monetario se almacena en columnas de tipo **`BIGINT`** representando el valor en **céntimos enteros de sol**.
   - Ejemplo: `S/ 15.20` se almacena como el entero `1520`.
   - Ejemplo: `S/ 0.05` se almacena como el entero `5`.
   - Ejemplo: `S/ 1,250.00` se almacena como el entero `125000`.
2. **Manipulación en JavaScript e IndexedDB:**
   - En memoria y en IndexedDB, los importes son siempre de tipo `number` entero.
   - En JavaScript, `Number.MAX_SAFE_INTEGER` es $9,007,199,254,740,991$ (más de 90 billones de soles en céntimos), lo que garantiza precisión matemática absoluta en todas las sumas, restas y comparaciones.
   - Los números con punto decimal **solo existen en el momento del renderizado visual** para el usuario y se parsean inmediatamente a céntimos al leer entradas de texto en formularios.

---

## 2. Especificación del Módulo de Aritmética Monetaria (`core/money.js`)

Toda operación monetaria debe realizarse a través de este módulo utilitario:

### 2.1. Funciones de Conversión y Formateo
```javascript
/**
 * Convierte una entrada de texto o decimal a céntimos enteros seguros.
 * Parsea cadenas como "15.20", "15,20", "15" sin errores de flotante.
 * @param {string|number} input
 * @returns {number} Céntimos enteros (ej. 1520)
 */
export function toCents(input) {
  if (typeof input === 'number') {
    return Math.round(input * 100);
  }
  if (!input || typeof input !== 'string') return 0;
  
  // Limpieza de caracteres no numéricos excepto punto o coma
  const cleaned = input.trim().replace(/,/g, '.');
  const parts = cleaned.split('.');
  
  const soles = parseInt(parts[0] || '0', 10);
  let centimosStr = parts[1] || '00';
  
  if (centimosStr.length === 1) centimosStr += '0';
  const centimos = parseInt(centimosStr.substring(0, 2), 10);
  
  return (soles * 100) + centimos;
}

/**
 * Formatea céntimos enteros al estándar visual peruano en soles.
 * @param {number} cents - Céntimos enteros (ej. 1520)
 * @returns {string} Texto formateado (ej. "S/ 15.20")
 */
export function formatPEN(cents) {
  const isNegative = cents < 0;
  const absCents = Math.abs(cents);
  const soles = Math.floor(absCents / 100);
  const remainingCents = absCents % 100;
  
  const paddedCents = remainingCents.toString().padStart(2, '0');
  const formattedSoles = soles.toLocaleString('es-PE');
  
  return `${isNegative ? '-' : ''}S/ ${formattedSoles}.${paddedCents}`;
}
```

### 2.2. Reglas de Validación y Límites Monetarios
- **Importes Mínimos:** Todo gasto o ingreso debe ser mayor a cero (`cents > 0`).
- **Importe Máximo Permitido:** `10_000_000_000` céntimos (equivalente a S/ 100,000,000.00). Si un input excede este límite, se rechaza con error de validación.
- **División Exacta de Cuotas (Reparto de Residuos):**
  - Al dividir un importe en $N$ cuotas (ej. S/ 100.00 en 3 cuotas):
    - `totalCents = 10000`
    - `baseCuota = Math.floor(10000 / 3) = 3333` céntimos (S/ 33.33).
    - `residuo = 10000 % 3 = 1` céntimo.
    - Cuota 1: `3334` céntimos (S/ 33.34).
    - Cuota 2: `3333` céntimos (S/ 33.33).
    - Cuota 3: `3333` céntimos (S/ 33.33).
    - **Suma exacta:** $3334 + 3333 + 3333 = 10000$ céntimos. Cero descuadre contable.

---

## 3. Diagrama Entidad-Relación Contable

```mermaid
erDiagram
    USERS ||--o{ ACCOUNTS : "administra"
    USERS ||--o{ CATEGORIES : "organiza"
    USERS ||--o{ TRANSACTIONS : "registra"
    USERS ||--o{ BUDGETS : "establece"
    USERS ||--o{ RECURRING_RULES : "automatiza"
    USERS ||--o{ DEBTS : "gestiona"
    USERS ||--o{ SAVINGS_GOALS : "fija"
    USERS ||--o{ DEVICES : "vincula"
    USERS ||--o{ SYNC_CONFLICTS : "resuelve"

    ACCOUNTS ||--o{ TRANSACTIONS : "cuenta_origen"
    ACCOUNTS ||--o{ TRANSACTIONS : "cuenta_destino"
    CATEGORIES ||--o{ TRANSACTIONS : "clasifica"
    CATEGORIES ||--o{ BUDGETS : "limita"

    DEBTS ||--o{ DEBT_INSTALLMENTS : "se_fracciona_en"
    DEBT_INSTALLMENTS ||--o| TRANSACTIONS : "se_liquida_con"

    SAVINGS_GOALS ||--o{ SAVINGS_CONTRIBUTIONS : "recauda"
    SAVINGS_CONTRIBUTIONS ||--o| TRANSACTIONS : "asiento_contable"
```

---

## 4. Diccionario de Datos: Módulo de Finanzas (Céntimos BIGINT)

### 4.1. Tabla: `accounts` (Cuentas Financieras)
Contenedores de dinero del usuario.

| Campo | Tipo PostgreSQL | Tipo JS / IndexedDB | Restricciones / Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `string` | Clave primaria generada en el cliente. |
| `user_id` | `UUID` | `string` | Identificador de la bóveda (`auth.users.id`). |
| `name` | `VARCHAR(100)` | `string` | Nombre legible (ej. "Sueldo BCP", "Efectivo"). |
| `type` | `VARCHAR(30)` | `string` | `cash`, `bank_checking`, `bank_savings`, `credit_card`, `digital_wallet`, `investment`. |
| `currency` | `VARCHAR(3)` | `string` | `PEN` por defecto. |
| `initial_balance_cents`| `BIGINT` | `number` | Saldo inicial en céntimos (ej. `50000` = S/ 500.00). |
| `current_balance_cents`| `BIGINT` | `number` | Saldo real liquidado acumulado (`cleared`). |
| `projected_balance_cents`| `BIGINT` | `number` | Saldo proyectado a fin de mes (incluye `projected`). |
| `color` | `VARCHAR(7)` | `string` | Color hexadecimal para la interfaz. |
| `icon` | `VARCHAR(50)` | `string` | Identificador de icono vectorial. |
| `include_in_net` | `BOOLEAN` | `boolean` | `true` si suma al patrimonio neto. |
| `is_active` | `BOOLEAN` | `boolean` | `true` si la cuenta está activa. |
| `created_at` | `TIMESTAMPTZ` | `string` | Creación ISO 8601. |
| `updated_at` | `TIMESTAMPTZ` | `string` | Última actualización ISO 8601. |
| `deleted_at` | `TIMESTAMPTZ` | `string / null` | Borrado lógico (Tombstone). |
| `deleted_by_device` | `UUID` | `string / null` | Dispositivo que eliminó. |
| `version` | `INTEGER` | `number` | Versión incremental para concurrencia. |

### 4.2. Tabla: `transactions` (Libro Contable de Movimientos)
Registra todo flujo de dinero, diferenciando con rigor lo realizado de lo previsto.

| Campo | Tipo PostgreSQL | Tipo JS / IndexedDB | Restricciones / Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `string` | Clave primaria única generada en el cliente. |
| `user_id` | `UUID` | `string` | Propietario. |
| `type` | `VARCHAR(20)` | `string` | `income` (ingreso), `expense` (gasto), `transfer` (traspaso). |
| `status` | `VARCHAR(20)` | `string` | **`cleared`** (recibido/pagado, afecta saldo real), **`projected`** (previsto a futuro, NO afecta saldo real), **`reconciled`** (verificado), **`cancelled`** (anulado). |
| `amount_cents` | `BIGINT` | `number` | **Importe entero en céntimos** (`> 0`). Ej. `1520` = S/ 15.20. |
| `operation_date` | `DATE` | `string` | Fecha de operación o devengo (`YYYY-MM-DD`). |
| `cleared_date` | `DATE / null` | `string / null` | Fecha real de confirmación bancaria o pago efectivo. |
| `account_id` | `UUID` | `string` | Cuenta de cargo (salida) o abono (ingreso). |
| `destination_account_id` | `UUID / null` | `string / null` | Cuenta receptora obligatoria si `type = 'transfer'`. |
| `category_id` | `UUID / null` | `string / null` | Categoría asignada (NULL en transferencias). |
| `notes` | `TEXT` | `string` | Concepto o detalle de la operación. |
| `tags` | `TEXT[]` | `array` | Etiquetas opcionales. |
| `reference_code` | `VARCHAR(50)` | `string / null` | N° de comprobante o voucher bancario. |
| `is_recurring` | `BOOLEAN` | `boolean` | Indica si proviene de una regla periódica. |
| `recurring_rule_id`| `UUID / null` | `string / null` | Referencia a `recurring_rules`. |
| `debt_installment_id`| `UUID / null`| `string / null` | Referencia si amortiza una cuota de deuda. |
| `created_at` | `TIMESTAMPTZ` | `string` | Marca temporal de alta. |
| `updated_at` | `TIMESTAMPTZ` | `string` | Marca temporal de modificación. |
| `updated_by_device`| `UUID` | `string` | Dispositivo que originó la modificación. |
| `deleted_at` | `TIMESTAMPTZ` | `string / null` | Borrado lógico (Tombstone). |
| `deleted_by_device`| `UUID` | `string / null` | Dispositivo que eliminó. |
| `version` | `INTEGER` | `number` | Contador de versión incremental (inicia en 1). |

### 4.3. Tabla: `budgets` (Presupuestos Mensuales)
| Campo | Tipo PostgreSQL | Tipo JS / IndexedDB | Descripción |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `string` | Clave primaria. |
| `user_id` | `UUID` | `string` | Propietario. |
| `category_id` | `UUID` | `string` | Categoría limitada. |
| `month_year` | `VARCHAR(7)` | `string` | Formato `YYYY-MM` (ej. `2026-11`). |
| `budgeted_cents`| `BIGINT` | `number` | Límite en céntimos (ej. `80000` = S/ 800.00). |
| `created_at`, `updated_at`, `deleted_at`, `version` | | Auditoría y control de versión. |

### 4.4. Tablas: `debts` y `debt_installments` (Deudas y Amortizaciones)
- **`debts`**:
  - `id (UUID)`, `user_id (UUID)`.
  - `type (VARCHAR)`: `payable` (por pagar) o `receivable` (por cobrar).
  - `title (VARCHAR)`: Descripción de la obligación.
  - `counterparty (VARCHAR)`: Persona o entidad financiera.
  - `original_amount_cents (BIGINT)`: Monto total inicial en céntimos.
  - `remaining_amount_cents (BIGINT)`: Capital pendiente en céntimos.
  - `total_installments (INTEGER)`: Cantidad de cuotas pactadas.
  - `status (VARCHAR)`: `active`, `partially_paid`, `settled`, `defaulted`.
  - `created_at`, `updated_at`, `deleted_at`, `version`.

- **`debt_installments`**:
  - `id (UUID)`, `user_id (UUID)`, `debt_id (UUID)`.
  - `installment_number (INTEGER)`: Cuota actual.
  - `amount_cents (BIGINT)`: Importe de la cuota en céntimos.
  - `due_date (DATE)`: Fecha de vencimiento.
  - `status (VARCHAR)`: `pending` (por vencer), `paid` (abonada).
  - `paid_date (DATE / null)`: Fecha real del abono.
  - `transaction_id (UUID / null)`: Asiento contable en `transactions` con `status = 'cleared'` que debitó o acreditó el dinero de la cuenta.
  - `created_at`, `updated_at`, `deleted_at`, `version`.

### 4.5. Tablas: `savings_goals` y `savings_contributions` (Metas de Ahorro)
- **`savings_goals`**:
  - `id (UUID)`, `user_id (UUID)`, `title (VARCHAR)`, `target_amount_cents (BIGINT)`, `current_amount_cents (BIGINT)`, `deadline (DATE)`, `target_account_id (UUID / null)`, `status ('active'|'completed'|'paused')`, `created_at`, `updated_at`, `deleted_at`, `version`.
- **`savings_contributions`**:
  - `id (UUID)`, `user_id (UUID)`, `goal_id (UUID)`, `amount_cents (BIGINT)`, `date (DATE)`, `notes (TEXT)`, `transaction_id (UUID / null)`, `created_at`, `updated_at`, `deleted_at`, `version`.

---

## 5. Tablas del Sistema, Dispositivos y Sincronización

### 5.1. Tabla Remota en Supabase: `devices`
| Campo | Tipo PostgreSQL | Descripción |
| :--- | :--- | :--- |
| `id` | `UUID` | Identificador del dispositivo (`device_id`). |
| `user_id` | `UUID` | Bóveda propietaria. |
| `device_name` | `VARCHAR(100)` | Nombre amigable (ej. "Windows 11 PC", "Samsung S23"). |
| `device_type` | `VARCHAR(30)` | `desktop_web`, `mobile_pwa`, `android_capacitor`. |
| `is_active` | `BOOLEAN` | `true` si tiene acceso remoto; `false` si fue revocado. |
| `revoked_at` | `TIMESTAMPTZ / null`| Fecha de revocación si aplica. |
| `last_sync_at` | `TIMESTAMPTZ` | Última sincronización confirmada. |
| `created_at` | `TIMESTAMPTZ` | Fecha de vinculación inicial. |

### 5.2. Almacén Local de IndexedDB: `outbox_mutations`
| Campo | Tipo IndexedDB | Descripción |
| :--- | :--- | :--- |
| `id` | `string (UUID)` | Identificador del evento de mutación. |
| `entity` | `string` | Tabla afectada (`transactions`, `accounts`, etc.). |
| `entity_id` | `string (UUID)` | ID del registro. |
| `action` | `string` | `INSERT`, `UPDATE`, `SOFT_DELETE`. |
| `base_version` | `number` | Versión que tenía el registro en local al iniciar la edición. |
| `payload` | `object` | Datos en céntimos enteros. |
| `client_timestamp`| `number` | Marca de tiempo en milisegundos (`Date.now()`). |
| `device_id` | `string (UUID)` | Dispositivo emisor. |
| `retry_count` | `number` | Intentos de sincronización. |
| `error_log` | `string / null` | Detalle del último error. |

### 5.3. Almacén Local de IndexedDB: `sync_conflicts`
Almacena discrepancias concurrentes detectadas que no pudieron fusionarse automáticamente a nivel de campo.

| Campo | Tipo IndexedDB | Descripción |
| :--- | :--- | :--- |
| `id` | `string (UUID)` | Identificador del conflicto. |
| `entity` | `string` | Entidad afectada (ej. `transactions`). |
| `entity_id` | `string (UUID)` | ID del registro en colisión. |
| `local_version` | `number` | Versión local. |
| `remote_version` | `number` | Versión encontrada en Supabase. |
| `local_payload` | `object` | Estado propuesto localmente en céntimos. |
| `remote_payload` | `object` | Estado registrado en el servidor en céntimos. |
| `conflicting_fields`| `array` | Campos en discrepancia (ej. `['amount_cents']`). |
| `status` | `string` | `unresolved` o `resolved`. |
| `created_at` | `string` | Marca temporal ISO. |
