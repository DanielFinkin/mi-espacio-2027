# Especificación de Requisitos de Software (SRS)
## Proyecto: Mi Espacio 2027
**Versión:** 1.0.0  
**Fecha:** Noviembre 2026  
**Autor:** Arquitectura & Desarrollo Full-Stack Senior  
**Estado:** Propuesta Inicial para Aprobación  

---

## 1. Introducción y Propósito

"Mi Espacio 2027" es una plataforma personal integral de productividad, gestión y bienestar diseñada exclusivamente para un usuario individual. Su propósito es centralizar la gestión de la vida cotidiana (finanzas, turnos laborales, nutrición, hábitos de entrenamiento, compras y objetivos personales) en una única interfaz moderna, minimalista y segura.

El sistema opera bajo una filosofía **Offline-First**, garantizando plena funcionalidad sin conexión a internet en tres entornos:
1. **Escritorio:** Windows 11 a través de navegador moderno (Edge, Chrome, Firefox).
2. **Móvil Web:** Teléfono Android mediante Progressive Web App (PWA) instalable.
3. **Móvil Nativo:** Compilación posterior a APK para Android utilizando Apache Capacitor.

---

## 2. Decisiones de Negocio y Configuración Regional

- **Nombre oficial:** Mi Espacio 2027.
- **Idioma del sistema:** Español (Perú / Latinoamérica).
- **Moneda predeterminada:** Soles peruanos (`PEN`, símbolo `S/ `). El sistema debe almacenar montos numéricos decimales precisos con 2 dígitos fraccionarios (ej. `1250.50`).
- **Formato de visualización de fechas:** `DD/MM/AAAA` (ej. `23/11/2026`). Las fechas internas se gestionan en formato ISO 8601 (`YYYY-MM-DD` o UTC timestamps con timezone).
- **Formato de hora:** 24 horas (`HH:mm`).
- **Paleta visual:** Modo oscuro nativo (*dark mode* prioritario), con contrastes de alta legibilidad (WCAG AA mínimo), acentos elegantes (tonos esmeralda/menta sutil para finanzas positivas, acentos neutros y rojos apagados para alertas/gastos), bordes sutiles y tipografía sans-serif geométrica legible.

---

## 3. Requisitos Generales del Sistema

### 3.1. Acceso y Gestión de Identidad (Sin Login Tradicional)
- **RF-GEN-01 (Sin credenciales convencionales):** La aplicación no debe requerir inicio de sesión con correo electrónico y contraseña cada vez que el usuario ingresa.
- **RF-GEN-02 (Sesión persistente y anónima/identificada):** En el primer uso, la aplicación genera un entorno de trabajo criptográfico único asociado a un identificador seguro (`vault_id` / `user_id`).
- **RF-GEN-03 (Vinculación de dispositivos):** Un nuevo dispositivo (ej. celular) se conecta al espacio existente mediante el escaneo de un código QR temporal generado en el dispositivo principal o la introducción de un código de 6 u 8 caracteres con vigencia limitada (ej. 3 a 5 minutos).
- **RF-GEN-04 (Clave de recuperación de emergencia):** El sistema debe generar en el onboarding una clave alfanumérica de alta entropía (o frase semilla) para que el usuario pueda recuperar todo su acceso en caso de pérdida, formateo o reemplazo de sus dispositivos.

### 3.2. Disponibilidad y Persistencia
- **RF-GEN-05 (Offline-First):** La aplicación debe iniciar, consultar y registrar datos instantáneamente sin necesidad de conexión a internet, utilizando almacenamiento local en IndexedDB.
- **RF-GEN-06 (Sincronización bidireccional):** Al detectar conectividad, la aplicación debe sincronizar automáticamente los cambios pendientes con la base de datos remota (Supabase) en segundo plano, sin bloquear la interfaz.
- **RF-GEN-07 (Copias de seguridad):** El usuario podrá generar en cualquier momento un archivo de respaldo completo en formato JSON con toda su información, así como restaurarlo de manera guiada.

---

## 4. Módulo Prioritario (Fase 1): Finanzas Personales

El módulo de Finanzas Personales es el primer núcleo funcional a desarrollar. Permite llevar un control exhaustivo del flujo de efectivo, deudas y metas de ahorro.

### 4.1. Cuentas y Saldos
- **RF-FIN-01:** Gestión de múltiples cuentas financieras (ej. Efectivo, Cuenta Sueldo BCP, Cuenta Ahorros Interbank, Tarjeta de Crédito, Billetera Digital Yape/Plin).
- **RF-FIN-02:** Cada cuenta define su tipo (Efectivo, Débito, Crédito, Inversión), saldo inicial, divisa (PEN por defecto) y si se incluye en el balance neto total.
- **RF-FIN-03:** Cálculo dinámico de saldo actual basado en el saldo inicial más el histórico de transacciones verificadas.

### 4.2. Categorías y Presupuestos
- **RF-FIN-04:** Árbol de categorías personalizables para Ingresos y Gastos, con iconos vectoriales y colores asociados (ej. Vivienda, Alimentación, Transporte, Salud, Servicios, Ocio, Trabajo).
- **RF-FIN-05:** Definición de presupuestos mensuales por categoría (ej. Presupuesto para Alimentación: S/ 800.00 al mes).
- **RF-FIN-06:** Indicadores visuales de consumo presupuestario (progreso en porcentaje, saldo restante, alertas al alcanzar 80% y 100%).

### 4.3. Transacciones y Movimientos
- **RF-FIN-07 (Tipos de transacción):** Soporte para tres tipos fundamentales:
  1. **Ingreso:** Entrada de dinero a una cuenta.
  2. **Gasto:** Salida de dinero de una cuenta asociada a una categoría.
  3. **Transferencia:** Traspaso de saldo entre dos cuentas propias (sin impactar ingresos/gastos globales).
- **RF-FIN-08 (Pagos y cobros parciales):** Capacidad de registrar abonos parciales a una transacción pendiente o deuda (ej. pago de S/ 200 de una cuenta por pagar de S/ 600).
- **RF-FIN-09 (Metadatos de transacción):** Fecha de operación, fecha contable, monto en PEN, cuenta origen, cuenta destino (si aplica), categoría, notas explicativas, etiquetas y comprobante o identificador de referencia opcional.

### 4.4. Gastos e Ingresos Recurrentes
- **RF-FIN-10:** Programación de plantillas de movimientos periódicos (diario, semanal, quincenal, mensual, anual).
- **RF-FIN-11:** Detección de vencimientos próximos y generación automática o manual con confirmación de la transacción real.

### 4.5. Deudas y Cuotas
- **RF-FIN-12 (Deudas por pagar y por cobrar):** Registro de préstamos personales, compras en cuotas con tarjeta de crédito o créditos de consumo.
- **RF-FIN-13:** Configuración de número de cuotas, monto total, fecha de vencimiento de cada cuota y estado (Pendiente, Pagado parcialmente, Liquidado).
- **RF-FIN-14:** Calendario de vencimientos con proyección de compromisos financieros a 30, 60 y 90 días.

### 4.6. Objetivos de Ahorro (Metas)
- **RF-FIN-15:** Creación de fondos de ahorro (ej. Fondo de emergencia, Viaje, Laptop nueva).
- **RF-FIN-16:** Asignación de meta económica, fecha límite objetivo y registro de aportes/retiros vinculados a cuentas reales.

### 4.7. Reportes, Informes y Exportación
- **RF-FIN-17:** Reporte consolidado mensual: Balance total (Ingresos vs Gastos = Ahorro neto), desglose por categoría, tasa de ahorro.
- **RF-FIN-18:** Exportación de movimientos filtrados por rango de fechas a formato CSV estándar delimitado por comas o punto y coma, codificación UTF-8 con BOM para correcta apertura en Microsoft Excel en español.
- **RF-FIN-19:** Exportación completa del módulo financiero a archivo JSON estructurado para copia de seguridad personal.

---

## 5. Requisitos No Funcionales (RNF)

| Identificador | Categoría | Descripción |
| :--- | :--- | :--- |
| **RNF-01** | **Rendimiento** | Tiempo de carga inicial (*First Contentful Paint*) menor a 1.2 segundos en red local/cache. Las consultas a IndexedDB deben ejecutarse en menos de 50ms para listas de hasta 5,000 registros. |
| **RNF-02** | **Multiplataforma** | Diseño 100% responsivo adaptado mediante CSS Fluid (CSS Grid + Flexbox) para pantallas desde 360px (smartphones) hasta 3840px (pantallas 4K en PC). |
| **RNF-03** | **Integridad de Datos** | Todo registro debe poseer un UUID v4 o v7 único generado en el cliente para garantizar idempotencia y evitar duplicidades en sincronizaciones repetidas. |
| **RNF-04** | **Seguridad** | Ninguna clave secreta (`service_role` de Supabase) debe existir en el código cliente. Solo se utilizará la clave pública anónima (`anon_key`) con políticas estrictas de seguridad a nivel de fila (Row Level Security - RLS). |
| **RNF-05** | **Privacidad** | Los datos financieros no deben compartirse con terceros ni servicios de analítica externa no autorizados. |
| **RNF-06** | **Mantenibilidad** | Código modular estructurado por capas y componentes independientes sin acoplamiento duro. Estilo de código limpio y documentado en español. |
| **RNF-07** | **Compatibilidad Offline** | Uso de Service Workers con estrategia *Cache First* / *Stale-While-Revalidate* para la capa estática (HTML, CSS, JS, iconos), permitiendo apertura y uso en Modo Avión. |

---

## 6. Restricciones y Reglas de Desarrollo

1. **Sin datos simulados en producción:** El código base no contendrá datos financieros ficticios incrustados como valores fijos (*hardcoded*). Se utilizará un sistema de inicialización (*seeding*) opcional únicamente para pruebas en entornos locales.
2. **Evolución no destructiva de versiones:** La estructura de IndexedDB utilizará números de versión incrementales con manejadores de migración `onupgradeneeded` para preservar intactos los datos del usuario al actualizar la app.
3. **Validación estricta:** Todas las entradas numéricas deben validarse para prevenir valores negativos inesperados, divisiones por cero o desbordamientos aritméticos.
