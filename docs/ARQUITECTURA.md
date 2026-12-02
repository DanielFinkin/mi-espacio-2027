# Arquitectura Técnica del Sistema
## Proyecto: Mi Espacio 2027
**Versión:** 3.0.0 (Actualizada con Identidad BIP-39, Aritmética de Céntimos BIGINT y Revocación No Destructiva)  
**Fecha:** Noviembre 2026  
**Documento:** docs/ARQUITECTURA.md  

---

## 1. Visión General y Filosofía de Diseño

"Mi Espacio 2027" se construye bajo una arquitectura desacoplada basada en el paradigma **Local-First / Offline-First**.

La base de datos local en el dispositivo (**IndexedDB**) actúa como la fuente de verdad primaria e inmediata. Toda lectura y escritura se realiza contra el almacenamiento local sin latencia de red. El backend remoto (**Supabase**) opera como nodo de persistencia en la nube, respaldo duradero y puente de sincronización bidireccional entre dispositivos autorizados.

```mermaid
flowchart TD
    subgraph ClientApp ["Aplicación Cliente (Web / PWA / Capacitor)"]
        subgraph UI ["Capa de Presentación"]
            Vistas["Vistas Modulares (HTML / CSS Vanilla)"]
            Theme["Design System (Dark Minimalist Tokens)"]
            Router["Enrutador SPA Ligero"]
        end

        subgraph CoreDomain ["Capa de Dominio & Lógica Financiera"]
            FinService["Servicio de Finanzas (Enteros en Céntimos)"]
            MathUtils["Aritmética Exacta (Cero Decimales Binarios)"]
            StateBus["Gestor de Estado & Bus de Eventos"]
            Validator["Validador de Integridad de Esquemas"]
        end

        subgraph LocalData ["Capa de Persistencia Local (IndexedDB)"]
            LocalDB["IndexedDB (Almacén Primario de Entidades)"]
            Outbox["Outbox / Cola de Mutaciones Locales"]
            ConflictsStore["Almacén de Conflictos de Sincronización"]
            AuditLog["Registro de Cambios Local (Ledger)"]
        end

        subgraph SyncEngine ["Motor de Sincronización (Local-First Sync)"]
            NetWatch["Monitor de Conectividad (Network Observer)"]
            SyncWorker["Procesador de Cola & Lotes"]
            ConflictDetector["Detector de Conflictos (3-Way / OCC)"]
            FieldMerger["Fusión no destructiva a nivel de campo"]
        end

        subgraph SecurityClient ["Capa de Identidad & Criptografía"]
            BIP39Engine["Motor BIP-39 (12 Palabras en Español - PBKDF2)"]
            VaultDerivator["Derivador HKDF (Identidad, Claves, Autenticidad)"]
            PairingClient["Cliente de Vinculación QR / PIN (Canal Seguro E2E)"]
            BackupCrypto["Firmado y Verificación HMAC-SHA256"]
        end
    end

    subgraph RemoteCloud ["Nube & Backend (Supabase)"]
        SupaAuth["Supabase Auth (Cuentas Deterministas de Bóveda)"]
        PostgresDB["PostgreSQL con RLS Estricto (auth.uid = user_id) y BIGINT en Céntimos"]
        PairingTable["Tabla Temporal de Emparejamiento (TTL 3 min, One-Time)"]
        RealtimeChannel["Canales WebSockets (Realtime) para Vinculación"]
    end

    UI --> CoreDomain
    CoreDomain --> LocalData
    LocalData <--> SyncEngine
    SyncEngine <--> PostgresDB
    SecurityClient <--> SupaAuth
    SecurityClient <--> PairingTable
    SecurityClient <--> RealtimeChannel
```

---

## 2. Decisiones Tecnológicas Adoptadas

| Componente | Tecnología Seleccionada | Justificación Técnica |
| :--- | :--- | :--- |
| **Entorno & Bundler** | **Vite + Vanilla JavaScript** | Compilación ultraligera, desarrollo con HMR, empaquetado optimizado en `dist/` para Capacitor, testing con Vitest y variables `.env` sin sobrecarga de frameworks. |
| **Identidad & Recuperación** | **Frase Mnemónica BIP-39 de 12 palabras en español** | Estándar internacional con 128 bits de entropía + 4 bits de checksum. Deriva deterministamente credenciales seguras sin formularios convencionales de login. |
| **Aritmética Monetaria** | **Enteros en Céntimos (`BIGINT` en BD / Integer en JS)** | Erradica por completo los errores de coma flotante de punto binario en JavaScript (`0.1 + 0.2`). En PostgreSQL se usa `BIGINT` en céntimos (S/ 15.20 = 1520). |
| **Almacenamiento Local** | **IndexedDB** | Base de datos NoSQL estructurada, no bloqueante, capaz de almacenar miles de registros y mutaciones offline sin el límite de 5MB de LocalStorage. |
| **Persistencia Remota** | **Supabase (PostgreSQL + RLS)** | Control de acceso estricto a nivel de fila (`auth.uid() = user_id`), eventos en tiempo real vía WebSockets y APIs automáticas con `anon_key` pública. |
| **Multiplataforma** | **PWA (Service Worker) + Capacitor** | Aplicación web en Windows 11, instalable como PWA en Android, y empaquetable como APK nativo en el futuro sin modificar la base de código. |

---

## 3. Arquitectura de Sincronización y Detección de Conflictos

Se descarta de manera explícita la estrategia simple *Last-Write-Wins* (LWW) ciega, ya que en un sistema financiero un dispositivo no debe sobrescribir silenciosamente las modificaciones de otro.

### 3.1. Identificadores Inmutables y Universales
- Toda entidad se crea en el cliente con un **UUID v4** (o UUID v7 ordenable temporalmente).
- El ID jamás muta. Ningún dispositivo depende de secuencias autoincrementales del servidor.

### 3.2. Control de Versiones y Detección de Conflictos (Control de Concurrencia Optimista - OCC)
Cada registro cuenta con las columnas:
- `version (INTEGER)`: Versión incremental monótona (1, 2, 3...).
- `updated_at (TIMESTAMPTZ)`: Marca de tiempo de la última modificación.
- `updated_by_device (UUID)`: Identificador del dispositivo que originó el cambio.

Cuando un dispositivo genera un cambio offline, su mutación encolada en `outbox_mutations` guarda:
- `entity_id`
- `base_version`: La versión que el registro tenía localmente en el momento en que el usuario realizó la edición.
- `payload`: Nuevos valores modificados en céntimos enteros.

Al sincronizar con Supabase:
1. Si `remote_version == base_version`: No ha habido cambios concurrentes en otros dispositivos. El cambio se aplica y la versión avanza a `remote_version + 1`.
2. Si `remote_version > base_version`: **Se detecta un conflicto de concurrencia.** Otro dispositivo modificó el mismo registro mientras este estaba offline.

```mermaid
flowchart TD
    Inicio["Llega mutación de Dispositivo con base_version"] --> CheckVersion{"¿remote_version == base_version?"}
    
    CheckVersion -- "Sí (Sin conflicto)" --> Aplicar["Aplicar cambio en Supabase<br/>version = remote_version + 1"]
    
    CheckVersion -- "No (Conflicto detectado)" --> AnalizarTipo{"¿Qué tipo de cambio es?"}
    
    AnalizarTipo -- "Inserción de Transacción (Ledger)" --> Additive["Operación Aditiva:<br/>Ambas transacciones se conservan con sus UUIDs distintos.<br/>No hay choque."]
    
    AnalizarTipo -- "Modificación de la Misma Transacción" --> CheckFields{"¿Modificaron campos distintos?"}
    
    CheckFields -- "Sí (Campos disjuntos)" --> FieldMerge["Fusión a nivel de campo (Field-level Merge):<br/>Se combinan ambos cambios automáticamente.<br/>version = remote_version + 1"]
    
    CheckFields -- "No (Mismo campo modificado)" --> ConflictQueue["Conflicto Duro (Hard Conflict):<br/>1. Se conserva la versión del servidor preventivamente.<br/>2. Se guarda la propuesta en 'sync_conflicts'.<br/>3. Se notifica al usuario con interfaz de resolución.<br/>4. El usuario decide el valor final sin pérdida de datos."]
```

### 3.3. Tratamiento de Eliminaciones (Tombstones) y Borrado Seguro
- No se realizan borrados físicos directos (`DELETE`).
- Se utiliza `deleted_at (TIMESTAMPTZ)` y `deleted_by_device (UUID)`.
- Si un dispositivo intenta editar un registro marcado con `deleted_at`, el sistema activa un conflicto *"Update-on-Delete"* preguntando al usuario si desea reactivar la transacción o confirmar su eliminación.

---

## 4. Política de Revocación de Dispositivos (No Destructiva)

La revocación de un dispositivo **NO debe destruir los datos locales de IndexedDB**.

```mermaid
flowchart LR
    Revocacion["Usuario revoca 'Celular' desde la PC"] --> SupaMark["Supabase marca:<br/>devices.is_active = false"]
    
    SupaMark --> SyncAttempt["Celular intenta sincronizar"]
    SyncAttempt --> Deny["Supabase rechaza petición:<br/>403 Forbidden (Device Revoked)"]
    
    Deny --> LocalState["Celular entra en 'Modo Solo Local':<br/>1. Datos en IndexedDB se conservan intactos.<br/>2. Mutaciones offline no sincronizadas se protegen.<br/>3. Se alerta al usuario en la interfaz.<br/>4. Se ofrece exportar JSON o revincular."]
```

### 4.1. Principios de la Revocación:
1. **Bloqueo Remoto Inmediato:** El dispositivo revocado pierde el permiso para leer o escribir en Supabase.
2. **Preservación de la Información Local:** Los registros existentes en el dispositivo revocado y las transacciones creadas sin conexión que no alcanzaron a enviarse **permanecen intactos** en IndexedDB.
3. **Mecanismo de Recuperación:**
   - La aplicación presenta un aviso: *"Este dispositivo ha sido desconectado de la sincronización remota. Tus datos locales están seguros"*.
   - El usuario puede:
     a) Exportar una copia de seguridad JSON completa con sus datos locales y mutaciones pendientes.
     b) Reautenticar el dispositivo introduciendo su frase de recuperación de 12 palabras, lo que reactiva la sincronización remota sin pérdida de datos.

---

## 5. Estructura de Directorios del Proyecto Independiente

El proyecto se ubica exclusivamente en `Mi-Espacio-2027/`:

```text
Mi-Espacio-2027/
├── docs/                               # Documentación canónica del sistema
│   ├── REQUISITOS.md
│   ├── ARQUITECTURA.md
│   ├── MODELO_DATOS.md
│   ├── SEGURIDAD.md
│   └── PLAN_DESARROLLO.md
├── public/                             # Activos estáticos públicos
│   ├── favicon.ico
│   ├── icons/                          # Iconografía PWA
│   ├── manifest.json                   # Manifiesto de la PWA
│   └── sw.js                           # Service Worker (Cache First para App Shell)
├── src/                                # Código fuente de la aplicación
│   ├── assets/                         # Estilos y diseño
│   │   ├── css/
│   │   │   ├── base.css                # Reset, tipografías, variables CSS dark mode
│   │   │   ├── components.css          # Tarjetas, modales, alertas de conflicto, botones
│   │   │   └── layout.css              # Grid, sidebar desktop, bottom nav móvil
│   │   └── img/
│   ├── core/                           # Núcleo y utilitarios
│   │   ├── config.js                   # Variables de entorno y constantes
│   │   ├── events.js                   # Bus de eventos reactivo
│   │   ├── money.js                    # Aritmética de céntimos enteros (toCents, fromCents)
│   │   ├── i18n.js                     # Formateador de moneda (PEN) y fechas (DD/MM/AAAA)
│   │   └── router.js                   # Enrutador SPA
│   ├── database/                       # Capa de datos local (IndexedDB)
│   │   ├── db.js                       # Instancia IndexedDB y esquemas versionados
│   │   └── repositories/               # Repositorios locales por entidad
│   │       ├── account.repo.js
│   │       ├── transaction.repo.js
│   │       ├── category.repo.js
│   │       ├── conflict.repo.js        # Almacén local de discrepancias
│   │       └── outbox.repo.js          # Almacén de cola de mutaciones
│   ├── sync/                           # Motor de Sincronización
│   │   ├── syncEngine.js               # Coordinador del ciclo de sincronización
│   │   ├── conflictDetector.js         # Detección de versiones y campos solapados
│   │   ├── fieldMerger.js              # Algoritmo de unión de campos no colisionantes
│   │   └── networkStatus.js            # Detección de estado online/offline
│   ├── auth/                           # Gestión de Identidad BIP-39 y Dispositivos
│   │   ├── bip39.js                    # Diccionario en español, checksum y mnemónicos
│   │   ├── kdf.js                      # Derivación determinista HKDF (PBKDF2-HMAC-SHA512)
│   │   ├── devicePairing.js            # Generación y validación de QR/PIN efímero
│   │   └── session.js                  # Manejo de tokens y almacenamiento local seguro
│   ├── backup/                         # Copias de Seguridad y Soberanía
│   │   ├── export.js                   # Exportador JSON con HMAC-SHA256 y CSV
│   │   └── import.js                   # Validador de autenticidad, integridad y merge seguro
│   ├── modules/                        # Módulos funcionales
│   │   ├── finances/                   # MÓDULO 1: FINANZAS PERSONALES (Céntimos BIGINT)
│   │   │   ├── finances.model.js       # Reglas de negocio contables
│   │   │   ├── finances.service.js     # Casos de uso
│   │   │   ├── finances.view.js        # Vistas e interfaz de usuario
│   │   │   └── components/             # Componentes de Finanzas
│   │   ├── dashboard/                  # Panel principal
│   │   └── settings/                   # Ajustes, dispositivos y respaldos
│   ├── services/                       # Conectividad externa
│   │   └── supabase.js                 # Cliente Supabase (solo anon_key pública)
│   └── main.js                         # Punto de entrada
├── tests/                              # Pruebas automatizadas con Vitest
│   ├── unit/
│   │   ├── money.test.js               # Pruebas de aritmética de céntimos enteros
│   │   ├── bip39.test.js               # Pruebas de mnemónicos, checksum y derivación KDF
│   │   ├── sync-conflict.test.js       # Pruebas de detección y resolución de conflictos
│   │   └── backup-hmac.test.js         # Pruebas de integridad y autenticidad HMAC
│   └── mocks/
├── .env.example                        # Ejemplo de variables sin credenciales reales
├── .gitignore
├── index.html                          # Raíz HTML
├── package.json
└── vite.config.js
```
