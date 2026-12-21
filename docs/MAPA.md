# Mapa del código de layercents

Para orientarse antes de leer un archivo: qué hace cada pieza, cómo viajan los datos, qué se guarda y dónde tocar para cada cambio. Se actualiza en cada PR que añada archivos, claves de localStorage o cambie el flujo de datos.

## La arquitectura en un párrafo

Es una SPA (single-page application) de React 19 compilada con Vite 8, sin backend (cuentas y nube están en camino, ver `docs/NUBE.md`; `supabase/` ya tiene el esquema pero la web aún no lo usa): todo se ejecuta en el navegador y los datos persisten en `localStorage`. Un único componente raíz, `App`, tiene el estado y decide qué pantalla se ve. El resto de componentes son casi todos presentacionales: reciben datos por props y avisan hacia arriba con callbacks (`onLoad`, `onDelete`…). Es flujo de datos unidireccional: los datos bajan, los eventos suben. La única excepción son los datos del negocio y el contador de presupuestos, que `CustomerQuote` lee y escribe directamente en `localStorage`.

## Orden recomendado de lectura

1. `src/main.jsx` (10 líneas): cómo arranca React.
2. `src/App.jsx`, sección 1 (la definición de los campos, `SECTIONS`) y `src/calculate.js` (`calculate()`). Es el corazón del producto y `calculate.js` no tiene nada de React.
3. `src/App.jsx`, sección 4: el estado y cómo se elige la pantalla.
4. `src/History.jsx`: el componente más típico (props entrantes, callbacks salientes, estado local solo para la UI).
5. `src/slicerFile.js`: parsing con expresiones regulares; independiente de React.
6. El resto según lo que vayas a tocar.

## Archivos

| Archivo | Qué hace |
|---|---|
| `index.html` | El shell: metadatos para buscadores y para compartir (título, descripción, `canonical`, Open Graph, datos estructurados JSON-LD), fuentes de Google, Cloudflare Web Analytics y el `<div id="root">` donde React pinta todo. Dentro de `#root` hay un `<h1>` y un párrafo de respaldo para quien lea el HTML sin ejecutar JavaScript; React lo reemplaza al arrancar. |
| `src/main.jsx` | Punto de entrada. Importa `index.css`, lee y quita el `?agent` de la dirección (una vez por carga) y monta `<App>` dentro de `<StrictMode>`. En desarrollo, StrictMode ejecuta dos veces renders y efectos para destapar efectos secundarios mal hechos; en producción no hace nada. |
| `src/money.js` | Conversión de los campos de dinero: `toDisplay`, `fromDisplay` (redondea a 4 decimales) y `currencySymbol`. Puro, con tests en `money.test.js`. |
| `src/App.jsx` | Estado global, cálculo y navegación. Tres secciones: 1) campos (`SECTIONS`, `INITIAL`) y colores del gráfico (`LAYERS`, en el orden en que se imprime: de abajo arriba); 3) componentes pequeños (`Field`, `ExtraFilaments`, `SiteFooter`); 4) `App`. El cálculo vive en `calculate.js`. |
| `src/History.jsx` | Lista de presupuestos: tarjetas resumen, buscador, tabla agrupada por mes, marcar piezas para el presupuesto de cliente, Load y borrar. No es dueño de ningún dato. |
| `src/Report.jsx` | Informe imprimible (KPIs y 3 gráficas hechas con `div` y porcentajes, sin librería de gráficas). El PDF sale de `window.print()`. Su hoja tiene idioma propio (`DocLangSelect`), por defecto el de la interfaz. |
| `src/CustomerQuote.jsx` | Presupuesto para el cliente: formulario arriba, hoja abajo. Lee y escribe `business` y `quoteCounter`. Calcula en céntimos enteros. La hoja que lee el cliente tiene idioma propio (`DocLangSelect`); el formulario sigue el de la interfaz. |
| `src/ImportFile.jsx` | Panel "Import from your slicer": arrastrar y soltar en toda la página, elegir bandeja y número de piezas, Undo. |
| `src/slicerFile.js` | Parser de `.gcode`, `.bgcode` y `.gcode.3mf`. Funciones puras (`parseSlicerText`, `parseSliceInfo`, `formValuesFromPlates`) más la lectura del `File` (`readSlicedFile`). |
| `src/exportExcel.js` | Export `.xlsx` con formato y fórmulas `SUM`. Se carga solo al pulsar el botón. Las columnas salen en el idioma de la interfaz. |
| `src/backup.js` | Copia de seguridad: funciones puras (construir, validar, fusionar, planificar, recordatorio) y capa de almacenamiento (`writeAtomically`, `applyRestore`, `downloadBackup`). |
| `src/BackupPanel.jsx` | Panel "Backup" al final de History y aviso `BackupReminder` encima. |
| `src/agent.js` | Cliente del agente local: `checkAgent()` (¿está corriendo y habla nuestro protocolo?), `fetchPrinters()` (estado de las impresoras) y la activación por enlace (`?agent`). Sin React. |
| `src/agent.test.js` | Tests de contrato entre la web y el agente: `checkAgent` contra el código real de `agent/handler.js`. |
| `src/Printers.jsx` | Pestaña Printers (beta): estado del agente y, si está conectado, cada impresora en vivo (pide `/printers` cada 3 s solo mientras la pestaña está abierta y visible). Solo existe si la persona la activó. |
| `src/jobStats.js` | Funciones puras que resumen el registro de trabajos: tasa de fallos, tiempo medio, horas, piezas por semana y cuánto se desvía el tiempo real del que dijo el laminador (mediana, para que un trabajo atascado no mande). Tres reglas: los cancelados y desconocidos no cuentan como fallo ni como éxito, solo cuentan tiempos medidos, y con menos de 5 impresiones no se enseñan porcentajes. Tests en `jobStats.test.js`. |
| `src/RealData.jsx` | Panel «Real data from your printers» de la calculadora: lee `GET /jobs` una vez (solo si el agente está activado) y ofrece la tasa de fallos real y la corrección del tiempo de impresión. Nada se aplica solo. Usa `summarize` y `realDataSuggestions` de `jobStats.js`. |
| `src/toolpath.js` | Funciones puras para la vista 3D: `parseToolpath` lee el G-code y devuelve los tramos impresos (G0/G1, arcos G2/G3 partidos en trozos, E relativa o absoluta) agrupados por capa; `parseStl` lee un STL binario o de texto. Tests en `toolpath.test.js`. |
| `src/preview.worker.js` | Web Worker que lee el archivo (G-code, `.gcode.3mf` con fflate, STL) para la vista 3D sin congelar la página. Devuelve arrays tipados como *transferables*. |
| `src/PrintPreview.jsx` | La vista 3D con three.js (cargada con `React.lazy` solo al pulsar «Ver en 3D» en ImportFile): recorrido por capas con un deslizador y la capa de arriba en oro, o el STL como sólido. Dibuja solo cuando algo cambia. |
| `src/printerView.js` | Funciones puras para poner en palabras el estado de una impresora: claves de texto de cada estado, "1 h 15 min", porcentaje, color de la insignia y la línea de capa y temperaturas. Reciben el traductor `t` como parámetro. Tests en `printerView.test.js`. |
| `src/backup.test.js` | Tests de la parte "Your setup" de `backup.js`: ida y vuelta, copias antiguas sin `setup`, Merge/Replace, almacenamiento bloqueado. |
| `src/Logo.jsx` | El logo en SVG; los colores salen del CSS. |
| `src/NavIcons.jsx` | Iconos de línea (calculadora, historial, impresora, sol y luna) de la navegación. SVG en línea con `currentColor`; sin librería de iconos. |
| `src/CostPrint.jsx` | El coste como objeto impreso en 3D, encima de la barra de costes: jarrón de 56 capas (`InstancedMesh` de three.js, cargado con `lazy()`), coloreado por parte del coste; si hay un archivo en Import (G-code, 3MF o STL) dibuja ESA pieza, analizada por `preview.worker.js` y pintada por altura en el shader (`paintByHeight`); se recolorea en vivo y resalta la parte de la fila señalada (`activeLayer` en App). Decorativo: `aria-hidden`, la barra y la lista siguen siendo la fuente. |
| `src/costPrint.js` | Reparto de las capas del objeto 3D entre las partes del coste (`layerBands`, restos mayores) y dónde acaba cada franja en la pieza soltada (`bandStops`). Tests en `costPrint.test.js`. |
| `src/printerPresets.js` | Consumo medio publicado de impresoras conocidas (`PRINTER_PRESETS`, `presetById`, `SOURCE`); el desplegable «Modelo» de «Your setup» rellena con él el campo `watts`. Solo Bambu Lab, con fuente oficial. Tests en `printerPresets.test.js`. |
| `src/calculate.js` | `calculate(d)`, `capacity(d)`, `worthIt` (veredicto del precio por hora de impresora) y sus ayudas (`materialCost`, `pricePerGram`, `totalGrams`, `normalizeExtras`, `MAX_EXTRA_FILAMENTS`). Puro, sin React, para que `node --test` lo importe. Tests en `calculate.test.js`. |
| `src/advice.js` | `adviceFor(d)`: consejos con cifras a partir del formulario (precio por debajo del recomendado y margen real, 0 % de fallos, tiempo gratis, margen fino, comisión alta y precio en venta directa, mano de obra pesada). Reglas puras, máximo 3, sin IA. Tests en `advice.test.js`. Se pintan en el panel «Conviene saber» de App.jsx. |
| `src/quoteStyle.js` | Aspecto del presupuesto para el cliente: color de acento (`ACCENTS` o cualquier `#RRGGBB`), diseño (`line`, `band`, `minimal`) y letra (`sans`, `serif`), guardados en `business` como `accent`, `docStyle` y `docFont`. `textOn` e `inkOf` calculan colores legibles (WCAG). Tests en `quoteStyle.test.js`. |
| `src/sales.js` | **Antiguo** (sustituido por orders.js el 2026-11-04). Se queda porque los presupuestos guardados antes y las copias ya descargadas llevan `status` y `sale`: backup.js los valida con él y `migrateQuoteOrders` los convierte en pedidos. Nada en pantalla los edita ya. |
| `src/schedule.js` | Cola de impresión y calendario sobre los **pedidos** (orders.js), puro: `linesHours`, `planOrders` (pendientes e imprimiendo, EDF por entrega, día estimado de «listo» según `printHoursPerWeek` y `late`), `suggestDue` (fecha para un pedido nuevo, al final de la cola), `eventsByDay` (entregas, impresos estimados y cobros por día). Tests en `schedule.test.js`. |
| `src/Calendar.jsx` | Pestaña Calendario: mes que empieza en lunes con puntos (entrega, impreso estimado, venta), lista del día elegido y la cola de impresión con «Va tarde» / «A tiempo». También los apuntes a mano (clave `calendarEvents`), que guarda en su propio estado.
| `src/calendarEvents.js` | Apuntes a mano del calendario: `sanitizeEvent(s)` (validación, también para la copia), `upsertEvent`, `removeEvent`, `mergeEvents` (gana la versión de este navegador), `readEvents` / `writeEvents` (localStorage). Tests en `calendarEvents.test.js`. |
| `src/orders.js` | Pedidos (modelo en docs/PEDIDOS.md): estados, líneas copiadas de presupuestos o libres, pagos, historial de eventos. `createOrder`, `setStatus`, `addPayment`, `removePayment`, `editOrder`, `orderTotals` (total, coste, pagado, pendiente, estado del pago derivado, beneficio), `ordersSummary`, `matchesOrder`, `sanitizeOrder(s)`, `mergeOrders`, `migrateQuoteOrders` (de los presupuestos con estado `order`/`sold`). Puro. |
| `src/customers.js` | Clientes: `createCustomer`, `editCustomer`, `sanitizeCustomer(s)`, `findByName` (sin mayúsculas ni tildes), `customerStats` (calculado desde los pedidos), `linkCustomers`, `mergeCustomers`. Puro. |
| `src/ordersStore.js` | El adaptador: `createLocalStore()` con `load`, `nextOrderNumber`, `saveOrder`, `deleteOrder`, `saveCustomer`, `deleteCustomer`, todos asíncronos. El de Supabase tendrá los mismos métodos. Errores como `StoreError`. Tests de los tres en `orders.test.js`. |
| `supabase/tests/orders.test.sql` | Tests pgTAP de los pedidos en modo taller (89): RLS en las 8 tablas, contador por taller, `save_order(taller, json)` (producción y finanzas, todo o nada, historial que solo crece), qué ve cada rol (el operario, nada de dinero), `set_order_status`, aislamiento entre talleres y `anon`, set null y cascade. `npm run test:db`. |
| `scripts/db/order-numbers-race.sh` | Concurrencia de `next_order_number(taller)`: 40 conexiones de dos personas del mismo taller tienen que sacar 1..40 sin repetir. Crea y borra su taller de prueba. |
| `src/useOrders.js` | Hook que une la pantalla con el store: carga, escrituras optimistas (la pantalla cambia ya; si el store falla, avisa y vuelve a leer), `addOrder` (reutiliza o crea la ficha del cliente y pide el número al store), `reload` (tras restaurar una copia). Vive en `App`. |
| `src/route.js` | La pantalla abierta en la URL: `parseRoute` (lee `?view=…&order=…`, ignorando lo que no reconoce) y `buildSearch` (escribe la URL conservando otros parámetros). App lo sincroniza con `pushState` y `popstate`. Tests en `route.test.js`. |
| `scripts/shots.mjs` | `npm run shots`: captura 14 vistas (pestañas, primera pantalla sin scroll, detalle de pedido, presupuesto, informe, Impresoras con el agente demo y estados vacíos) a 1440, 1024, 768 y 390 px en claro y oscuro, en `shots/` (ignorada por git). Usa `playwright-core` con tu Chrome. |
| `DESIGN.md` (raíz) | El sistema de diseño: tokens (colores, letra, radios, espacios) y reglas de qué sí y qué no. Lo lee cualquier persona o IA antes de tocar la interfaz. |
| `src/Orders.jsx` | Pestaña Pedidos: control segmentado Pedidos / Clientes, cifras (abiertos, por cobrar, cobrado, beneficio), buscador, filtros, lista de pedidos y de clientes, ficha del cliente (`CustomerDetail`) y hoja «Nuevo cliente». Qué página se ve lo guarda `App` (`ordersOpen`), para que otras pestañas puedan abrir un pedido. |
| `src/OrderDetail.jsx` | Página de un pedido: estado, cliente y entrega, piezas editables, importes, pagos (hoja `PaymentDialog`), notas, historial y borrar. Todo cambio pasa por las funciones de orders.js. |
| `src/NewOrderDialog.jsx` | Hoja «Nuevo pedido»: cliente con sugerencias (`<datalist>`), fecha de entrega y piezas del Historial con cantidad. |
| `src/OrderParts.jsx` | Piezas comunes: `StatusPill`, `PaymentPill` y campos que guardan al salir (`CommitText`, `MoneyInput`, `QtyInput`). |
| `src/EventDialog.jsx` | Hoja «Nuevo apunte» / «Editar apunte»: qué, día, hora opcional y nota; Borrar al editar. |
| `src/Plans.jsx` | Pestaña «Planes»: Gratis y Taller (8 €/mes o 79 €/año, «Próximamente»). «Me interesa» es un enlace normal a `/taller/`. |
| `public/taller/index.html` | Página estática de «Gracias, apuntado». Su número de visitas en Cloudflare Web Analytics es cuánta gente quiere el plan Taller. `noindex` y fuera de `robots.txt`. No guarda nada. |
| `src/cloud/session.js` | La puerta entre las pantallas y el backend de cuentas: `cloudMode()` (`off`, `mock`, `live`), `adapter()`, `registerCloudAdapter()` y un adaptador simulado (`?cloud=mock`, solo esa pestaña). El adaptador real con Supabase lo escribe Julen y cumple el contrato documentado arriba del archivo. Tests en `session.test.js`. |
| `src/Account.jsx` | Pantalla «Cuenta»: entrar con enlace por correo, ver quién eres, salir y borrar la cuenta. Solo existe si `cloudMode()` no es `off`. |
| `src/SubNav.jsx` | El segundo nivel de la barra lateral: lista «On this page» bajo la pestaña Calculator, con salto a cada bloque del formulario y marca del bloque visible (scrollspy con `IntersectionObserver`). Solo en escritorio ancho. La lista `CALC_NAV` y los `id="sec-…"` están en `App.jsx`. |
| `src/i18n/index.js` | Núcleo de la traducción, sin React: idiomas (`en`, `es`, `fr`), detección (ruta `/es/`, `?lang=`, elección guardada, navegador), `pathForLang`/`langFromPath`, `translate`/`fill`/`splitSlots` y el separador decimal. `READY` (ya en `true`) decide si el selector es visible y si manda el idioma del navegador. |
| `src/i18n/en.js`, `es.js`, `fr.js` | Los textos de la interfaz, `clave -> texto` con `{huecos}`. El inglés es la referencia; los tres deben tener las mismas claves (lo comprueba `i18n.test.js`). |
| `src/i18n/context.js`, `Provider.jsx` | `useI18n()` da `t`, `tr` (con elementos dentro), `tp` (plurales), `lang`, `setLang`, `locale` y `decimal`. El Provider envuelve `<App />` en `main.jsx` y pone `<html lang>`. |
| `src/i18n/dicts.js` | `DICTS` y `translatorFor(lang)`: un traductor de idioma fijo, sin React, para los documentos (que pueden ir en otro idioma que la pantalla) y para `exportExcel.js`. |
| `src/DocLangSelect.jsx` | El selector «Idioma del documento» del presupuesto y del informe. Oculto mientras el selector general lo esté. |
| `src/i18n/format.js` | Fechas y números según el idioma (`fmtDay`, `fmtDateTime`, `fmtMonthYear`, `fmtNumber`, `fmtGrams`, `fmtLongDay`, `fmtMonthShort`), dinero (`fmtMoney`, «7,94 €» / «€7.94», y `moneyParts` para el precio grande) y los campos numéricos (`numberToText`, `parseNumber`). Reciben el `locale` como parámetro. |
| `src/theme.js` | Tema claro u oscuro: lee la elección guardada o la del sistema, la pone en `<html data-theme>` y en el color de la barra del navegador. |
| `src/logoGeometry.js` | Las coordenadas de las capas del logo, como datos. Las leen el logo y la gráfica de costes, para que no se descuadren. |
| `src/index.css` | Todos los estilos. Arriba los tokens (`--fondo`, `--oro`…) en `:root`; luego una sección por pantalla, con comentarios en español. `@media print` decide qué sale en los PDF. |
| `src/glass.css` | El material de la interfaz: cristal, cantos, cápsulas y luz de fondo. Va después de `index.css` y solo cambia materia, no estructura. |
| `public/` | Se copia tal cual a la web: `CNAME` (el dominio para GitHub Pages: no se borra), iconos e imagen para compartir, y para los buscadores `robots.txt`. El `sitemap.xml` ya no está aquí: lo genera `scripts/prerender.js` en cada build. |
| `scripts/prerender.js` | Tras `vite build`, escribe una página HTML por idioma (`dist/es/`, `dist/fr/`) con `hreflang` y el sitemap. Sin dependencias; falla si un patrón de `index.html` deja de coincidir. Tests en `scripts/prerender.test.js`. |
| `screenshots/` | Capturas del README. |
| `src/spools.js` | Inventario de filamento: validación, lo que queda (`remaining`), lo comprometido, `runsOutBefore`, `reconcile` (movimientos que faltan para cuadrar con los pedidos) y pesar. Funciones puras; tests en `spools.test.js`. |
| `src/spoolsStore.js` | Adaptador local de las bobinas. Claves `spools`, `spoolMovements` y `spoolCounter`, todas en la copia de seguridad. |
| `src/useSpools.js` | El inventario en pantalla; cuando cambian los pedidos, llama a `reconcile`. |
| `src/Inventory.jsx` | La pestaña Inventario (`?view=inventory&spool=<id>`): lista por material, ficha con «Pesar» y formulario. |
| `agent/server.js` | Arranque del agente local. `npm run agent`: lee las impresoras, se conecta a ellas y abre el puerto 31415 solo en `127.0.0.1`. `npm run agent -- add / list / remove / link / unlink / probe-ftps`: pasa a `setup.js`. |
| `agent/setup.js` | Comandos de terminal para añadir, listar y quitar impresoras. `add` pide IP, número de serie y código de acceso, los prueba (`probeBambu`) y los guarda. |
| `agent/config.js` | Lee y guarda la lista de impresoras en `~/.layercents/printers.json` (fuera del proyecto, permisos 600) y valida cada campo al cargarla. |
| `agent/printers.js` | Un driver por impresora según su marca; `list()` devuelve el estado común de todas y cada cambio de estado se pasa al registro de trabajos. |
| `agent/drivers/moonraker.js` | Driver de Klipper/Moonraker: pregunta por HTTP cada 2 s (`getJson`, sin seguir redirecciones y con tope de tamaño), `printerStatus` (a estado común) e `historyToJobs` (el historial propio de Moonraker a trabajos). Solo lectura. |
| `agent/demo.js` | `npm run agent -- demo`: el agente real con dos impresoras simuladas (una Bambu, una Klipper), una carpeta temporal que se borra al salir, tres semanas de trabajos de ejemplo y un reloj acelerado para el registro. Para ver Impresoras, el historial y «Usar datos reales» sin tener impresora. Tests en `demo.test.js`. |
| `agent/fakeMoonraker.js` | Una impresora Klipper de mentira para los tests: un servidor HTTP de verdad con los datos que fija cada test. |
| `agent/jobs.js` | Registro de trabajos: una máquina de estados por impresora (empieza al imprimir, acaba en `finished`, `failed` o `unknown`) que se guarda en `~/.layercents/jobs.json`. Un tiempo calculado nunca se presenta como medido (`startedApprox`). Para Bambu el registro se construye mirando cambios de estado (`observe`); para Moonraker se copia su historial (`importHistory`). |
| `agent/drivers/common.js` | Lo que comparten los drivers nuevos: el bucle que pregunta (`createPollingDriver`), el que escucha un WebSocket (`createSocketDriver`), las esperas crecientes, el estado común (`commonStatus`) y la prueba al añadir (`probeDriver`). |
| `agent/drivers/prusalink.js`, `octoprint.js`, `creality.js`, `elegoo.js`, `flashforge.js` | Un archivo por marca con solo lo suyo: cómo se pregunta y cómo se traduce la respuesta. Solo lectura. Tests en `agent/brands.test.js`. |
| `agent/cloud.js` | La nube, solo si se vincula: `link` (código como el de una tele), `unlink`, y `createUploader`, que sube los cambios (máximo uno cada 5 s, latido cada minuto) y reenvía los trabajos que no llegaron. El token vive en `~/.layercents/cloud.json` (600). Tests en `cloud.test.js`, incluido que no sale ninguna IP, serie ni clave. |
| `scripts/build-agent.js` | Junta el agente en `dist/layercents-agent.mjs`, un solo archivo para descargar. `vite.config.js` escribe además `/cloud.json` (URL y anon key, públicas) si la nube está encendida: de ahí las lee `link`. |
| `agent/drivers/bambu.js` | Driver de Bambu Lab: TLS con la huella del certificado fijada, MQTT, `pushall`, fusión de las actualizaciones parciales, reconexión con esperas crecientes, y `printerStatus` (de mensaje de Bambu a estado común). |
| `agent/mqtt.js` | Cliente MQTT 3.1.1 mínimo y sin dependencias: codificar y leer paquetes (`PacketReader`) y una sesión (`MqttSession`) con login, suscripción, publicación y keepalive. |
| `agent/ftps.js` | Sonda de FTPS (`npm run agent -- probe-ftps <id>`): conecta al puerto 990 de una Bambu, comprueba la huella del certificado ANTES de enviar el código, inicia sesión y sale. Responde a una sola pregunta: ¿se pueden bajar los 3MF en modo normal? No lee ni escribe nada en la impresora. |
| `agent/fakeBroker.js` | Una impresora de mentira para los tests: habla MQTT, graba lo que le mandan y contesta como una Bambu. |
| `agent/handler.js` | Qué responde el agente a cada petición: seguridad (Host, Origin, CORS, preflight) y rutas: `/health` y `/printers` (solo lectura). `PROTOCOL` es la versión del contrato con la web. |
| `supabase/migrations/20261105…_workspaces.sql` | El taller: `workspaces`, `memberships`, `invitations`, `is_member`, `has_role` y sus permisos y políticas. Cada línea comentada. |
| `supabase/migrations/20261106…_quotes_business.sql` | `quotes`, `business`, los triggers `set_updated_at` y `set_created_by`, y `create_workspace`. |
| `supabase/migrations/20261221000000_billing.sql` | El plan: `subscriptions` (la escribe el webhook de Polar), `trials` (14 días por persona), `has_plan`, y las políticas restrictivas que dejan el taller en solo lectura sin plan. |
| `supabase/migrations/20261221010000_orders.sql` | Pedidos y clientes en 8 tablas (producción y finanzas), `next_order_number`, `save_order`, `set_order_status`. |
| `supabase/migrations/20261221020000_members.sql` | Invitar, aceptar, quitar, cambiar rol, listar miembros, `delete_my_workspaces` y `seat_limit`. |
| `supabase/migrations/20261221030000_fleet.sql` | Agentes vinculados, impresoras, estado y trabajos. El agente entra por `agent_pair_start`, `agent_pair_poll` y `agent_push`. |
| `supabase/migrations/20261221040000_quote_links.sql` | Presupuestos online: `quote_links`, `open_quote`, `answer_quote`, `cancel_quote_link`. |
| `supabase/tests/cloud.test.sql` | 76 tests del plan, las personas, la flota y los presupuestos online. |
| `supabase/reference/` | El primer esquema (modelo `user_id`, 2026-10-28), solo como referencia. Supabase no lo aplica. |
| `supabase/tests/workspaces.test.sql` | Tests pgTAP del modelo de taller: `workspaces`, `memberships`, `invitations`, `quotes`, `business`, `is_member`/`has_role` y `create_workspace`, con una persona por rol y otro taller aparte. Se ejecutan con `supabase test db` (Supabase ya trae pgTAP, los roles y `auth.users`). Fijan el contrato de `docs/TALLER.md`: la migración de Julen tiene que pasarlos.
| `agent/*.test.js` | Tests del agente con `node:test` (`npm test`), sin dependencias: HTTP (`handler`), MQTT byte a byte (`mqtt`), driver de Bambu con TLS de verdad (`bambu`; se saltan sin openssl), configuración (`config`), registro de trabajos (`jobs`, con reloj falso), driver de Moonraker (`moonraker`, contra HTTP de verdad) y el comando `add` de punta a punta (`setup`). |
| `src/cloud/live.js` | Enciende Supabase si la web se construyó con `VITE_CLOUD=on`. Entrar, salir y borrar la cuenta. |
| `src/cloud/api.js` | Todo lo que las pantallas piden al servidor. `mockApi.js` es la versión de mentira (`?cloud=mock`). |
| `src/cloud/sync.js`, `src/cloud/useCloud.js` | La fusión de presupuestos entre dispositivos, y los hooks que la ejecutan y dicen en qué taller estás. |
| `src/cloud/ordersCloud.js` | Los pedidos en la nube, con el mismo contrato que `ordersStore.js`. |
| `src/Workspace.jsx`, `src/CloudFleet.jsx`, `src/OperatorQueue.jsx` | El taller (plan, personas, ordenadores), la flota desde fuera y la cola del operario. |
| `src/ShareQuote.jsx`, `src/SharedQuote.jsx`, `src/QuoteLinks.jsx`, `src/QuoteSheet.jsx` | Enviar un presupuesto con enlace, lo que ve el cliente, la lista de enviados, y la hoja que comparten. |
| `supabase/functions/` | Lo que habla con otros servicios: `billing` y `polar-webhook` (cobro), `member-invite` (correo), `account-delete`. |
| `supabase/functions/notify` | Correos automáticos a los usuarios: respuesta a un presupuesto y fin de la prueba. Los textos y a quién se envía, en `_shared/mails.js` (con tests). |
| `docs/ENCENDER-LA-NUBE.md` | Los pasos para poner la nube y el cobro en marcha. |
| `docs/MAPA.md` | Este archivo. |
| `docs/INVENTARIO.md` | Inventario de filamento (todavía sin código): bobinas, movimientos, reservas derivadas de los pedidos, contrato del adaptador `spoolsStore`, esquema para Supabase, lo que necesitan las etiquetas y el plan de PRs. |
| `docs/IMPRESORAS.md` | Investigación por marca (Bambu, Klipper/Moonraker, Prusa, Creality, Elegoo, Anycubic, Flashforge, OctoPrint): protocolo, puerto, credenciales, qué se puede leer, y el orden del plan. |
| `docs/AUDITORIA-2026-10-28.md` | Auditoría técnica de diseño (accesibilidad, rendimiento, tokens, responsive, coherencia): nota, hallazgos P1/P2/P3 con su estado y orden recomendado de arreglos. |
| `CLAUDE.md`, `DEV_LOG.md` | Instrucciones del proyecto y registro de cada cambio con su porqué. |
| `PRODUCT.md` | Contexto de producto para la skill de diseño `impeccable`: usuarios, posicionamiento, contexto de uso, marca y principios. Sin decisiones visuales. |
| `DESIGN.md`, `.impeccable/design.json` | Sistema visual tal como está en `src/index.css`: colores con nombre y uso, tipografía, radios, profundidad, componentes y reglas. El JSON añade escalas de tono, movimiento y fragmentos de componentes para la skill `impeccable`. |

Restos de la plantilla de Vite que nada usa y se pueden borrar: `src/assets/` (hero.png, react.svg, vite.svg) y `public/icons.svg`.

## Flujo de datos

```
                 ┌──────────────────── App ─────────────────────┐
  Field ─onChange─► set(key) ─► d (valores del formulario)       │
  ImportFile ─onApply─► applyImport ─► d                        │
                 │   ImportFile ─onSave─► importSession (sobrevive │
                 │     a ir a History y volver)                   │
                 │   d ──► calculate(d) ──► r (se recalcula en  │
                 │                            cada render)      │
                 │   saveQuote: {…d, …r} ──► savedQuotes ──► useEffect ──► localStorage
                 │   view decide la pantalla: calculator │      │
                 │     history │ report │ quote │ printers     │
                 └───────┬──────────────┬───────────┬───────────┘
                         ▼              ▼           ▼
             History (quotes,      Report       CustomerQuote ◄──► localStorage
             onLoad, onDelete,     (quotes)     (quotes marcados)   business,
             onExport, onReport,                                    quoteCounter
             onCustomerQuote)
             BackupPanel / BackupReminder ──► backup.js ◄──► localStorage
  App.set (campos de "Your setup") ──► saveSetupField ──► localStorage `setup`
             Printers ──► agent.js ──fetch /health, /printers y /jobs──► agente en 127.0.0.1:31415
```

- `r` es estado derivado: no se guarda en `useState`, se recalcula con `calculate(d)` en cada render. Calcular es barato, y así nunca puede quedar desincronizado de `d`.
- "Your setup" (impresora, luz, tarifa, comisión, margen) se recuerda en el dispositivo: los campos de las secciones con `setup: true` en `SECTIONS`. Se guarda desde el manejador `set` (no desde un efecto), campo a campo y solo cuando la persona lo edita; así "Load" de un presupuesto viejo o importar un laminador, que llaman a `setD` directamente, nunca pisan lo guardado.
- `savedQuotes` se escribe en `localStorage` desde un `useEffect` con `[savedQuotes]` como dependencias: se ejecuta después de cada render en el que la lista cambió.
- `view` sustituye a un router: no hay una URL por pantalla (salvo `?agent`, que abre Printers y se borra de la dirección nada más leerse). Por eso recargar la página vuelve siempre a la calculadora y el botón Atrás del navegador no cambia de pantalla.

## El agente local (conexión con impresoras, en construcción)

La web no puede hablar con una impresora: el navegador solo habla MQTT por WebSocket, y la impresora no lo ofrece, y una página `https` no puede llamar a `http://192.168.x.x`. Por eso hay un segundo programa, el agente, que corre en un ordenador de la misma red:

```
  navegador (layercents.com)  ──HTTP──►  agente (127.0.0.1:31415)  ──MQTT/FTPS──►  impresora
         la web, sin backend               agent/, Node, sin nube         MQTT sobre TLS (Bambu)
```

Dentro del agente:

```
  server.js ──► handler.js  ── GET /printers ──►  printers.js ──► drivers/moonraker.js ──HTTP 7125──► impresora Klipper
                                                        │
                                                        └──────► drivers/bambu.js ──► mqtt.js ──TLS 8883──► impresora Bambu
                  │                                     ▲                  │ onStatus (cada cambio)
                  └───────── GET /jobs ──► jobs.js ◄────┼──────────────────┘
                                             │          │
                       ~/.layercents/jobs.json   config.js (~/.layercents/printers.json, permisos 600)
                                                        ▲
                                      setup.js (npm run agent -- add: prueba y guarda)
```

- Cada impresora tiene su driver, que mantiene la conexión abierta y va guardando el último estado. `/printers` solo lee ese estado de memoria: preguntar no molesta a la impresora.
- El estado que sale del agente es el mismo para todas las marcas (`printerStatus`) y nunca lleva la IP, el número de serie ni el código de acceso.
- Cada marca alimenta el registro como su impresora permite: la Bambu no guarda historial y el agente lo reconstruye mirando (`onStatus`); Klipper sí lo guarda y se copia tal cual (`onHistory`). Una impresión cancelada es un resultado propio (`cancelled`), distinto de un fallo.
- La Bambu no guarda historial, así que el agente lo apunta él: `jobs.js` recibe cada estado que produce el driver y solo toca el disco cuando un trabajo empieza o acaba, no en cada actualización de progreso. Si el agente estaba apagado cuando un trabajo acabó, ese trabajo queda como `unknown`, nunca como éxito ni como fallo. `/jobs` devuelve los últimos 500, el más nuevo primero.
- Las impresoras se añaden desde la terminal (`npm run agent -- add`), no desde la web: así el código de acceso no pasa por el navegador, y el agente no necesita ninguna ruta que cambie cosas.
- Detalles por marca y fuentes: `docs/IMPRESORAS.md`.

- Es otro proceso, no forma parte de la web: Vite no lo empaqueta porque nada de `src/` lo importa. Usa los mismos `node_modules` del proyecto.
- Solo escucha en `127.0.0.1`: nadie de la red puede llamarlo, solo este ordenador.
- Antes de responder comprueba tres cosas, por este orden:
  1. El `Host` tiene que ser `127.0.0.1:31415` o `localhost:31415`. Es la defensa contra DNS rebinding: una web maliciosa podría hacer que su dominio apunte a 127.0.0.1, y entonces el navegador trataría al agente como parte de esa web y se saltaría CORS.
  2. El `Origin` tiene que estar en `ALLOWED_ORIGINS` (la web publicada y los servidores de desarrollo). Si no, devuelve 403 antes de hacer nada: CORS solo impide que la página lea la respuesta, no que la petición se ejecute.
  3. El preflight (`OPTIONS`) responde a la Private Network Access de Chrome con `Access-Control-Allow-Private-Network: true`.
- `/health` devuelve `protocol`: la web se actualiza en cada despliegue, pero el agente de cada persona no, así que la web compara ese número para saber si el agente es compatible.

En la web (`src/agent.js` y `src/Printers.jsx`):

- La pestaña Printers solo existe si la persona la activa: con el enlace `layercents.com/?agent`, o en su navegador si ya la activó antes (clave `agentEnabled`). El motivo es que pedir algo a 127.0.0.1 desde una web pública hace que Chrome pregunte por permisos ("acceder a otras apps y servicios de este dispositivo"); si se comprobara en cada visita, ese aviso le saldría a todo el mundo. Sin activar la pestaña, la web no hace ni una sola petición al agente.
- `checkAgent()` nunca lanza: devuelve `connected`, `outdated`, `wrong` (otro programa en el puerto) u `offline`. Desde el código de la página no se puede distinguir un puerto cerrado de un CORS rechazado o de un permiso denegado: todo es un `fetch` que falla.
- Printers comprueba el agente al abrirse y con "Check again", no con un temporizador. Si dos comprobaciones se solapan, gana la última (un contador en `useRef`).

## Dinero y monedas

Todo se guarda en EUR. Al arrancar, `App` pide los tipos de cambio a `api.frankfurter.dev/v1` (datos del BCE) y los guarda en `rates`. `formatMoney` multiplica por `rates[currency]` solo al pintar. Los campos de dinero del formulario (`money: true` en `SECTIONS`, y los de filamentos y costes extra) hacen lo mismo en los dos sentidos con `src/money.js`: `toDisplay` al pintar el input y `fromDisplay` al leer lo escrito; `Field` recibe el tipo y el símbolo por `CurrencyContext`. Si la API no responde, `rates` se queda en `{ EUR: 1 }` y la app funciona en euros. `CustomerQuote` convierte a céntimos enteros de la moneda en pantalla antes de sumar, para que las líneas sumen exactamente el total (con decimales binarios, `0.1 + 0.2 !== 0.3`).

## Qué se guarda en localStorage

| Clave | Contenido | La escribe | La lee |
|---|---|---|---|
| `savedQuotes` | Array de presupuestos (forma abajo) | `App` (efecto tras cada cambio) y `applyRestore` | `App` al arrancar |
| `business` | `{ name, contact, logo, notes, tax, validDays }`; `logo` es un data URL PNG de 480 × 200 px como mucho | `CustomerQuote.saveBusiness`, `applyRestore` | `CustomerQuote` al abrirse |
| `quoteCounter` | Entero: el siguiente número de presupuesto (2026-007) | `CustomerQuote.savePdf`, `applyRestore` (nunca lo baja) | `CustomerQuote` |
| `setup` | `{ campo: número }` con solo los campos de "Your setup" que la persona ha editado (`printerPrice`, `watts`, `hourlyRate`, `fee`…) | `App.set` (vía `saveSetupField`), `resetSetup`, `applyRestore` | `App` al arrancar (`readSetup`) |
| `calendarEvents` | Array de apuntes del calendario `{ id, date: 'YYYY-MM-DD', title, time?: 'HH:MM', note? }`, ordenado por día y hora. Va en la copia (`data.calendarEvents`) | `Calendar` (vía `writeEvents`), `applyRestore` | `Calendar` al abrirse (`readEvents`) |
| `orders` | Array de pedidos (forma en docs/PEDIDOS.md), del más nuevo al más viejo. Va en la copia | `ordersStore` (`saveOrder`, `deleteOrder`, `deleteCustomer`), `applyRestore` | `ordersStore.load` |
| `customers` | Array de clientes, por nombre. Va en la copia | `ordersStore` (`saveCustomer`, `deleteCustomer`), `applyRestore` | `ordersStore.load` |
| `orderCounter` | Entero: el último número de pedido dado; nunca baja | `ordersStore.nextOrderNumber`, `applyRestore` | `ordersStore.nextOrderNumber` |
| `lastBackupAt` | Fecha ISO de la última copia en este dispositivo; no va dentro de la copia | `downloadBackup`, `applyRestore` | `App` |
| `agentEnabled` | `'1'` si este navegador enseña la pestaña Printers; tampoco va en la copia | `agent.js` (`setAgentEnabled`, `consumeAgentOptIn`) | `App` al arrancar |
| `cloudSync` | Con qué taller se sincroniza este navegador y la huella de cada presupuesto la última vez. No va en la copia | `src/cloud/useCloud.js` | el mismo |
| `cloudInvite` | Una invitación abierta, hasta que la persona entra en su cuenta. No va en la copia | `consumeInvite` en `src/cloud/useCloud.js` | `useCloud` |
| `layercents-session` | La sesión de Supabase | `src/cloud/live.js` | supabase-js |
| `theme` | `'light'` o `'dark'`, la elección de tema de este dispositivo; si no existe, manda el sistema. Tampoco va en la copia | `theme.js` (`saveTheme`) | `index.html` (antes de pintar) y `App` |
| `lang` | `'en'`, `'es'` o `'fr'`, el idioma de la interfaz de este dispositivo. Tampoco va en la copia | `i18n/index.js` (`saveLang`) | `i18n/Provider.jsx` |

Forma de un presupuesto guardado:

```js
{
  id: 1791013259422,            // Date.now() al guardar: clave de React, id para borrar y fecha de respaldo
  createdAt: '2026-10-03T…Z',   // fecha ISO
  date: '3/10/2026',            // texto antiguo, ya no se usa para pintar
  name: 'Phone stand', client: 'Ana',
  inputs: { spoolPrice: 20, …, extraFilaments: [{ id, label, spoolPrice, spoolWeight, grams }], extraCosts: [{ id, label, amount, per: 'part' | 'order' | 'month' }] },  // copia de d: lo que "Load" vuelve a poner en el formulario. `extraFilaments` (otros filamentos) y `extraCosts` (otros costes) son opcionales: los presupuestos anteriores no los tienen y valen igual
  parts: { material: 0.9, …, extras: 0 },    // las capas del coste; `extras` (otros costes) solo en los guardados desde el 2026-11-04
  cost: 5.22, price: 7.94, units: 1, orderTotal: 7.94,
}
```

Los presupuestos de la primera versión solo tienen `{ id, date, cost, price }`. Por eso el código usa `q.createdAt ?? q.id` para la fecha y `q.orderTotal ?? q.price` para el total, y "Load" está desactivado cuando falta `inputs`.

Los valores del formulario (`d`) no se guardan: al recargar vuelven a `INITIAL`.

## El cálculo: `calculate(d)`

Función pura en `src/calculate.js`: entran los valores del formulario y salen números, sin tocar React ni la pantalla.

- `material = (partGrams + purgeGrams) × spoolPrice / spoolWeight` + la suma, por cada filamento extra, de `grams × spoolPrice / spoolWeight` del propio filamento (`extraFilaments`, ver abajo). La purga se paga al precio del primero.
- `power = watts / 1000 × hours × kwhPrice` (kWh × precio)
- `depreciation = hours × printerPrice / lifespan` (amortización lineal por hora de uso)
- `failures = (material + power + depreciation) × failRate / 100`
- `labor = postMinutes / 60 × hourlyRate`, más `packaging`
- `extras = Σ amount` de los otros costes «por pieza» `+ Σ amount / quantity` de los «por pedido» (`extraCostsPerPart`). No entran en `failures`: un imán no se pierde si falla la impresión.
  Los «al mes» (licencia comercial, plan del laminador) se suman como `hours × Σ amount / goodHoursPerMonth`, con `goodHoursPerMonth = printHoursPerWeek × 52/12 × (1 − failRate)` (`monthlyCostPerHour`). Sin horas por semana suman 0 y la pantalla lo avisa.
- `cost` = la suma de las siete capas
- `recommendedPrice = cost × (1 + margin) / (1 − fee)`: la comisión de la plataforma se cobra sobre el precio final, así que se divide entre `(1 − fee)` en vez de multiplicar por `(1 + fee)`.
- `profit = currentPrice × (1 − fee) − cost` y `perHour = profit / hours`.
- El veredicto sobre el precio de la persona (campo `minProfitPerHour` de «Your setup», 3 € por defecto): `minPrice = (cost + minProfitPerHour × hours) / (1 − fee)` es el precio que deja justo ese mínimo por hora, y `worthIt` devuelve `'loss'`, `'below'`, `'ok'` o `null` comparando en céntimos. Un presupuesto antiguo no trae el campo y no compara (salvo pérdida). Se pinta en `hero-verdict` (App.jsx), en rojo solo si pierde dinero.

Aparte, `capacity(d)` (también en `calculate.js`, no toca ningún precio) responde «¿cuántas puedo sacar?»: `goodPerWeek = printHoursPerWeek / hours × (1 − failRate)` y `orderDays = quantity × hours / (1 − failRate) / (printHoursPerWeek / 7)`. Devuelve `null` si faltan horas, y la pantalla oculta la línea. `printHoursPerWeek` es un campo de «Your setup» (sección Printer), así que se recuerda en el dispositivo.

Simplificación a tener en cuenta: con una tasa de fallos `p`, el coste esperado por pieza buena es `base / (1 − p)` (hacen falta de media `1 / (1 − p)` intentos), no `base × (1 + p)`. Con el 8 % la diferencia es pequeña (8,7 % frente a 8 %); con el 30 % ya no (42,9 % frente a 30 %). Como los fallos suelen pararse a medias, `base × p` puede servir como estimación, pero conviene decidirlo a propósito.

## Patrones que se repiten

- **Inmutabilidad.** `{ ...obj }`, `[...arr]`, `arr.filter()`, `new Set(prev)`: siempre un objeto nuevo, nunca mutar el viejo, porque React detecta cambios comparando referencias (`Object.is`) y no contenidos.
- **Estado inicial perezoso.** `useState(() => leer())`: la función solo se ejecuta en el primer render. Se usa para leer `localStorage` una vez y no en cada render.
- **Componentes controlados y no controlados.** Los inputs de `Field` son controlados (`value` + `onChange`). Los precios de `CustomerQuote` son no controlados (`defaultValue`) con una `key` que cambia con la moneda para rehacerlos; así el cursor no salta al escribir.
- **Carga diferida.** `await import('./exportExcel.js')` y `await import('fflate')`: Vite los separa en otros archivos (code splitting) que solo se descargan cuando hacen falta, y la carga inicial es más ligera.
- **Fuentes propias.** Inter y Bricolage Grotesque salen del propio sitio (paquetes `@fontsource-variable/*`, importados en `src/main.jsx`), no de Google. Vite copia los `.woff2` a `dist/assets/` y el navegador solo baja los del alfabeto que se usa (`unicode-range`). Antes cada visita le mandaba su IP a Google.
- **PDF sin librería.** `window.print()` más `@media print` y la clase `.no-print`.
- **`localStorage` siempre dentro de `try/catch`.** Lanza excepciones si está bloqueado (modo privado) o lleno (`QuotaExceededError`).
- **`useRef` para listeners globales.** `ImportFile` registra `dragover` y `drop` en `window` una sola vez y llega a la `handleFile` más reciente a través de una ref, para que el listener no use una versión antigua de la función (stale closure).
- **Errores para la persona y errores de programa.** `ImportError` y `BackupError` llevan un mensaje que se enseña tal cual; cualquier otro error es un bug y va a la consola.

## Dónde tocar para…

| Quiero… | Dónde |
|---|---|
| Añadir o cambiar un campo del formulario, su ayuda o su valor por defecto | `SECTIONS` en `App.jsx` (y `calculate` si interviene en el coste) |
| Cambiar una fórmula | `calculate` en `calculate.js` |
| Decidir qué campos se recuerdan entre visitas | `setup: true` en la sección de `SECTIONS` (App.jsx); `backup.js` solo valida que sean números |
| Cambiar el orden o el contenido de lo que se ve en el resultado | el bloque `{/* --- Result --- */}` de `App` (precio grande, gráfica, veredicto, guardar) |
| Cambiar los colores o el orden de la gráfica de costes | `LAYERS` en `App.jsx` (el orden es de abajo arriba) |
| Cambiar la forma del símbolo (logo y gráfica a la vez) | `logoGeometry.js` |
| Cambiar colores o espaciado | tokens de `:root` en `index.css` |
| Soportar otro laminador | `parseSlicerText` en `slicerFile.js` |
| Añadir una columna al Excel | `buildColumns` en `exportExcel.js` |
| Cambiar la hoja del presupuesto | el `<article className="report quote-doc">` de `CustomerQuote.jsx` |
| Guardar algo nuevo en el navegador | la clave en su componente **y** en `backup.js` (copia y validación) |
| Cambiar el formato de la copia | subir `BACKUP_SCHEMA_VERSION` y añadir la migración en `MIGRATIONS` |

## Una URL por idioma

`/` (inglés), `/es/` y `/fr/` son tres HTML reales, para que Google indexe cada idioma. `scripts/prerender.js` toma el `dist/index.html` que acaba de generar Vite y escribe los otros dos cambiando título, descripción, `canonical`, etiquetas `og:`/`twitter:`, datos estructurados y el texto de `#root`, con los textos `seo.*` de `src/i18n/<idioma>.js`. Añade `hreflang` (cada página enlaza a las tres y a `x-default`) y genera `dist/sitemap.xml`. Cada sustitución tiene que coincidir exactamente una vez o la compilación falla (así un cambio en `index.html` no deja una página española con el título en inglés). Tests: `scripts/prerender.test.js`.

En la app, la ruta manda sobre lo guardado (`readLang`: `/es/` > `?lang=` > elección guardada > navegador), y al cambiar de idioma en el selector la dirección pasa a `/es/` con `history.replaceState` (conserva `?query` y `#hash`).

## Comandos y publicación

- `npm run dev`: servidor de desarrollo con recarga en caliente (HMR) en `localhost:5173`.
- `npm run build`: `vite build` compila a `dist/` (JS minificado y separado en trozos) y después `scripts/prerender.js` escribe `dist/es/index.html`, `dist/fr/index.html` y `dist/sitemap.xml` (ver «Una URL por idioma»).
- `npm run lint`: oxlint, con las reglas de hooks de React.
- `npm run agent`: arranca el agente local y se conecta a las impresoras guardadas. Para comprobarlo, abre `http://127.0.0.1:31415/health` o `/printers` en el navegador. Se para con Ctrl+C.
- `npm run agent -- add` (y `list`, `remove <id>`): gestiona las impresoras del agente.
- `npm run agent -- demo`: el agente con dos impresoras simuladas; no toca tu configuración real.
- `npm test`: `node --test` busca y ejecuta todos los `*.test.js` del proyecto, con el test runner que ya trae Node. `--test-timeout=20000`: un test que se quede colgado falla a los 20 s en vez de bloquear la terminal.
- `npm run deploy`: `gh-pages` publica `dist/` en la rama `gh-pages`. GitHub Pages sirve esa rama y `public/CNAME` le dice el dominio; Cloudflare va delante y pone el HTTPS.


## Pedidos: de dónde viene cada dato (desde el 2026-11-04)

```
Historial ──«Crear pedido» / «Pedido con N»──► NewOrderDialog ──► useOrders.addOrder ──► ordersStore
                                                     ▲ suggestDue (cola)                     │
Pedidos (Orders.jsx) ◄──── useOrders (en App) ◄──────┴──────── load / reload ◄───────────────┘
Calendario ◄─── planOrders / eventsByDay sobre orders.orders
Arranque: presupuestos con status 'order'/'sold' sin orderId ──► useOrders.importLegacy (una vez)
```
