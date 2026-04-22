const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { MercadoPagoConfig, Preference } = require('mercadopago');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(cors()); // permite que el HTML se conecte al servidor

// ── Configuración Mercado Pago ──
const client = new MercadoPagoConfig({
  accessToken: process.env.MP_ACCESS_TOKEN, // se configura en Railway, nunca en el código
});

// ── Storage de productos importados ──
// Se guarda en un archivo JSON en el servidor para que persista entre reinicios.
// En Railway el filesystem puede resetearse en cada deploy, pero los datos
// sobreviven reinicios normales. Para máxima persistencia usar una variable
// de entorno o una DB, pero para este uso es más que suficiente.
const PRODUCTOS_FILE = path.join(__dirname, 'productos_importados.json');

function leerProductos() {
  try {
    if (fs.existsSync(PRODUCTOS_FILE)) {
      return JSON.parse(fs.readFileSync(PRODUCTOS_FILE, 'utf8'));
    }
  } catch (e) {
    console.error('Error leyendo productos:', e);
  }
  return {};
}

function guardarProductos(data) {
  try {
    fs.writeFileSync(PRODUCTOS_FILE, JSON.stringify(data), 'utf8');
  } catch (e) {
    console.error('Error guardando productos:', e);
  }
}

// ── GET /productos — todos los usuarios cargan el catálogo desde acá ──
app.get('/productos', (req, res) => {
  const productos = leerProductos();
  res.json(productos);
});

// ── PUT /productos — solo el admin sube los productos importados ──
app.put('/productos', (req, res) => {
  const data = req.body;
  if (typeof data !== 'object' || Array.isArray(data)) {
    return res.status(400).json({ error: 'Formato inválido' });
  }
  guardarProductos(data);
  res.json({ ok: true, total: Object.keys(data).length });
});

// ── DELETE /productos — el admin puede limpiar el catálogo ──
app.delete('/productos', (req, res) => {
  guardarProductos({});
  res.json({ ok: true });
});

// ── Ruta principal: crear preferencia de pago ──
app.post('/crear-pago', async (req, res) => {
  try {
    const { items, comprador, entrega, pago, total, recargo } = req.body;

    // Armar los ítems para Mercado Pago
    const mpItems = items.map(it => ({
      id: it.sku || 'PROD',
      title: `${it.nom} (${it.variant})`,
      quantity: it.qty,
      unit_price: Math.round(it.price), // MP requiere entero en ARS
      currency_id: 'ARS',
    }));

    // Si hay envío, agregarlo como ítem
    if (entrega.costo > 0) {
      mpItems.push({
        id: 'ENVIO',
        title: `Envío — ${entrega.barrio} (${entrega.zona})`,
        quantity: 1,
        unit_price: Math.round(entrega.costo),
        currency_id: 'ARS',
      });
    }

    // Si hay recargo por método de pago, agregarlo como ítem
    if (recargo && recargo.monto > 0) {
      mpItems.push({
        id: 'RECARGO',
        title: recargo.label,
        quantity: 1,
        unit_price: Math.round(recargo.monto),
        currency_id: 'ARS',
      });
    }

    const preference = new Preference(client);

    const result = await preference.create({
      body: {
        items: mpItems,
        payer: {
          name: comprador.nombre,
          phone: { number: comprador.tel },
          email: comprador.email || 'cliente@alvezelectricidad.com',
        },
        back_urls: {
          success: process.env.SITE_URL + '?pago=exitoso',
          failure: process.env.SITE_URL + '?pago=fallido',
          pending: process.env.SITE_URL + '?pago=pendiente',
        },
        auto_return: 'approved',
        statement_descriptor: 'Alvez Electricidad',
        external_reference: `ORDEN-${Date.now()}`,
        // Metadata adicional para el registro del pedido
        metadata: {
          comprador,
          entrega,
          pago,
          items,
          total,
        },
      },
    });

    res.json({ init_point: result.init_point, id: result.id });

  } catch (err) {
    console.error('Error creando preferencia MP:', err);
    res.status(500).json({ error: 'No se pudo crear el pago. Intentá de nuevo.' });
  }
});

// ── Webhook: MP avisa cuando se confirma un pago ──
app.post('/webhook', async (req, res) => {
  // MP envía notificaciones aquí cuando un pago se aprueba
  // Por ahora solo confirmamos recepción
  console.log('Webhook MP recibido:', req.body);
  res.sendStatus(200);
});

// ── Health check ──
app.get('/', (req, res) => {
  res.json({ status: 'ok', servicio: 'Alvez Electricidad — Backend MP' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor corriendo en puerto ${PORT}`));

