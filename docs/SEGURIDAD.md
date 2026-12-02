# Arquitectura de Seguridad, Identidad Criptográfica y Respaldo
## Proyecto: Mi Espacio 2027
**Versión:** 3.0.0 (Actualizada con Especificación BIP-39, Autenticidad HMAC y Revocación No Destructiva)  
**Fecha:** Noviembre 2026  
**Documento:** docs/SEGURIDAD.md  

---

## 1. Sistema de Identidad Criptográfica (Frase BIP-39)

Se descarta el uso de formularios tradicionales de inicio de sesión (email/contraseña manuales) y de cuentas anónimas volátiles. 

La identidad del usuario se fundamenta en el estándar internacional **BIP-39**, garantizando soberanía absoluta, ausencia de puertas traseras (*Zero-Knowledge Architecture*) y reproducibilidad determinista de credenciales.

```mermaid
flowchart TD
    subgraph SeedGen ["1. Generación de Frase Maestra (Onboarding en Dispositivo A)"]
        Entropy["Entropía Criptográfica (128 bits aleatorios puros)"]
        Checksum["4 bits de Checksum (SHA-256 de la entropía)"]
        Mnemonic["12 Palabras en Español (Diccionario Oficial BIP-39)"]
        Entropy & Checksum --> Mnemonic
    end

    subgraph Derivation ["2. Derivación Determinista de Bóveda (KDF)"]
        PBKDF2["PBKDF2-HMAC-SHA512 (2048 iteraciones, Salt: 'mnemonic')"]
        MasterSeed["Semilla Maestra de Bóveda (512 bits)"]
        HKDF["HKDF-SHA256 (Expansión con Contextos Separados)"]
        
        Mnemonic --> PBKDF2 --> MasterSeed --> HKDF
        
        HKDF -->|"info: 'miespacio-user-id'"| VaultEmail["vault_user_id: vault_a8f9c1... @miespacio.internal"]
        HKDF -->|"info: 'miespacio-auth-secret'"| VaultPass["vault_password: (64 chars base64, 256 bits entropía)"]
        HKDF -->|"info: 'miespacio-backup-auth'"| BackupKey["K_backup_auth: (Clave simétrica para HMAC de respaldos)"]
    end

    subgraph SupaExecution ["3. Autenticación en Supabase"]
        AuthCall["supabase.auth.signUp() / signInWithPassword()<br/>[Transparente en segundo plano]"]
        VaultEmail & VaultPass --> AuthCall
        AuthCall --> JWT["Sesión JWT Persistente y user_id UUID"]
    end
```

---

## 2. Flujo Completo de Recuperación de Identidad

### 2.1. Definición de Credenciales y Parámetros Criptográficos
- **Identificador de Usuario (`vault_user_id`):**
  - Generado a partir de la semilla BIP-39 mediante `HKDF-SHA256` con la etiqueta de contexto `"miespacio-user-id"`.
  - Se codifica como un correo sintético interno: `vault_<hex_32>@miespacio.internal`.
  - Este identificador es inmutable, determinista y único para esa frase mnemónica.
- **Contraseña Interna de Bóveda (`vault_password`):**
  - Derivada mediante `HKDF-SHA256` con la etiqueta de contexto `"miespacio-auth-secret"`.
  - Posee 256 bits de entropía real (codificada en una cadena segura de 64 caracteres).
  - Nunca es visible para el usuario; se calcula en memoria exclusivamente durante el registro y la recuperación.
- **Clave de Autenticidad de Respaldos (`K_backup_auth`):**
  - Derivada con la etiqueta de contexto `"miespacio-backup-auth"`. Clave de 256 bits empleada para firmar y validar copias de seguridad con HMAC.

### 2.2. Procedimiento de Recuperación (Pérdida Total de Dispositivos)
Si el usuario extravía su celular y formatea su computadora:
1. Abre la aplicación en cualquier dispositivo nuevo y hace clic en **"Recuperar mi espacio"**.
2. La interfaz presenta 12 casillas secuenciales numeradas para ingresar las palabras.
3. **Validación Exhaustiva en el Cliente (Prevención de Errores):**
   - **Validación de Diccionario:** Cada palabra se comprueba contra el diccionario oficial BIP-39 en español (2,048 palabras). Si una palabra contiene un error tipográfico (ej. *"arboll"* en vez de *"árbol"*), el sistema resalta el campo de inmediato y sugiere opciones válidas basadas en el prefijo.
   - **Validación de Checksum:** El sistema calcula los 4 bits de suma de comprobación de los 128 bits de entropía. Si las palabras no corresponden a una frase BIP-39 legítima o si se ingresaron en orden alterado, la interfaz advierte: *"La frase es inválida. Revisa el orden y la ortografía de las 12 palabras"*.
4. **Ejecución de la Recuperación:**
   - El cliente ejecuta la derivación criptográfica determinista, obteniendo exactamente el mismo `vault_user_id` y `vault_password`.
   - Llama a `supabase.auth.signInWithPassword({ email: vault_user_id, password: vault_password })`.
   - Supabase valida las credenciales y devuelve el token de sesión autenticado.
   - El dispositivo registra su nuevo `device_id` en la tabla `devices`.
   - Se inicia la descarga completa de la base de datos remota hacia IndexedDB.

### 2.3. Manejo de Errores y Protección contra Fuerza Bruta
- **Inviabilidad Matemática de Fuerza Bruta:**
  - 12 palabras de BIP-39 representan $2048^{12} = 2^{132}$ combinaciones posibles ($5.4 \times 10^{39}$). Un atacante necesitaría billones de años para acertar una frase al azar.
- **Protección contra Intentos Automatizados:**
  - En Supabase: El endpoint `/auth/v1/token` implementa *rate limiting* por dirección IP (máximo 5 peticiones por minuto).
  - En el cliente: Se aplica retardo exponencial tras cada intento fallido (1s, 5s, 15s, 60s) bloqueando el botón de envío.
- **Frase Válida pero Bóveda Inexistente:**
  - Si una frase cumple el checksum pero nunca ha sido registrada en Supabase, la API retorna error `400 (Invalid credentials)`. El cliente informa: *"No se encontró ninguna bóveda registrada con esta frase. Verifica las palabras ingresadas"*.

### 2.4. ¿Qué sucede si se pierde la frase de recuperación?
- **Escenario 1 (Aún se conserva al menos un dispositivo activo):**
  - El usuario puede ingresar a *Configuración > Seguridad > Ver Frase de Recuperación*. Tras confirmar la acción (o validar PIN/biometría del dispositivo), la app revela las 12 palabras para que el usuario las vuelva a anotar y respaldar.
- **Escenario 2 (Se pierden todos los dispositivos Y se pierde la frase de 12 palabras):**
  - **Los datos son irrecuperables por diseño.** Al no existir puertas traseras ni cuentas maestras de soporte, nadie (ni los administradores de Supabase ni desarrolladores) tiene la capacidad técnica de reconstruir la clave criptográfica.

---

## 3. Procedimiento Completo de Vinculación por Código QR

Para conectar un nuevo dispositivo sin transcribir las 12 palabras mnemónicas:

```mermaid
sequenceDiagram
    autonumber
    actor Daniel
    participant DispA as Dispositivo A (PC Activa)
    participant SupaDB as Supabase (Realtime / BD)
    participant DispB as Dispositivo B (Celular Nuevo)

    Daniel->>DispA: Clic en "Vincular Dispositivo"
    DispA->>DispA: Genera secreto simétrico efímero (K_pair de 256 bits)
    DispA->>DispA: Genera UUID pairing_id y PIN de 6 dígitos
    DispA->>SupaDB: Inserta ticket en 'device_pairings' (hash del PIN, TTL: 3 min)
    DispA->>Daniel: Muestra QR en pantalla conteniendo { pairing_id, K_pair }

    Daniel->>DispB: Abre la app -> "Vincular con dispositivo activo"
    Daniel->>DispB: Escanea el código QR con la cámara
    DispB->>DispB: Extrae pairing_id y K_pair de la imagen óptica
    DispB->>SupaDB: Conecta a canal WebSocket 'pairing:[pairing_id]'
    DispB->>SupaDB: Envía solicitud con huella y nombre "Samsung Galaxy S23"
    SupaDB-->>DispA: Notifica solicitud entrante

    DispA->>Daniel: Modal de Confirmación:<br/>"¿Autorizar vinculación de Celular Samsung Galaxy S23?"
    Daniel->>DispA: Clic en "Autorizar"
    
    DispA->>DispA: Cifra las credenciales de la bóveda con K_pair (AES-GCM-256)
    DispA->>SupaDB: Envía paquete cifrado al canal Realtime
    SupaDB-->>DispB: Entrega paquete cifrado a Dispositivo B
    
    DispB->>DispB: Descifra credenciales con K_pair
    DispB->>SupaDB: Inicia sesión formal y registra su 'device_id' en 'devices'
    DispA->>SupaDB: Marca ticket de pairing como 'consumed' (destrucción inmediata)
    DispB->>Daniel: ¡Dispositivo vinculado con éxito!
```

### 3.1. Propiedades de Seguridad del Código QR
1. **Caducidad Estricta (TTL):** El ticket en `device_pairings` expira automáticamente a los **3 minutos** mediante una política en PostgreSQL. Transcurrido ese tiempo, cualquier solicitud es rechazada con `410 Gone`.
2. **Uso Único (*One-Time Token*):** Al primer uso exitoso o intento rechazado, el ticket se marca como `consumed` y se invalida para siempre.
3. **No Exposición de Secretos Permanentes:** El código QR **JAMÁS** contiene las 12 palabras ni contraseñas maestras. Contiene únicamente un identificador efímero y una clave simétrica temporal `K_pair` de 256 bits generada en memoria.
4. **Cifrado Extremo a Extremo en Tránsito:** Las credenciales viajan a través de los WebSockets de Supabase cifradas con `AES-GCM-256`. Los servidores de Supabase solo transportan texto cifrado ininteligible.
5. **Cancelación Inmediata por el Usuario:** En el Dispositivo A existe un botón visible **"Cancelar Vinculación"** que destruye el ticket en Supabase y cierra el canal en cualquier instante antes de la confirmación.

---

## 4. Política de Revocación de Dispositivos (No Destructiva)

La revocación de un dispositivo **NO debe eliminar los datos locales de IndexedDB ni purgar transacciones no sincronizadas**.

### 4.1. Procedimiento de Revocación
1. Desde el dispositivo principal, el usuario ingresa a *Configuración > Dispositivos Vinculados*.
2. Selecciona el dispositivo que desea desvincular y pulsa **"Revocar Acceso"**.
3. En Supabase se ejecuta:
   ```sql
   UPDATE public.devices 
   SET is_active = false, revoked_at = NOW() 
   WHERE id = 'device_id_seleccionado' AND user_id = auth.uid();
   ```
4. **Comportamiento en el Dispositivo Revocado:**
   - La siguiente petición de sincronización es rechazada con código `403 Forbidden (Device Revoked)`.
   - **Preservación Local:** El cliente **NO** vacía la base de datos IndexedDB. Todos los registros y las mutaciones encoladas en `outbox_mutations` se preservan intactos.
   - **Estado "Modo Solo Local":** La interfaz cambia a modo de advertencia amigable:
     > *"Este dispositivo ha sido desconectado de la sincronización remota. Tus datos locales están seguros y puedes seguir consultándolos."*
   - **Acciones Disponibles para el Usuario en el Equipo Revocado:**
     a) **Exportar Copia de Respaldo JSON:** Descargar un archivo completo con todos sus datos locales y mutaciones pendientes.
     b) **Reactivar Sincronización:** Ingresar la frase de recuperación de 12 palabras para renovar credenciales y sincronizar los cambios pendientes sin perder información.

---

## 5. Copias de Seguridad: Integridad, Autenticidad (HMAC) y Prevención de Sobrescritura

### 5.1. ¿Por qué SHA-256 no es suficiente para autenticidad?
El hash SHA-256 valida únicamente la **integridad** (detecta si el archivo se corrompió al descargarse o si le falta un carácter). Sin embargo, un atacante o un script malicioso podría modificar los montos del JSON y recalcular un nuevo SHA-256 válido.

Para garantizar **autenticidad** (certeza de que el archivo fue emitido legítimamente por la bóveda del usuario), se utiliza un código de autenticación de mensajes basado en hash: **HMAC-SHA256**.

```mermaid
flowchart LR
    subgraph Exportacion ["Exportación de Respaldo"]
        DataPayload["Bloque 'data' (Cuentas, Transacciones en Céntimos)"]
        Key["Clave K_backup_auth (Derivada de la frase BIP-39)"]
        HMACGen["HMAC-SHA256(data, K_backup_auth)"]
        
        DataPayload & Key --> HMACGen --> Signature["meta.auth_signature (HMAC de 64 caracteres hex)"]
    end

    subgraph Importacion ["Importación y Verificación"]
        File["Archivo JSON Seleccionado"]
        VerifyHMAC["Verificación con K_backup_auth"]
        
        File --> VerifyHMAC
        VerifyHMAC -- "Firma Válida" --> Autentico["Copia Auténtica y No Alterada"]
        VerifyHMAC -- "Firma Inválida" --> Alerta["Rechazo Inmediato:<br/>Archivo alterado o generado por otra bóveda"]
    end
```

### 5.2. Estructura Canónica del Archivo de Respaldo
```json
{
  "meta": {
    "app": "Mi Espacio 2027",
    "version": "1.0.0",
    "schema_version": 3,
    "exported_at": "2026-11-23T10:50:00.000Z",
    "vault_user_id": "vault_a8f9c1... @miespacio.internal",
    "latest_transaction_date": "2026-11-23",
    "highest_version": 428,
    "records_count": {
      "accounts": 4,
      "categories": 18,
      "transactions": 342
    },
    "integrity_sha256": "4b227777d4da1fc...",
    "auth_signature_hmac": "9f83ab21e0cd..."
  },
  "data": {
    "accounts": [ ... ],
    "categories": [ ... ],
    "transactions": [ ... ]
  }
}
```

### 5.3. Prevención de Sobrescritura de Información Más Reciente
Al importar un archivo de respaldo:
1. **Detección de Discrepancia Temporal y Versiones:**
   - El sistema analiza `meta.exported_at` y `meta.highest_version` frente al estado actual del dispositivo.
   - Si el archivo de respaldo es **anterior en el tiempo** o posee una versión menor a la existente en el equipo, la sobrescritura silenciosa queda **estrictamente bloqueada**.
2. **Diálogo Asistido de Decisión:**
   Se presenta un modal detallado:
   > *"Atención: El archivo de respaldo es del 10/11/2026 (versión 380, 310 transacciones). Tu dispositivo actual cuenta con información más reciente al 23/11/2026 (versión 428, 342 transacciones)."*
3. **Opciones Disponibles:**
   - **Opción 1: Fusión Inteligente (*Merge* No Destructivo - Recomendado por Defecto):**
     - Recorre las entidades del respaldo por UUID.
     - Inserta los registros antiguos que falten en el equipo actual.
     - Conserva intactos todos los registros nuevos creados entre el 10/11 y el 23/11.
     - Ninguna transacción reciente es eliminada ni alterada.
   - **Opción 2: Reemplazo Absoluto:**
     - Si el usuario deliberadamente desea revertir la base de datos al estado exacto del respaldo antiguo, el sistema le exige escribir la frase de confirmación:
       `"RESTAURAR Y REEMPLAZAR"`
     - Esto evita cualquier pérdida accidental provocada por un clic descuidado.

---

## 6. Políticas Estrictas de Seguridad en Supabase (RLS)

1. **Aislamiento Total por Fila:**
   - Todas las tablas operan con `ROW LEVEL SECURITY` activo.
   - Políticas con `USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)`.
2. **Cero Exposición de Secretos:**
   - Solo se configuran en el cliente `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.
   - La clave `service_role` jamás forma parte del proyecto cliente.
3. **Saneamiento contra Inyecciones CSV:**
   - Cualquier celda de texto que comience con `=`, `+`, `-` o `@` se antepone con una comilla simple (`'`) al generar reportes CSV para neutralizar inyecciones de fórmulas maliciosas en Microsoft Excel.
