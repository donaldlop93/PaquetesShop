import { useMemo, useState } from 'react';
import { Icon } from './components/Icon';

const WHATSAPP_URL = 'https://wa.me/50558621714';
const BRANCH_ADDRESS = '3XVW+MW5, 3ra Avenida Noreste, Jinotega, Nicaragua';
const MIAMI_ADDRESS = '8206 NW 30TH Terrace, Miami, FL 33122';

export function PublicWebsitePage() {
  const [mode, setMode] = useState<'AIR' | 'MAR'>('AIR');
  const [weight, setWeight] = useState('1');
  const rate = mode === 'AIR' ? 6.5 : 2.5;
  const estimate = useMemo(() => {
    const pounds = Number(weight);
    if (!Number.isFinite(pounds) || pounds <= 0) return '0.00';
    return (pounds * rate).toFixed(2);
  }, [weight, rate]);

  return (
    <div className="site-page">
      <header className="site-header">
        <a className="site-brand" href="/" aria-label="Paquetes Jinotega inicio">
          <img src="/logo-paquetes.svg?v=2" alt="Paquetes Jinotega" />
        </a>
        <nav className="site-nav" aria-label="Navegación del sitio">
          <a href="#servicios">Servicios</a>
          <a href="#tarifas">Tarifas</a>
          <a href="#casillero">Casillero Miami</a>
          <a href="#contacto">Contacto</a>
          <a href="/rastreo">Rastrear</a>
        </nav>
        <div className="site-header-actions">
          <a className="btn btn-secondary btn-sm" href="/app">Iniciar sesión</a>
          <a className="btn btn-primary btn-sm" href={WHATSAPP_URL} target="_blank" rel="noreferrer">WhatsApp</a>
        </div>
      </header>

      <main>
        <section className="site-hero">
          <div className="site-hero-copy">
            <p className="eyebrow light">Paquetería y casillero Miami</p>
            <h1>Tu paquete de Miami a Jinotega, con peso exacto y seguimiento real.</h1>
            <p>
              Recibe tus compras en nuestra bodega de Miami y te las enviamos a Jinotega.
              También gestionamos motomandados, encomiendas nacionales y entrega a domicilio.
            </p>
            <div className="site-hero-actions">
              <a className="btn btn-primary" href={WHATSAPP_URL} target="_blank" rel="noreferrer">
                Escríbenos por WhatsApp
              </a>
              <a className="btn btn-secondary" href="/rastreo">Rastrear un paquete</a>
            </div>
            <p className="site-hero-note">Lunes a sábado · Atención por WhatsApp +505 5862 1714</p>
          </div>
          <div className="site-hero-card">
            <p className="eyebrow">Calculadora referencial</p>
            <h2>Cotiza tu envío</h2>
            <div className="site-calc-tabs">
              <button type="button" className={mode === 'AIR' ? 'active' : ''} onClick={() => setMode('AIR')}>Aéreo AIR · $6.50/lb</button>
              <button type="button" className={mode === 'MAR' ? 'active' : ''} onClick={() => setMode('MAR')}>Marítimo MAR · $2.50/lb</button>
            </div>
            <label htmlFor="site-weight">Peso en libras</label>
            <input id="site-weight" inputMode="decimal" value={weight} onChange={(event) => setWeight(event.target.value)} />
            <div className="site-calc-result">
              <span>Flete estimado</span>
              <strong>US$ {estimate}</strong>
            </div>
            <p className="site-small">Precio referencial sin IVA, recargos especiales ni entrega a domicilio. El peso final se verifica en bodega.</p>
          </div>
        </section>

        <section id="servicios" className="site-section">
          <div className="site-section-head">
            <p className="eyebrow">Nuestros servicios</p>
            <h2>Soluciones para compras, paquetes y mandados</h2>
          </div>
          <div className="site-grid">
            <article className="site-card">
              <span className="site-icon"><Icon name="package" size={24} /></span>
              <h3>Casillero Miami</h3>
              <p>Recibe tus compras en Estados Unidos y consolídalas antes de enviarlas a Nicaragua.</p>
            </article>
            <article className="site-card">
              <span className="site-icon"><Icon name="truck" size={24} /></span>
              <h3>Paquetería AIR y MAR</h3>
              <p>Elige envío aéreo más rápido o marítimo más económico, según tu necesidad.</p>
            </article>
            <article className="site-card">
              <span className="site-icon"><Icon name="mapPin" size={24} /></span>
              <h3>Motomandados</h3>
              <p>Entregas locales y mandados generales: compras, trámites, mensajería y diligencias.</p>
            </article>
            <article className="site-card">
              <span className="site-icon"><Icon name="receipt" size={24} /></span>
              <h3>Seguimiento en línea</h3>
              <p>Consulta el estado de tu guía con tu número PJ, WR o tracking de tienda desde cualquier dispositivo.</p>
            </article>
          </div>
        </section>

        <section id="tarifas" className="site-section site-section-alt">
          <div className="site-section-head">
            <p className="eyebrow">Tarifas publicadas</p>
            <h2>Precios claros por libra</h2>
            <p>Tarifas referenciales publicadas; confirma condiciones y promociones vigentes por WhatsApp.</p>
          </div>
          <div className="site-rate-grid">
            <article className="site-rate-card">
              <span className="badge badge-info">AIR</span>
              <h3>US$ 6.50 <small>/ lb</small></h3>
              <p>Envío aéreo para paquetes que necesitas con mayor rapidez.</p>
            </article>
            <article className="site-rate-card">
              <span className="badge badge-success">MAR</span>
              <h3>US$ 2.50 <small>/ lb</small></h3>
              <p>Envío marítimo ideal para compras grandes y menos urgentes.</p>
            </article>
            <article className="site-rate-card">
              <span className="badge badge-warning">NACIONAL</span>
              <h3>Cotización</h3>
              <p>Encomiendas dentro de Nicaragua y entregas a domicilio en Jinotega.</p>
            </article>
          </div>
          <p className="site-small">El flete se calcula con el peso real verificado en bodega. Los artículos especiales pueden tener recargo.</p>
        </section>

        <section id="casillero" className="site-section">
          <div className="site-two-col">
            <div>
              <p className="eyebrow">Cómo funciona</p>
              <h2>Compra en Estados Unidos en 3 pasos</h2>
              <ol className="site-steps">
                <li><strong>Solicita tu casillero</strong> por WhatsApp y te damos los datos para tus compras.</li>
                <li><strong>Envía tus compras</strong> a nuestra bodega en Miami: {MIAMI_ADDRESS}.</li>
                <li><strong>Consolida y viaja a Jinotega.</strong> Te avisamos cuando esté listo para retiro o entrega.</li>
              </ol>
            </div>
            <aside className="site-address-card">
              <p className="eyebrow">Bodega Miami</p>
              <strong>{MIAMI_ADDRESS}</strong>
              <p className="site-small">Usa siempre tu nombre y número de casillero al comprar.</p>
              <a className="btn btn-primary btn-sm" href={WHATSAPP_URL} target="_blank" rel="noreferrer">Solicitar casillero</a>
            </aside>
          </div>
        </section>

        <section className="site-section site-section-alt">
          <div className="site-section-head">
            <p className="eyebrow">Sucursal</p>
            <h2>Estamos en Jinotega</h2>
          </div>
          <div className="site-two-col">
            <article className="site-card">
              <h3>Dirección</h3>
              <p>{BRANCH_ADDRESS}</p>
              <p className="site-small">Retiro en oficina disponible. También coordinamos entrega a domicilio dentro de nuestra zona de cobertura.</p>
            </article>
            <article className="site-card">
              <h3>Horario y contacto</h3>
              <p>Lunes a sábado · WhatsApp +505 5862 1714</p>
              <p className="site-small">Para consultas sobre un paquete ten a mano tu número de guía o tracking.</p>
            </article>
          </div>
        </section>

        <section className="site-faq">
          <p className="eyebrow">Preguntas frecuentes</p>
          <h2>Antes de enviar tu paquete</h2>
          <div className="site-faq-grid">
            <article>
              <h3>¿Cómo rastreo mi paquete?</h3>
              <p>Entra a <a href="/rastreo">Rastreo</a> e ingresa tu guía PJ, número WR o tracking de tienda.</p>
            </article>
            <article>
              <h3>¿Qué artículos no puedo enviar?</h3>
              <p>No se aceptan artículos prohibidos por aduanas, como materiales peligrosos, armas, drogas o productos restringidos. Consulta antes de comprar.</p>
            </article>
            <article>
              <h3>¿Cómo se calcula el flete?</h3>
              <p>Con el peso real en libras verificado en bodega y la tarifa de tu modalidad (AIR, MAR o NACIONAL).</p>
            </article>
            <article>
              <h3>¿Puedo recibir mi paquete a domicilio?</h3>
              <p>Sí, coordinamos motorizado a domicilio por zona. La tarifa de entrega se informa al solicitar el servicio.</p>
            </article>
          </div>
        </section>
      </main>

      <footer id="contacto" className="site-footer">
        <div className="site-footer-inner">
          <div>
            <img src="/logo-paquetes.svg?v=2" alt="Paquetes Jinotega" />
            <p>Paquetería, casillero Miami, motomandados y encomiendas desde Jinotega.</p>
          </div>
          <div>
            <h3>Enlaces</h3>
            <a href="/rastreo">Rastrear paquete</a>
            <a href="/app">Acceso administrativo</a>
            <a href={WHATSAPP_URL} target="_blank" rel="noreferrer">WhatsApp +505 5862 1714</a>
          </div>
          <div>
            <h3>Contacto</h3>
            <p>{BRANCH_ADDRESS}</p>
            <p>Lunes a sábado</p>
          </div>
        </div>
        <p className="site-copyright">© {new Date().getFullYear()} Paquetes Jinotega. Todos los derechos reservados.</p>
      </footer>
    </div>
  );
}
