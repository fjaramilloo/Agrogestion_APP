# Plan de Implementación UX/UI & Operaciones Móviles: Módulos de Compras y Ventas

**Fecha:** 2026-12-16  
**Perspectivas integradas:** Operaciones (Auditor UX & Arquitecto de Flujos PWA) + Diseño (UI/UX, Ergonomía Táctil & PWA)  
**Estado:** ⏸️ Pendiente de revisión y aprobación antes de modificar código fuente.

---

## 1. Resumen Ejecutivo del Problema

Actualmente, registrar una compra o una venta desde el celular en el corral (`src/pages/Purchase.tsx` y `src/pages/Sales.tsx`) obliga a operar con un modelo de **planilla de escritorio**: primero configurar todos los parámetros y declarar de antemano el número exacto de animales, luego recorrer decenas de tarjetas simultáneas con múltiples campos y finalmente bajar hasta el fondo para confirmar. En contraste, el módulo hermano de corral (`src/pages/Weighing.tsx`) ya demostró que el flujo óptimo en campo es **búsqueda instantánea en RAM/Dexie + captura 1-a-1 con foco automático + lista editable inferior**.

### Fricciones Críticas Detectadas en Código

1. **Bloqueo por pre-conteo fijo (`Purchase.tsx:189-207`, `Sales.tsx:88-107`):**
   - El usuario debe definir `cantidad` antes de ver el primer campo de animal y pulsar **"Preparar Lista"**.
   - Una vez generada la lista (`animales.length > 0`), la cabecera completa queda bloqueada (`disabled={loading || animales.length > 0}` en `Purchase.tsx:797,808,846,865,878,893,911` y `Sales.tsx:552,572,589`).
   - No existe acción para agregar `+1` animal ni editar proveedor/comprador sin pulsar **"Reiniciar Lista"** (que destruye todos los datos digitados).
2. **Validación bloqueante por red en Ventas (`Sales.tsx:172-230, 664`):**
   - Cada chapeta dispara `validarAnimal(index)` en `onBlur` consultando Supabase con joins y activando `setLoading(true)` global, congelando todo el formulario durante la consulta.
   - Falta precarga en memoria RAM (`animalesCache` en Dexie) con autocompletado/búsqueda instantánea como en `Weighing.tsx:89-205`.
   - En teclado móvil (`enterKeyHint="search"` en `Sales.tsx:668`), no hay `onKeyDown` para `Enter`, así que pulsar "Buscar/Ir" en el teclado no valida ni avanza el foco al peso.
3. **Captura lenta por matriz de tarjetas completas en móvil (`TradeOperations.css:701-842`):**
   - Aunque las tablas ya se transforman en tarjetas bajo `<= 768px`, capturar 20–50 animales en el corral requiere hacer scroll continuo entre tarjetas, repetir selección de propietario en cada tarjeta de Compra (`Purchase.tsx:990-1002`), y bajar hasta el pie (`.trade-confirm-wrap`) para ver si todo está listo y confirmar.
4. **Riesgo de pérdida de datos y latencia percibida:**
   - **Sin borrador local (`draft`):** `animales` vive solo en `useState`; si el navegador móvil recarga la PWA al contestar una llamada o bloquear la pantalla en el corral, se pierde todo el lote.
   - **Mutaciones en serie en Ventas (`Sales.tsx:375-400`):** Se ejecuta un `insert` a `registros_pesaje` seguido de un `for` con N peticiones `PATCH` individuales a `animales`.
   - **Descarga completa innecesaria en Compras (`Purchase.tsx:104-148`):** `fetchLastTags()` descarga toda la tabla `animales` mediante `fetchAllSupabasePages` al entrar a `/compra` y tras cada compra.
5. **Ambigüedad funcional ("Compra Rápida") y navegación profunda:**
   - El botón **"Compra Rápida"** (`Purchase.tsx:526, 574-744`) abre una *Calculadora de Merma volátil* que **no guarda en base de datos**, pero su nombre induce al usuario de celular a capturar compras reales allí pensando que quedaron registradas.
   - En móvil, Compras y Ventas no están accesibles rápidamente desde `BottomNav.tsx` (requieren abrir `Sidebar` → `TRABAJO DE CAMPO`).
6. **Fricción visual y ergonómica en móvil (`TradeOperations.css`, `HistoryPages.css`, `PurchaseReport.tsx`):**
   - El encabezado (`.trade-header`) y los 6–7 campos del formulario inicial ocupan casi 2 pantallas verticales antes de llegar a la captura de chapetas.
   - Los botones `.history-action-btn` en `HistoryPages.css:64-79` tienen `min-height: 36px` (bajo el estándar táctil de `48px`), y `.summary-grid` en `PurchaseReport.tsx:87-92` fija `repeat(5, 1fr)` sin colapsar en pantallas angostas.
   - Falta una **barra inferior fija (sticky bottom bar)** sobre el `BottomNav` que muestre en vivo `Animales · Total kg · Promedio` y el botón de **Confirmar**, al alcance del pulgar.

---

## 2. Comparativa de Flujo (Antes vs. Después)

### Flujo A: Registrar Compra de 15 animales en el corral (Celular)

| Métrica | Flujo Actual (Antes) | Flujo Propuesto (Después) |
|---|---|---|
| **Pasos iniciales antes del 1.er animal** | 6–7 campos obligatorios/visibles + digitar cantidad exacta + tap "Preparar Lista" (~9 taps) | Cabecera compacta colapsable (Fecha hoy por defecto, Proveedor, Propietario general) + barra de captura abierta de inmediato (2 taps) |
| **Captura por animal** | Scroll a tarjeta N → tap chapeta → digitar → tap peso → (esquivar select propietario) → scroll a tarjeta N+1 | Barra fija "Agregar Animal": digitar chapeta → `Enter`/Siguiente → digitar peso → `Enter`/tap **Agregar** (auto-limpia y devuelve foco a Chapeta) |
| **Cambio de cantidad en marcha** | Imposible sin "Reiniciar Lista" y perder lo capturado | Dinámico: agregas o eliminas 1-a-1 en cualquier momento; en PC sigue disponible "Generar N filas" si se prefiere |
| **Corrección de cabecera (proveedor/lote)** | Bloqueada cuando hay animales; obliga a reiniciar | Editable en cualquier momento sin perder la lista ni el borrador |
| **Riesgo si se cierra el navegador** | Se pierde el 100% de la lista en `useState` | Auto-guardado en `localStorage`/Dexie (`draft`) por `fincaId` |
| **Confirmación final** | Scroll hasta el fondo de las 15 tarjetas → tap Confirmar → Modal centrado | Botón **Confirmar (15 · 3,840 kg)** siempre visible en barra inferior fija sobre `BottomNav` → Bottom-sheet de confirmación |

### Flujo B: Registrar Venta de 15 animales en el corral (Celular)

| Métrica | Flujo Actual (Antes) | Flujo Propuesto (Después) |
|---|---|---|
| **Validación de chapeta** | Consulta a Supabase en `onBlur` bloqueando toda la pantalla (`setLoading(true)`) | Búsqueda instantánea (< 5 ms) contra diccionario RAM precargado desde `localDB.animalesCache` + autocompletado de chapetas activas |
| **Ingreso por animal** | Digitar chapeta → tap fuera para `onBlur` → esperar red → tap peso → scroll siguiente tarjeta | Digitar o elegir chapeta (muestra último peso y lote en 1 línea) → `Enter` salta a Peso Salida → `Enter`/tap **Agregar a Venta** |
| **Escritura en Supabase al confirmar** | 1 `insert` + N `PATCH` secuenciales en bucle `for` | 1 RPC atómica (`registrar_venta_lote`) online / batch optimizado offline |

---

## 3. Arquitectura de Cambios por Archivo

### Principio de Diseño Multidispositivo
- **Mobile (`<= 768px`):** Captura continua **1-a-1 ("Modo Manga/Corral")** como experiencia principal: cabecera resumida en acordeón colapsable una vez elegido Proveedor/Comprador, barra de captura rápida arriba/sticky, lista compacta de animales agregados abajo (tocable para editar peso/chapeta o deslizar/tocar eliminar) y **barra sticky inferior** con resumen del lote + CTA primario.
- **Tablet (`769px – 1024px`) y Desktop (`> 1024px`):** Se conserva la potencia de carga masiva en tabla editable (con soporte para generar `N` filas o agregar de a 1, atajos `Enter`/`Tab` entre celdas, y resumen sticky sin invadir el espacio horizontal).

### Archivos a Crear

1. **`src/hooks/useTradeDraft.ts` (Nuevo)**
   - Hook reutilizable para persistir automáticamente el borrador en curso (`compra_draft_${fincaId}` y `venta_draft_${fincaId}`) en `localStorage` (debounced 250 ms) con limpieza al confirmar o reiniciar, y banner de recuperación si había un lote sin terminar al volver a abrir la app en el corral.
2. **`src/hooks/useActiveHerdDictionary.ts` (Nuevo)**
   - Extrae y unifica la lógica probada de `Weighing.tsx` (`localDB.animalesCache` → `Map` en RAM + refresco en segundo plano no bloqueante cuando `isOnline && !modoCampo`).
   - Lo consume `Sales.tsx` (validación en 0 ms + sugerencias de chapetas activas mientras escribe) y `Purchase.tsx` (validación instantánea de duplicados en `existingTags` y cálculo de `lastTags` sin descargar toda la tabla de cero si ya está en caché).
3. **`src/components/trade/TradeStickyBar.tsx` + `TradeStickyBar.css` (Nuevo)**
   - Barra de resumen y acción fija en la parte inferior en móvil (`bottom: calc(var(--bottom-nav-height, 68px) + env(safe-area-inset-bottom, 0px))`) y barra de resumen fija al pie de la tabla en desktop.
   - Muestra: `N animales`, `Total kg`, `Promedio kg` (y `% merma` si hay peso de compra, o `Valor $` si es Carnicero) + botón primario de Confirmar (`min-height: 48px`).

### Archivos a Modificar

1. **`src/pages/Purchase.tsx`**
   - **Cabecera colapsable en móvil:** En `< 768px`, agrupar Fecha, Proveedor, Propietario general, Potrerada, Observaciones y Peso de Compra en una tarjeta colapsable. Al seleccionar `Proveedor` (único obligatorio), muestra un chip resumen (`Hoy · Proveedor X · Propietario Y · [Editar]`) y libera la pantalla para capturar animales.
   - **Captura Rápida de Corral (1-a-1) + Compatibilidad Masiva:**
     - Agregar barra de entrada rápida fija: `Chapeta` (con sugerencia de última chapeta del dueño + botón opcional `+1` para chapetas consecutivas) → `Peso (kg)` (`inputMode="decimal"`, `enterKeyHint="done"`) → botón **Agregar** (`min-height: 48px`).
     - Al pulsar `Enter` en Chapeta, valida al vuelo contra `existingTags` y pasa el foco a Peso; al pulsar `Enter` en Peso (o tocar Agregar), inserta el animal al inicio de la lista de capturados, limpia los inputs y devuelve el foco a Chapeta.
     - Mantener selector opcional de *"Generar N filas"* dentro de un sub-panel/botón secundario para PC o carga desde planilla de papel.
   - **Desbloquear cabecera:** Quitar `disabled={animales.length > 0}` de proveedor, fecha, potrerada, observaciones y peso compra.
   - **Ocultar Propietario por fila cuando hay Propietario General:** Si `selectedPropietario` está definido, mostrar solo un badge compacto con el dueño en cada tarjeta móvil (con opción de cambiarlo solo al expandir/editar la fila), ahorrando 1 selector por animal.
   - **Renombrar "Compra Rápida":** Cambiar etiqueta a **"Calculadora Merma"** (`Calculator` icon) para eliminar la ambigüedad operativa con el registro real de compra.
   - **Creación rápida de Proveedor / Propietario inline:** Si el usuario está online y falta un proveedor, permitir "+ Nuevo" sin salir de `/compra` (modal ligero de 1 campo usando `promptInput` de `UiFeedbackContext` que ya existe en `Sidebar.tsx:95`).
   - **Integrar `useTradeDraft` y `TradeStickyBar`.**

2. **`src/pages/Sales.tsx`**
   - **Validación instantánea offline/online vía `useActiveHerdDictionary`:**
     - Eliminar el `setLoading(true)` bloqueante en `validarAnimal`.
     - Buscar primero en RAM (`Map` de `animalesCache`), con fallback a Dexie y solo consultar Supabase si hay señal y no apareció en caché.
     - Agregar `<datalist>` o lista desplegable táctil filtrada (top 5 coincidencias con chapeta + propietario + último peso) al escribir la chapeta en móvil, evitando errores de dedo.
     - Manejar `onKeyDown` con `Enter` en el input de Chapeta para validar y mover foco a `Peso Salida`.
   - **Captura Rápida de Corral (1-a-1):**
     - Mismo patrón que Compras: cabecera colapsable (`Comprador` + `Fecha` + `Observaciones` si es Carnicero), barra de captura rápida (`Chapeta` → muestra preview en 1 línea: *Último peso · Lote · Marca* → `Peso Salida` → `[Precio $ si Carnicero]` → **Agregar a Venta**).
     - Mantener opción de generar N filas en desktop o si el usuario prefiere lista previa.
   - **Desbloquear cabecera:** Permitir cambiar `Comprador`, `Fecha` u `Observaciones` sin perder la lista ya capturada (recalculando `advertencia_fecha` y campos Carnicero dinámicamente).
   - **Optimización de guardado:** Usar RPC `registrar_venta_lote` cuando `isOnline && !modoCampo` (y mantener fallback compatible si está offline/sin RPC).
   - **Integrar `useTradeDraft` y `TradeStickyBar`.**

3. **`src/pages/TradeOperations.css`**
   - **Quick Wins Móvil (`<= 768px`):**
     - Compactar `.trade-header` en móvil: título + pill de conexión en la misma fila; botones secundarios compactos con `min-height: 44px` y sin ocupar toda la pantalla superior.
     - Agregar padding inferior adicional cuando haya `TradeStickyBar` activo (`padding-bottom: calc(var(--bottom-nav-height, 68px) + 84px + env(safe-area-inset-bottom, 0px))`).
     - Transformar `dialog.trade-dialog` en móvil en **bottom-sheet** (`margin: auto auto 0 auto; width: 100%; max-width: 100%; border-radius: 18px 18px 0 0; padding-bottom: env(safe-area-inset-bottom, 0px);`) para que los botones de confirmar/cancelar queden exactamente en la zona del pulgar.
     - Reemplazar colores hardcodeados en `Purchase.tsx:757-758` (`#f59e0b`, `#111812`) por variables semánticas CSS (`var(--secondary-soft-bg)`, `var(--secondary)`).
   - **Estilos del modo captura rápida 1-a-1:** Clases `.trade-quick-capture`, `.trade-captured-list`, `.trade-captured-card`, `.trade-header-summary-chip`.

4. **`src/pages/HistoryPages.css` & `src/components/PurchaseReport.tsx`**
   - **Quick Win Táctil:** Elevar `.history-action-btn` en `@media (max-width: 768px)` de `min-height: 36px` a `min-height: 44px` (48px recomendado en botones principales) y `.history-modal-icon-btn` a `44px x 44px`.
   - **Quick Win Reporte Móvil (`PurchaseReport.tsx:87-92`):** En `@media screen and (max-width: 640px)`, cambiar `.summary-grid` de `repeat(5, 1fr)` a `repeat(2, minmax(0, 1fr))` para evitar desbordamiento horizontal al previsualizar el reporte en el celular.

5. **`src/components/BottomNav.tsx` / `src/components/Sidebar.tsx` (Opcional evaluable)**
   - Mantener los 5 ítems principales en `BottomNav.tsx` (`Inicio | Pesar | Rotar | Mapa | Más`) para no saturar la barra inferior, pero en `Sidebar.tsx` asegurar que **"Registrar Compra"** y **"Registrar Venta"** tengan alta visibilidad al abrir "Más" (ya están en `TRABAJO DE CAMPO` abierto por defecto `useState(true)` en `Sidebar.tsx:42`) y añadir un acceso directo opcional desde el Dashboard / tarjeta rápida de campo si el usuario lo desea.

---

## 4. Impacto en Base de Datos / Supabase

### Recomendación Principal (Opcional pero de Alto Impacto en Latencia)
Crear una función RPC transaccional en Supabase para **Ventas por lote** (`registrar_venta_lote`):
- **Por qué:** Hoy `Sales.tsx:369-400` ejecuta `1 INSERT` (`registros_pesaje`) + `N UPDATE` secuenciales (`animales`). Si el corral tiene conectividad intermitente y se venden 40 animales, 41 peticiones HTTP secuenciales pueden tardar 10–25 segundos o fallar a mitad dejando unos animales con pesaje de salida y otros sin marcar como `vendido`.
- **Qué hace la RPC (`SECURITY INVOKER` respetando RLS existente):**
  - Recibe `p_finca_id`, `p_fecha_venta`, `p_comprador`, `p_observaciones`, `p_es_emergencia`, y `p_items jsonb` (`[{ id_animal, peso_salida, etapa, precio_venta }]`).
  - Valida en una sola transacción que los animales pertenezcan a `p_finca_id` y estén `activo`.
  - Inserta todos los `registros_pesaje` en bloque y actualiza todos los `animales` en bloque (`estado = 'vendido'`, `id_potrero_actual = null`, etc.).
  - **Resultado:** Pasa de `1 + N` round-trips HTTP a **1 solo round-trip atómico**.
- **Compatibilidad Offline:** Cuando `!isOnline || modoCampo`, se mantiene la escritura interceptada por `httpOffline.ts` o una cola local dedicada en `localDB` (similar a `comprasOfflineQueue`), que incluso puede encolar el lote completo de venta en 1 sola operación.

---

## 5. Auditoría de Diseño Multidispositivo (Matriz & Especificación)

### Matriz Multidispositivo

| Pantalla | Comportamiento en Compras y Ventas |
|---|---|
| **Mobile (`<= 640px` / `< 768px`)** | Cabecera colapsable tras elegir Proveedor/Comprador; captura rápida **1-a-1** en columna única con `font-size >= 16px`, `min-height: 48px`, `inputMode="decimal"` para pesos/precios y `enterKeyHint="next"`/`"done"`; lista de capturados compacta debajo; barra sticky inferior sobre `BottomNav` con totales en vivo + botón Confirmar; diálogos de confirmación en formato **bottom-sheet** con `env(safe-area-inset-bottom)`. |
| **Tablet (`769px – 1024px`)** | Cabecera en grid de 2 columnas sin colapsar forzosamente; barra de captura rápida 1-a-1 disponible junto a opción "Generar N filas"; tabla responsiva cómoda; diálogo centrado con botones de `48px`. |
| **Desktop (`> 1024px`)** | Layout amplio (`max-width: 1200px`), formulario de cabecera visible completo en fila multi-columna, tabla editable directa para digitación rápida con `Tab`/`Enter` desde planilla de papel, barra de resumen al pie de la tabla sin tapar contenido. |

### Quick Wins vs. Mejoras Estructurales

**Quick Wins (Bajo esfuerzo / Alto impacto inmediato):**
1. Renombrar **"Compra Rápida"** → **"Calculadora Merma"** (`Purchase.tsx:526, 590`) para evitar pérdida de datos por confusión.
2. Agregar `onKeyDown` con `Enter` en chapetas de `Sales.tsx` y `Purchase.tsx` para validar/saltar el foco al campo de peso sin soltar el teclado.
3. Elevar botones `.history-action-btn` a `min-height: 44px` en móvil (`HistoryPages.css`) y hacer responsive `.summary-grid` en `PurchaseReport.tsx` (`repeat(2, 1fr)` en móvil).
4. Convertir `.trade-dialog` en bottom-sheet en `<= 768px` con `padding-bottom: env(safe-area-inset-bottom)` (`TradeOperations.css`).
5. Eliminar colores inline hardcodeados (`#f59e0b`, `#111812`) en `Purchase.tsx:757-758`.

**Mejoras Estructurales (Impacto profundo en flujo de corral):**
1. Modo de captura continua **1-a-1 ("Modo Manga/Corral")** en `Purchase.tsx` y `Sales.tsx` con foco automático cíclico (`Chapeta → Peso → Agregar → Chapeta`).
2. Cabecera colapsable en móvil y desbloqueo de edición sin perder animales ya agregados.
3. Validación de chapetas en RAM (`useActiveHerdDictionary` desde Dexie) sin llamadas bloqueantes a Supabase en `Sales.tsx` y sin re-descargar toda la tabla en `Purchase.tsx`.
4. Persistencia automática de borrador (`useTradeDraft`) para sobrevivir cierres/cambios de app en el corral.
5. Barra sticky inferior (`TradeStickyBar`) con contador de cabezas, kilos totales, promedio y botón Confirmar siempre al alcance del pulgar.
6. RPC transaccional `registrar_venta_lote` para eliminar los N `PATCH` secuenciales.

### Especificación CSS de Referencia (Estándar del proyecto, variables CSS)

```css
/* Barra de captura rápida 1-a-1 en corral (<= 768px) */
@media (max-width: 768px) {
  .trade-page--with-sticky {
    padding-bottom: calc(var(--bottom-nav-height, 68px) + 92px + env(safe-area-inset-bottom, 0px));
  }

  .trade-quick-capture {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
    gap: 10px;
    padding: 14px;
    background: var(--bg-dark-paper);
    border: 1px solid var(--primary-soft-border);
    border-radius: 14px;
    margin-bottom: 16px;
  }

  .trade-quick-capture__submit {
    grid-column: 1 / -1;
    min-height: 48px;
  }

  .trade-sticky-bar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: calc(var(--bottom-nav-height, 68px) + env(safe-area-inset-bottom, 0px));
    z-index: 205;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px max(12px, env(safe-area-inset-right, 0px)) 10px max(12px, env(safe-area-inset-left, 0px));
    background: var(--bg-bottom-nav);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-top: 1px solid var(--border-strong);
    box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.22);
  }

  .trade-dialog {
    margin: auto auto 0 auto;
    width: 100%;
    max-width: 100%;
    max-height: 88dvh;
    border-radius: 18px 18px 0 0;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
}
```

---

## 6. Checklist de Validación UX (Criterios de Aceptación)

- [ ] **Prueba con una sola mano (360px – 390px):** El usuario puede abrir Compra o Venta, elegir Proveedor/Comprador, capturar 10 animales seguidos usando solo la zona inferior/media y confirmar sin hacer scroll hasta el final de la página.
- [ ] **Teclado y foco automático:** En móvil, el campo Peso abre teclado numérico/decimal (`inputMode="decimal"`), ningún input dispara zoom accidental (`font-size >= 16px`), y `Enter` en Chapeta valida/salta a Peso.
- [ ] **Cero bloqueos por red:** En Venta, validar una chapeta existente en la finca responde en `< 50 ms` desde caché local aunque no haya señal o esté en Modo Campo.
- [ ] **Tolerancia a errores y cambios:** Se puede cambiar Proveedor, Comprador o Fecha después de haber agregado animales sin perder la lista ni reiniciar; y se puede agregar o quitar animales libremente sin límite preestablecido.
- [ ] **Resistencia a interrupciones:** Al minimizar/recargar la PWA con 8 animales capturados sin confirmar, el borrador se restaura automáticamente al volver a la pantalla.
- [ ] **Modo Sol y PWA instalada:** Contraste legible bajo luz solar (`data-theme="light"`), sin superposición con `BottomNav` ni con la barra gestual de iOS/Android (`safe-area-inset-bottom`).
- [ ] **Escritorio intacto:** En viewport `> 1024px`, la digitación masiva tipo tabla sigue fluida con `Tab`/`Enter` y el reporte PDF carta imprime sin alteraciones.
