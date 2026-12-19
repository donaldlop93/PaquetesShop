import { useMemo, useState, type FormEvent } from 'react';
import { publicApi, ApiError } from './api';
import { Icon } from './components/Icon';
import { describeError } from './lib/format';

const WHATSAPP_URL = 'https://wa.me/50558621714';
const BRANCH_ADDRESS = '3XVW+MW5, 3ra Avenida Noreste, Jinotega, Nicaragua';
const MIAMI_ADDRESS = '8206 NW 30TH Terrace, Miami, FL 33122';
const FAQ_ITEMS = [
  {
    q: '¿Cómo rastreo mi paquete?',
    a: 'Entra a Rastrear e ingresa tu guía PJ, número WR o tracking de tienda para ver el estado en tiempo real.',
  },
  {
    q: '¿Qué artículos no puedo enviar?',
    a: 'No se aceptan artículos prohibidos por aduanas, como materiales peligrosos, armas, drogas o productos restringidos.',
  },
  {
    q: '¿Cómo se calcula el flete?',
    a: 'Con el peso real en libras verificado en bodega y la tarifa de tu modalidad AIR, MAR o NACIONAL.',
  },
  {
    q: '¿Puedo recibir mi paquete a domicilio?',
    a: 'Sí. Coordinamos motomandado a domicilio dentro de nuestra zona de cobertura. La tarifa de entrega se informa al solicitar el servicio.',
  },
];

export function PublicWebsitePage() {
  const [mode, setMode] = useState<'AIR' | 'MAR'>('AIR');
  const [weight, setWeight] = useState('1');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const rate = mode === 'AIR' ? 6.5 : 2.5;
  const estimate = useMemo(() => {
    const pounds = Number(weight);
    if (!Number.isFinite(pounds) || pounds <= 0) return '0.00';
    return (pounds * rate).toFixed(2);
  }, [weight, rate]);

  return (
    <div className="pj-site">
      <div className="pj-topbar">
        <span><Icon name="phone" size={13} /> WhatsApp: +505 5862 1714</span>
        <span className="pj-topbar-address"><Icon name="mapPin" size={13} /> Bodega Miami: {MIAMI_ADDRESS}</span>
        <span className="pj-topbar-schedule">Lunes a sábado · Jinotega, Nicaragua</span>
      </div>

      <header className="pj-header">
        <a href="/" className="pj-logo-link" aria-label="Paquetes Jinotega inicio">
          <img src="/logo-paquetes.svg?v=2" alt="Paquetes Jinotega" />
        </a>
        <nav className="pj-nav" aria-label="Navegación del sitio">
          <a href="#inicio">Inicio</a>
          <a href="#nosotros">Nosotros</a>
          <a href="#servicios">Servicios</a>
          <a href="#tarifas">Tarifas</a>
          <a href="#contacto">Contacto</a>
        </nav>
        <div className="pj-header-actions">
          <a className="pj-btn pj-btn-outline" href="/rastreo"><Icon name="search" size={16} /> Rastrear</a>
          <a className="pj-btn pj-btn-orange" href={WHATSAPP_URL} target="_blank" rel="noreferrer">WhatsApp</a>
          <a className="pj-login-link" href="/app">Acceso</a>
        </div>
      </header>

      <main>
        <section id="inicio" className="pj-hero">
          <div className="pj-hero-inner">
            <div className="pj-hero-copy">
              <p className="pj-eyebrow pj-eyebrow-light">Más que envíos · Miami a Jinotega</p>
              <h1>Envíos, casillero Miami y <span>logística real</span> hasta Jinotega.</h1>
              <p className="pj-hero-lead">
                Recibe tus compras de Estados Unidos en nuestra bodega de Miami y te las entregamos en Jinotega
                con peso exacto, motomandados y seguimiento en línea.
              </p>
              <ul className="pj-check-list">
                <li><span>✓</span> Carga aérea AIR · US$ 6.50/lb</li>
                <li><span>✓</span> Carga marítima MAR · US$ 2.50/lb</li>
                <li><span>✓</span> Casillero Miami sin costo fijo</li>
                <li><span>✓</span> Motomandados y encomiendas</li>
              </ul>
              <div className="pj-hero-actions">
                <a className="pj-btn pj-btn-orange pj-btn-lg" href="/registro-casillero">Solicitar casillero <span>→</span></a>
                <a className="pj-btn pj-btn-ghost pj-btn-lg" href="/rastreo"><Icon name="search" size={18} /> Rastrear paquete</a>
              </div>
            </div>

            <aside className="pj-calc-card">
              <p className="pj-eyebrow">Calculadora referencial</p>
              <div className="pj-calc-title">
                <h2>Cotiza tu envío</h2>
                <span>▦</span>
              </div>
              <div className="pj-calc-tabs">
                <button type="button" className={mode === 'AIR' ? 'active' : ''} onClick={() => setMode('AIR')}>Aéreo AIR · $6.50/lb</button>
                <button type="button" className={mode === 'MAR' ? 'active' : ''} onClick={() => setMode('MAR')}>Marítimo MAR · $2.50/lb</button>
              </div>
              <label htmlFor="pj-weight">Peso en libras</label>
              <input id="pj-weight" inputMode="decimal" value={weight} onChange={(event) => setWeight(event.target.value)} />
              <div className="pj-calc-result">
                <span>Flete estimado</span>
                <strong>US$ {estimate}</strong>
              </div>
              <p className="pj-fineprint">Precio referencial sin IVA, recargos especiales ni entrega a domicilio. El peso final se verifica en bodega.</p>
              <a className="pj-btn pj-btn-dark pj-btn-block" href={WHATSAPP_URL} target="_blank" rel="noreferrer">Confirmar por WhatsApp</a>
            </aside>
          </div>
        </section>

        <section className="pj-trust-strip">
          <div className="pj-trust-item"><span className="pj-trust-icon"><Icon name="scale" size={22} /></span><div><strong>Peso exacto</strong><small>Verificado en bodega</small></div></div>
          <div className="pj-trust-item"><span className="pj-trust-icon"><Icon name="package" size={22} /></span><div><strong>US$ 6.50/lb</strong><small>Tarifa Aéreo AIR</small></div></div>
          <div className="pj-trust-item"><span className="pj-trust-icon"><Icon name="package" size={22} /></span><div><strong>US$ 2.50/lb</strong><small>Tarifa Marítimo MAR</small></div></div>
          <div className="pj-trust-item"><span className="pj-trust-icon"><Icon name="truck" size={22} /></span><div><strong>Entrega local</strong><small>Motomandados en Jinotega</small></div></div>
        </section>

        <section className="pj-section pj-warehouse-section">
          <div className="pj-warehouse-card">
            <img src="/site/warehouse-parcels.jpg" alt="Bodega de paquetes en Miami" />
            <div className="pj-warehouse-overlay">
              <p className="pj-eyebrow pj-eyebrow-light">Bodega Miami</p>
              <strong>{MIAMI_ADDRESS}</strong>
              <a href={WHATSAPP_URL} target="_blank" rel="noreferrer" aria-label="Confirmar bodega por WhatsApp"><Icon name="check" size={16} /></a>
            </div>
          </div>
        </section>

        <section id="nosotros" className="pj-section">
          <div className="pj-steps-layout">
            <div>
              <p className="pj-eyebrow">Logística confiable</p>
              <h2>Compra en Estados Unidos en 3 pasos simples</h2>
              <p className="pj-section-lead">
                En Paquetes Jinotega cuidamos cada compra desde que llega a nuestra bodega en Miami hasta que la
                retiras en oficina o la recibes en la puerta de tu casa.
              </p>
              <ol className="pj-steps">
                <li><span>01</span><div><h3>Solicita tu casillero por WhatsApp</h3><p>Te entregamos tu código personal y dirección exacta en Miami.</p></div></li>
                <li><span>02</span><div><h3>Envía tus compras a Miami</h3><p>Usa siempre tu nombre y número de casillero al comprar en línea.</p></div></li>
                <li><span>03</span><div><h3>Consolida y recibe en Jinotega</h3><p>Te avisamos cuando tu guía esté lista para retiro o entrega a domicilio.</p></div></li>
              </ol>
            </div>
          </div>
        </section>

        <section id="servicios" className="pj-section pj-services-section">
          <div className="pj-section-head-row">
            <div>
              <p className="pj-eyebrow">Nuestras soluciones</p>
              <h2>Servicios para compras, paquetes y mandados</h2>
            </div>
            <a className="pj-text-link" href={WHATSAPP_URL} target="_blank" rel="noreferrer">Consultar por WhatsApp <span>→</span></a>
          </div>
          <div className="pj-services-grid">
            <article className="pj-service-card">
              <div className="pj-service-top"><span>01</span><Icon name="package" size={21} /></div>
              <h3>Servicio Aéreo AIR</h3><p>Envío rápido desde Miami para compras urgentes o de alto valor.</p>
              <strong>US$ 6.50 <small>/ lb</small></strong>
            </article>
            <article className="pj-service-card">
              <div className="pj-service-top"><span>02</span><Icon name="package" size={21} /></div>
              <h3>Servicio Marítimo MAR</h3><p>Alternativa económica para carga voluminosa y compras grandes.</p>
              <strong>US$ 2.50 <small>/ lb</small></strong>
            </article>
            <article className="pj-service-card">
              <div className="pj-service-top"><span>03</span><Icon name="receipt" size={21} /></div>
              <h3>Casillero Miami</h3><p>Recepción y consolidación de tus paquetes en Estados Unidos.</p>
              <strong className="pj-service-note">Consolidación incluida</strong>
            </article>
            <article className="pj-service-card">
              <div className="pj-service-top"><span>04</span><Icon name="truck" size={21} /></div>
              <h3>Motomandados</h3><p>Entregas locales, encomiendas nacionales, trámites y mensajería.</p>
              <strong className="pj-service-note">Cobertura Jinotega</strong>
            </article>
          </div>
        </section>

        <section id="tarifas" className="pj-section pj-rates-section">
          <p className="pj-eyebrow">Tarifas publicadas</p>
          <h2>Precios claros por libra</h2>
          <div className="pj-rates-grid">
            <article className="pj-rate-card pj-rate-air">
              <div className="pj-rate-head"><div><span className="pj-rate-badge">AÉREO AIR</span><h3>US$ 6.50 <small>/ lb</small></h3></div><Icon name="package" size={26} /></div>
              <p>Ideal para entregas rápidas desde Miami.</p>
            </article>
            <article className="pj-rate-card">
              <div className="pj-rate-head"><div><span className="pj-rate-badge pj-rate-badge-light">MARÍTIMO MAR</span><h3>US$ 2.50 <small>/ lb</small></h3></div><Icon name="package" size={26} /></div>
              <p>Ideal para compras grandes y menos urgentes.</p>
            </article>
          </div>
          <p className="pj-fineprint">El flete se calcula con el peso real verificado en bodega. Encomiendas nacionales y artículos especiales se cotizan por WhatsApp.</p>
        </section>

        <section className="pj-section">
          <div className="pj-branch-card">
            <p className="pj-eyebrow">Sucursal Jinotega</p>
            <h2>Visítanos o retira tu paquete</h2>
            <p><Icon name="mapPin" size={17} /> {BRANCH_ADDRESS}</p>
            <p><Icon name="calendar" size={17} /> Lunes a sábado · Retiro en oficina y entrega a domicilio</p>
            <p><Icon name="phone" size={17} /> +505 5862 1714</p>
            <a className="pj-btn pj-btn-orange pj-btn-block" href={WHATSAPP_URL} target="_blank" rel="noreferrer">Escríbenos por WhatsApp</a>
          </div>
        </section>

        <section className="pj-section pj-faq-section">
          <p className="pj-eyebrow">Preguntas frecuentes</p>
          <h2>Antes de enviar tu paquete</h2>
          <div className="pj-faq-list">
            {FAQ_ITEMS.map((item, index) => (
              <article key={item.q} className="pj-faq-item">
                <button type="button" aria-expanded={openFaq === index} onClick={() => setOpenFaq(openFaq === index ? null : index)}>
                  {item.q}
                  <span>{openFaq === index ? '−' : '+'}</span>
                </button>
                {openFaq === index && <p>{item.a}</p>}
              </article>
            ))}
          </div>
        </section>
      </main>

      <footer id="contacto" className="pj-footer">
        <div className="pj-footer-grid">
          <div>
            <h2>PAQUETES JINOTEGA</h2>
            <p>Paquetería, casillero Miami, motomandados y encomiendas desde Jinotega.</p>
          </div>
          <div>
            <h3>Enlaces</h3>
            <a href="/rastreo">Rastrear paquete</a>
            <a href="#tarifas">Tarifas AIR y MAR</a>
            <a href="#nosotros">Casillero Miami</a>
            <a href="#contacto">Contacto</a>
          </div>
          <div>
            <h3>Contacto</h3>
            <p>{BRANCH_ADDRESS}</p>
            <p>+505 5862 1714</p>
            <a href="/app">Acceso administrativo</a>
          </div>
        </div>
        <p className="pj-copyright">© {new Date().getFullYear()} Paquetes Jinotega. Todos los derechos reservados.</p>
      </footer>

      <a className="pj-float-wa" href={WHATSAPP_URL} target="_blank" rel="noreferrer">
        <span><Icon name="phone" size={18} /></span>
        <div><strong>¿Necesitas ayuda?</strong><small>Escríbenos</small></div>
      </a>
    </div>
  );
}

export function PublicLockerPage() {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ message: string; status: string; duplicated: boolean } | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (fullName.trim().length < 2 || phone.trim().length < 8) {
      setError('Ingresa tu nombre completo y un teléfono válido.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await publicApi.requestLocker({
        fullName: fullName.trim(),
        phone: phone.trim(),
        email: email.trim() || null,
        address: address.trim() || null,
        notes: notes.trim() || null,
      });
      setSuccess({ message: result.message, status: result.request.status, duplicated: result.duplicated });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_PHONE') {
        setError('Ingresa un teléfono válido de Nicaragua (8 dígitos).');
      } else {
        setError(describeError(err, { TOO_MANY_REQUESTS: 'Demasiadas solicitudes. Espera un minuto.' }, 'No se pudo enviar la solicitud. Intenta de nuevo.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="pj-site">
      <header className="pj-header">
        <a href="/" className="pj-logo-link" aria-label="Paquetes Jinotega inicio">
          <img src="/logo-paquetes.svg?v=2" alt="Paquetes Jinotega" />
        </a>
        <div className="pj-header-actions">
          <a className="pj-btn pj-btn-outline" href="/">Volver al inicio</a>
          <a className="pj-btn pj-btn-orange" href={WHATSAPP_URL} target="_blank" rel="noreferrer">WhatsApp</a>
        </div>
      </header>
      <main className="pj-locker-main">
        <section className="pj-locker-card">
          {success ? (
            <>
              <p className="pj-eyebrow">Solicitud recibida</p>
              <h1>{success.duplicated ? 'Ya teníamos tu solicitud' : 'Tu solicitud fue registrada'}</h1>
              <p>{success.message}</p>
              <p className="pj-small">Estado: {success.status === 'PENDING_PROVIDER' ? 'Pendiente de activación automática' : 'Pendiente de revisión por nuestro equipo'}.</p>
              <div className="pj-locker-actions">
                <a className="pj-btn pj-btn-orange" href={WHATSAPP_URL} target="_blank" rel="noreferrer">Escribir por WhatsApp</a>
                <a className="pj-btn pj-btn-outline" href="/">Volver al inicio</a>
              </div>
            </>
          ) : (
            <>
              <p className="pj-eyebrow">Casillero Miami</p>
              <h1>Solicita tu casillero</h1>
              <p>Déjanos tus datos. Nuestro equipo de Jinotega revisará tu solicitud y te contactará por WhatsApp para asignarte tu casillero.</p>
              <form className="pj-locker-form" onSubmit={handleSubmit}>
                {error && <p className="alert alert-error" role="alert">{error}</p>}
                <div className="field">
                  <label htmlFor="locker-name">Nombre completo *</label>
                  <input id="locker-name" value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={120} required />
                </div>
                <div className="form-grid two">
                  <div className="field">
                    <label htmlFor="locker-phone">WhatsApp / teléfono *</label>
                    <input id="locker-phone" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="88881234" maxLength={30} required />
                  </div>
                  <div className="field">
                    <label htmlFor="locker-email">Correo electrónico</label>
                    <input id="locker-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={160} />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="locker-address">Dirección en Nicaragua</label>
                  <input id="locker-address" value={address} onChange={(event) => setAddress(event.target.value)} maxLength={300} />
                </div>
                <div className="field">
                  <label htmlFor="locker-notes">Notas (opcional)</label>
                  <textarea id="locker-notes" rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} />
                </div>
                <button type="submit" className="pj-btn pj-btn-orange pj-btn-block" disabled={submitting}>
                  {submitting ? 'Enviando solicitud…' : 'Enviar solicitud'}
                </button>
              </form>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
