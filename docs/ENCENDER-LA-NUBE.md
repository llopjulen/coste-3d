# Encender la nube y el cobro

El código está escrito pero apagado: sin estos pasos, layercents.com es la calculadora gratis de siempre. Todo lo de aquí necesita tus cuentas o tus claves, así que solo lo puedes hacer tú. **Ninguna clave se pega en el chat ni se sube al repositorio.**

Hazlo primero entero en modo de pruebas (Polar «sandbox») y después repite el paso 3 con el de verdad.

## 1. La base de datos

```
supabase login
supabase link --project-ref <el id de tu proyecto>
supabase db push
```

`db push` aplica las siete migraciones. Antes, en local: `supabase db reset && npm run test:db`.

En el panel de Supabase, Authentication → URL Configuration:
- Site URL: `https://layercents.com`
- Redirect URLs: `https://layercents.com/**` y `http://localhost:5173/**`

## 2. El correo

El correo que trae Supabase es para pruebas y manda muy pocos por hora. Para gente de verdad hace falta un proveedor (por ejemplo Resend, con el dominio verificado en el DNS de Cloudflare):
- Authentication → SMTP Settings, con sus datos: es el que envía los enlaces para entrar.
- Para las invitaciones: `supabase secrets set RESEND_API_KEY=… MAIL_FROM="layercents <hola@layercents.com>"`. Sin esto las invitaciones también funcionan: la web enseña el enlace para mandarlo a mano.
- Para los correos automáticos (el cliente ha contestado un presupuesto, y faltan 3 días de prueba):
  1. Inventa una clave larga y guárdala: `supabase secrets set NOTIFY_SECRET=…`
  2. `supabase functions deploy notify --no-verify-jwt`
  3. Database → Webhooks → crear uno en la tabla `quote_links`, evento Update, tipo HTTP POST a `https://<proyecto>.supabase.co/functions/v1/notify`, con la cabecera `x-notify-secret` y tu clave.
  4. Integrations → Cron → una tarea diaria (`0 8 * * *`) que llame a la misma dirección, con la misma cabecera y el cuerpo `{"type":"trials"}`.

  **Prueba:** acepta un presupuesto tuyo desde su enlace; el correo tiene que llegarte en un minuto.

## 3. El cobro (Polar)

1. En sandbox.polar.sh crea la organización y dos productos de suscripción: **Taller mensual, 8,99 €** y **Taller anual, 89 €**. Sin periodo de prueba: los 14 días ya los da la base de datos, sin tarjeta.
2. Crea un token de acceso con permisos `checkouts:write` y `customer_sessions:write`.
3. Guarda los secretos:
   ```
   supabase secrets set POLAR_API=https://sandbox-api.polar.sh POLAR_ACCESS_TOKEN=… POLAR_PRODUCT_MONTH=… POLAR_PRODUCT_YEAR=…
   ```
4. Despliega las funciones. El webhook va sin JWT porque quien llama es Polar, y se identifica con su firma:
   ```
   supabase functions deploy billing member-invite account-delete
   supabase functions deploy polar-webhook --no-verify-jwt
   ```
5. En Polar, Settings → Webhooks: dirección `https://<proyecto>.supabase.co/functions/v1/polar-webhook`, formato Raw, y todos los eventos `subscription.*`. Copia el secreto en ese momento (no se vuelve a enseñar) y guárdalo: `supabase secrets set POLAR_WEBHOOK_SECRET=…`

**Prueba:** compra con la tarjeta 4242 4242 4242 4242, mira que Cuenta diga «Plan Taller», cancela desde «Facturas y tarjeta» y mira que diga hasta cuándo dura. En Polar, los avisos entregados tienen que salir con un 202.

## 4. Encender la web

En `.env.local`, junto a la URL y la anon key:

```
VITE_CLOUD=on
```

`npm run build && npm run preview` para verlo, y `npm run deploy` cuando esté bien. Para apagarlo, quita la línea y despliega otra vez.

## Antes de cobrar a alguien de verdad

- [ ] Alta de actividad e impuestos: con una gestoría. Pregunta también si tu contrato te deja tener otra actividad.
- [ ] Que Polar te acepte como persona física en España.
- [ ] Privacidad y condiciones publicadas. Hay un borrador en docs/legal/, con huecos que solo sabes tú. Lo tiene que revisar alguien que sepa.
- [ ] Plan de pago de Supabase: los proyectos gratis se pausan si nadie los usa, y no tienen copias de seguridad diarias.
- [ ] Una copia restaurada de prueba.

## Dónde está cada número

| Qué | Dónde |
|---|---|
| Precio que se enseña | `SHOP_MONTH` y `SHOP_YEAR` en src/Plans.jsx (y el producto en Polar: tienen que coincidir) |
| Días de prueba | `has_plan` y `workspace_status` en la migración de billing |
| Personas por taller | `seat_limit()` en la migración de members, y `plans.people.shop` en los tres idiomas |
| Impresoras por taller | `printer_limit()` en la migración de fleet |

Una migración ya aplicada no se edita: para cambiar uno de estos números, crea una nueva con `create or replace function …`.
