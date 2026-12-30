import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import './LandingPage.css';

// ─── SEO: Datos estructurados JSON-LD ────────────────────────
// Google muestra las FAQ como Rich Results directamente en búsqueda
// El SoftwareApplication le dice a Google/Bing/IAs qué es AgroGestión
const FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: [
    {
      '@type': 'Question',
      name: '¿De verdad funciona sin internet en la finca?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Sí. AgroGestión es una PWA (Progressive Web App) diseñada para el corral: pesajes, registro de compras, lluvias, aforos y movimientos de potrero se guardan localmente en el dispositivo sin señal celular y se sincronizan con la nube al reconectar. Solo las consultas a AgroBot IA y el módulo de precios de mercado requieren conexión.',
      },
    },
    {
      '@type': 'Question',
      name: '¿Qué es el semáforo GDP y cómo me ayuda a ganar dinero?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'El semáforo de Ganancia Diaria de Peso (GDP en kg/día) muestra en color verde, amarillo o rojo si cada animal está cumpliendo su meta, estancado o perdiendo peso frente a su punto de equilibrio mensual. Identifica qué novillos están consumiendo pasto a pérdida para tomar decisiones de descarte a tiempo.',
      },
    },
    {
      '@type': 'Question',
      name: '¿Qué pasa si el mayordomo o el vaquero cambian de trabajo?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Con AgroGestión, la información de la finca NO se va con la persona. Cada pesaje, rotación de potrero, compra, venta y milímetro de lluvia queda respaldado en la nube, protegido y accesible desde cualquier dispositivo.',
      },
    },
    {
      '@type': 'Question',
      name: '¿De dónde obtienen los precios de las subastas ganaderas?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Consolidamos boletines y precios de referencia actualizados periódicamente de las principales plazas y subastas de Colombia: Sugaberrío, Subastar, Suganar y Central Ganadera, por categoría y región, para que tenga una referencia clara del valor de su inventario en pie.',
      },
    },
    {
      '@type': 'Question',
      name: '¿Necesito comprar básculas o equipos especiales?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'No. AgroGestión funciona con cualquier báscula tradicional del corral. Simplemente ingrese el peso en la app desde el celular. No requiere hardware especial, Bluetooth ni equipos adicionales. Funciona en Android, iPhone, tablet o computador.',
      },
    },
  ],
};

const APP_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'AgroGestión',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Android, iOS, Windows, macOS',
  url: 'https://www.appagrogestion.com',
  description: 'Software ganadero para Colombia especializado en ceba, levante y ganado en participación. Control de inventario bovino, pesaje offline con ganancia diaria de peso (GDP), rotación de potreros con mapas satelitales KMZ/KML, aforos de pasturas, liquidación con mermas, referencias de subastas (Sugaberrío, Subastar, Suganar, Central Ganadera) y pluviometría.',
  offers: [
    { '@type': 'Offer', name: 'Plan Demo', price: '0', priceCurrency: 'COP', description: 'Gratis hasta 40 animales activos (sin soporte humano)' },
    { '@type': 'Offer', name: 'Plan Finca', price: '720000', priceCurrency: 'COP', description: 'Hasta 500 animales activos, $420.000 semestral o $720.000 anual ($60.000/mes)' },
    { '@type': 'Offer', name: 'Plan Hacienda', price: '1800000', priceCurrency: 'COP', description: 'Animales ilimitados, $990.000 semestral o $1.800.000 anual ($150.000/mes)' },
  ],
  featureList: [
    'Control de inventario bovino, crías al pie y trazabilidad individual por chapeta',
    'Pesaje bovino offline con semáforo GDP y punto de equilibrio',
    'Rotación de potreros con mapa satelital KMZ/KML',
    'Aforos de pasturas y cálculo de UGG/ha',
    'Compras con cálculo de merma y liquidación de ventas en participación con actas PDF',
    'Precios de referencia de Sugaberrío, Subastar, Suganar y Central Ganadera',
    'Pluviómetro multi-estación y diagnóstico agroclimático IA',
    'Exportación de datos a Excel y CSV',
    'PWA instalable en Android, iOS y escritorio',
  ],
  inLanguage: 'es-CO',
  availableCountry: 'CO',
  provider: {
    '@type': 'Organization',
    name: 'AgroGestión',
    url: 'https://www.appagrogestion.com',
    contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: 'soporte@appagrogestion.com' },
  },
};

type Periodicidad = 'semestral' | 'anual';

const LeafIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#60ad5e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 3.5 1.08 9.2a7 7 0 0 1-9.08 8.8Z" />
    <path d="M11 20c-1.23-.3-2.4-1.53-3-3" />
  </svg>
);

const CheckIcon = ({ color = '#60ad5e' }: { color?: string }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

const WhatsAppIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z"/>
  </svg>
);

const WA_NUMBER = 'fedejaramilloo';

const planes = [
  {
    id: 'demo',
    nombre: 'Plan Demo',
    badge: 'Gratuito',
    limite: 'Hasta 40 animales',
    color: '#ffb74d',
    border: 'rgba(255, 183, 77, 0.3)',
    bg: 'rgba(255, 183, 77, 0.05)',
    caracteristicas: [
      'Hasta 40 animales activos',
      '1 finca autorizada',
      'Carga de plano KMZ/KML (Vista previa de potreros y áreas)',
      'Precios de referencia (Nivel Nacional)',
      'Pesaje offline y control de pastoreo',
      'Reportes zootécnicos básicos',
      'Uso autogestionado con guías (sin soporte personalizado)',
    ],
  },
  {
    id: 'finca',
    nombre: 'Plan Finca',
    badge: 'Más Popular',
    limite: 'Hasta 500 animales',
    color: '#38bdf8',
    border: 'rgba(56, 189, 248, 0.4)',
    bg: 'rgba(56, 189, 248, 0.08)',
    popular: true,
    caracteristicas: [
      'Acceso a AgroBot (IA Zootécnica con conexión)',
      'Hasta 500 animales activos',
      'Plano interactivo con Lotes, Pesos promedio y Días de ocupación',
      'Traslado rápido de ganado entre potreros desde el mapa',
      'Precios de referencia regionales (Sugaberrío, Subastar, Suganar, Central Ganadera)',
      'Historial y tendencias de precios ganaderos',
      '1 vaquero + 1 observador/visualizador',
      'Cálculo de GDP, punto de equilibrio e indicadores KPI',
      'Compras con mermas, ventas en participación y actas PDF',
      'Exportación de datos a Excel/CSV',
    ],
  },
  {
    id: 'premium',
    nombre: 'Plan Hacienda',
    badge: 'Empresarial',
    limite: 'Animales Ilimitados',
    color: '#c084fc',
    border: 'rgba(192, 132, 252, 0.4)',
    bg: 'rgba(192, 132, 252, 0.08)',
    caracteristicas: [
      'Animales activos ilimitados',
      'Geolocalización GPS en campo sobre el plano de la finca',
      'Detección automática de potrero con métricas zootécnicas',
      'Plano satelital multi-finca interactivo completo',
      'Valoración Patrimonial del Inventario Vivo según precios de referencia',
      'Precios de referencia regionales e históricos',
      'Dashboard Consolidado Multi-Finca',
      'Traslados Inter-Fincas con 1 clic',
      'Roles y usuarios ilimitados',
      'AgroBot Empresarial con soporte prioritario',
    ],
  },
];

const pricingData: Record<string, Record<Periodicidad, { precio: string; subprecio: string; ahorroTag?: string }>> = {
  demo: {
    semestral: { precio: 'Gratis', subprecio: 'Siempre, sin límite de tiempo' },
    anual: { precio: 'Gratis', subprecio: 'Siempre, sin límite de tiempo' },
  },
  finca: {
    semestral: { precio: '$70.000', subprecio: '$/mes - $420.000 cobro semestral', ahorroTag: 'Pago cada 6 meses' },
    anual: { precio: '$60.000', subprecio: '$/mes - $720.000 cobro anual', ahorroTag: 'Ahorras $120.000 al año' },
  },
  premium: {
    semestral: { precio: '$165.000', subprecio: '$/mes - $990.000 cobro semestral', ahorroTag: 'Pago cada 6 meses' },
    anual: { precio: '$150.000', subprecio: '$/mes - $1.800.000 cobro anual', ahorroTag: 'Ahorras $180.000 al año' },
  },
};

const faqs = [
  {
    q: '¿De verdad funciona sin internet en la finca?',
    a: 'Sí. AgroGestión es una PWA (Progressive Web App) pensada para el corral: pesajes, registro de compras, lluvias, aforos y rotaciones se guardan localmente en el dispositivo sin señal celular y se sincronizan automáticamente con la nube en cuanto vuelve la conexión. Solo las consultas a AgroBot IA y los precios de mercado requieren internet.',
  },
  {
    q: '¿Qué es el semáforo GDP y cómo me ayuda a ganar dinero?',
    a: 'El semáforo de Ganancia Diaria de Peso (GDP en kg/día) muestra en verde, amarillo o rojo si cada animal cumple su meta de ganancia, está estancado o pierde peso frente al punto de equilibrio mensual que defina para su finca. Identifica al instante qué novillos consumen pastura a pérdida para tomar decisiones de descarte a tiempo.',
  },
  {
    q: '¿Qué pasa si el mayordomo o el vaquero cambian de trabajo?',
    a: 'Con AgroGestión, la información de la finca NO se va con la persona. Cada pesaje, rotación de potrero, compra, venta y milímetro de lluvia queda respaldado en la nube, protegido y accesible desde cualquier dispositivo.',
  },
  {
    q: '¿De dónde obtienen los precios de las subastas ganaderas?',
    a: 'Consolidamos boletines y precios de referencia actualizados periódicamente de las principales subastas de Colombia: Sugaberrío, Subastar, Suganar y Central Ganadera. Puede consultar precios por categoría (macho ceba, hembra, levante) y región como referencia para valorar su inventario en pie.',
  },
  {
    q: '¿Necesito comprar básculas o equipos especiales?',
    a: 'No. AgroGestión funciona con cualquier báscula tradicional del corral. Simplemente ingresa el peso que marcó su báscula en la app desde el celular. No requiere integración Bluetooth ni equipos adicionales. Funciona en Android, iPhone, tablet o computador.',
  },
];

const modulos = [
  {
    icon: '📋',
    titulo: 'Inventario Bovino y Crías al Pie',
    desc: 'Control individual por número de chapeta, lote, etapa productiva (cría, levante, ceba) y seguimiento de crías al pie hasta el destete. Trazabilidad completa desde el ingreso hasta la venta con alertas de permanencia.',
    color: '#a78bfa',
  },
  {
    icon: '⚖️',
    titulo: 'Pesaje Offline con Semáforo GDP',
    desc: 'Registra lotes de pesaje en el corral aunque no haya señal y visualiza al instante la Ganancia Diaria de Peso (kg/día). El semáforo verde/amarillo/rojo detecta animales por debajo de su punto de equilibrio para descartar a tiempo.',
    color: '#22c55e',
  },
  {
    icon: '🗺️',
    titulo: 'Rotación KMZ y Aforos de Pasturas',
    desc: 'Cargue su plano KMZ/KML sobre imagen satelital, registre aforos de forraje por potrero y controle días de ocupación, UGG/ha y traslados con un clic (con ubicación GPS en campo en el Plan Hacienda).',
    color: '#38bdf8',
  },
  {
    icon: '🤝',
    titulo: 'Compras, Mermas y Ganado al Partir',
    desc: 'Registre compras calculando la merma real por traslado, liquide lotes vendidos con reparto de utilidad en participación y genere actas PDF claras para rendir cuentas con sus socios.',
    color: '#4ade80',
  },
  {
    icon: '📈',
    titulo: 'Precios de Referencia de Subastas',
    desc: 'Consulte precios de referencia actualizados periódicamente de Sugaberrío, Subastar, Suganar y Central Ganadera, tendencias históricas y valoración estimada de su inventario en pie.',
    color: '#fbbf24',
  },
  {
    icon: '🌧️',
    titulo: 'Pluviómetro, Clima IA y AgroBot',
    desc: 'Registre lluvias por pluviómetro en cada finca, obtenga diagnósticos agroclimáticos generados por IA y consulte sus datos de hato, pesajes y rotaciones conversando con AgroBot (requiere conexión).',
    color: '#67e8f9',
  },
];

export default function LandingPage() {
  const [periodicidad, setPeriodicidad] = useState<Periodicidad>('anual');
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // SEO: Actualiza el título y la meta description al entrar a la landing
  // e inyecta los JSON-LD adicionales (FAQ y SoftwareApplication) en el <head>
  useEffect(() => {
    // Título optimizado (49 caracteres - límite Bing: 65, límite Google: 60)
    document.title = 'AgroGestión — Software Ganadero con IA | Colombia';

    // Meta description optimizada (143 caracteres - límite Bing: 160, recomendado: 140-155)
    let metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', 'Software ganadero para Colombia: pesaje bovino, rotación de potreros y precios de subastas con IA. 100% sin internet. Prueba gratis.');
    }

    // Inyecta JSON-LD de FAQPage para Rich Results en Google
    const faqScript = document.createElement('script');
    faqScript.type = 'application/ld+json';
    faqScript.id = 'lp-faq-schema';
    faqScript.text = JSON.stringify(FAQ_SCHEMA);
    document.head.appendChild(faqScript);

    // Inyecta JSON-LD de SoftwareApplication con precios para Bing/Google
    const appScript = document.createElement('script');
    appScript.type = 'application/ld+json';
    appScript.id = 'lp-app-schema';
    appScript.text = JSON.stringify(APP_SCHEMA);
    document.head.appendChild(appScript);

    return () => {
      // Limpia los scripts al salir de la landing
      document.getElementById('lp-faq-schema')?.remove();
      document.getElementById('lp-app-schema')?.remove();
    };
  }, []);

  return (
    <div className="lp-root">
      {/* NAVBAR */}
      <nav className="lp-nav">
        <div className="lp-nav-inner">
          <a href="#inicio" className="lp-logo">
            <LeafIcon />
            <span>AgroGestión</span>
          </a>
          <button
            type="button"
            className="lp-hamburger"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="Menú"
            aria-expanded={menuOpen}
          >
            <span /><span /><span />
          </button>
          <div className={`lp-nav-links ${menuOpen ? 'open' : ''}`}>
            <a href="#por-que" onClick={() => setMenuOpen(false)}>Por Qué</a>
            <a href="#modulos" onClick={() => setMenuOpen(false)}>Módulos</a>
            <a href="#precios" onClick={() => setMenuOpen(false)}>Precios</a>
            <a href="#faq" onClick={() => setMenuOpen(false)}>FAQ</a>
            <a href="#contacto" onClick={() => setMenuOpen(false)}>Contacto</a>
          </div>
          <div className="lp-nav-actions">
            <Link to="/login" className="lp-btn-ghost">Iniciar Sesión</Link>
            <Link to="/login" className="lp-btn-primary">Prueba Gratis</Link>
          </div>
        </div>
      </nav>

      {/* HERO */}
      <section id="inicio" className="lp-hero">
        <div className="lp-hero-bg-glow" />
        <div className="lp-container">
          <div className="lp-hero-inner">
            <div className="lp-hero-text">
              <div className="lp-hero-tag">Colombia · Ceba, Levante y Ganado al Partir</div>
              <h1 className="lp-hero-title">
                De la Libreta de Bolsillo al{' '}
                <span className="lp-text-green">Control Real de Kilos y Potreros</span>
              </h1>
              <p className="lp-hero-desc">
                Si ese cuaderno se moja en un aguacero, se extravía en el corral o cambia el
                encargado, ¿dónde queda el historial de su inversión? AgroGestión blinda cada
                pesaje, rotación de potrero, lluvia y liquidación de lote como un activo digital
                permanente. <strong>Pesaje y campo sin internet en el corral.</strong>
              </p>
              <div className="lp-hero-cta">
                <Link to="/login" className="lp-btn-primary lp-btn-lg">
                  Empezar Prueba Gratis - Hasta 40 Animales
                </Link>
                <a
                  href={`https://wa.me/${WA_NUMBER}?text=${encodeURIComponent('Hola, quiero conocer más sobre AgroGestión para mi finca.')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="lp-btn-ghost lp-btn-lg"
                >
                  <WhatsAppIcon /> Hablar con un Asesor
                </a>
              </div>
              <div className="lp-hero-pills">
                <span>Pesaje Offline en Corral</span>
                <span>Semáforo GDP y UGG/ha</span>
                <span>Mapas KMZ y Mermas</span>
                <span>Liquidación al Partir PDF</span>
              </div>
            </div>

            <div className="lp-hero-visual">
              <img
                src="/hero-visual.jpg"
                alt="De la libreta del mayordomo al tablero digital de AgroGestión — pesaje bovino GDP, rotación de potreros y liquidación de lotes"
                className="lp-hero-img"
                width="600"
                height="450"
                loading="eager"
              />
            </div>
          </div>
        </div>
      </section>

      {/* MANIFIESTO */}
      <section id="por-que" className="lp-section lp-manifesto">
        <div className="lp-container">
          <div className="lp-manifesto-quote">
            <div className="lp-quote-marks">"</div>
            <blockquote>
              El ganado se cuida en el potrero, pero la ganancia se defiende en los datos.
            </blockquote>
            <cite>Principio Gerencial AgroGestión</cite>
          </div>

          <div className="lp-principles-grid">
            <div className="lp-principle-card">
              <div className="lp-principle-num green">01</div>
              <h3>Blindar y Centralizar la Información</h3>
              <p>
                Cada kilo pesado en la báscula, cada milímetro de lluvia registrado y cada
                rotación de potrero deja de ser un apunte suelto para convertirse en un{' '}
                <strong>activo digital permanente</strong>, seguro y accesible desde el celular
                o computador, con registro offline en el corral.
              </p>
              <div className="lp-principle-chips">
                <span>Offline en Corral</span>
                <span>PWA Instalable</span>
                <span>Cero Pérdida de Datos</span>
              </div>
            </div>
            <div className="lp-principle-card">
              <div className="lp-principle-num gold">02</div>
              <h3>Transformar Datos en Kilos y Cuentas Claras</h3>
              <p>
                Una báscula no sirve solo para saber cuánto pesa un lote hoy. Sirve para ver
                qué animales superan su <strong>punto de equilibrio mensual en kilos</strong>, qué
                potreros sostienen la carga (UGG/ha) y liquidar mermas o ventas al partir sin enredos.
              </p>
              <div className="lp-principle-chips">
                <span>Semáforo GDP</span>
                <span>Carga Animal UGG/ha</span>
                <span>Actas al Partir PDF</span>
              </div>
            </div>
          </div>

          <div className="lp-compare-table">
            <div className="lp-compare-col traditional">
              <h4>Finca Tradicional</h4>
              <ul>
                <li>Historial en libreta de papel — se moja, se pierde</li>
                <li>Si el mayordomo se va, se va la información</li>
                <li>Decisiones al ojo sin datos de GDP por animal</li>
                <li>Animales quedados comiendo pasto sin detectar</li>
                <li>Cuentas de mermas y ganado al partir enredadas</li>
                <li>Sin saber qué potrero está siendo sobreexplotado</li>
              </ul>
            </div>
            <div className="lp-compare-vs">VS</div>
            <div className="lp-compare-col modern">
              <h4>Empresa Ganadera AgroGestión</h4>
              <ul>
                <li>Datos en la nube, permanentes y exportables a Excel</li>
                <li>Información de la finca no depende de ninguna persona</li>
                <li>Semáforo GDP: cada animal rinde o se descarta</li>
                <li>Punto de equilibrio en kilos y alertas automáticas</li>
                <li>Compras con cálculo de merma y actas PDF al partir</li>
                <li>Mapa KMZ de potreros con días de ocupación y UGG/ha</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* MODULOS */}
      <section id="modulos" className="lp-section">
        <div className="lp-container">
          <div className="lp-section-header">
            <span className="lp-section-tag">Módulos del Sistema</span>
            <h2>Todo lo que su finca de ceba, levante o cría necesita</h2>
            <p>Seis módulos integrados, diseñados desde el corral para el ganadero colombiano.</p>
          </div>
          <div className="lp-modules-grid">
            {modulos.map((mod, i) => (
              <div key={i} className="lp-module-card" style={{ '--mod-color': mod.color } as React.CSSProperties}>
                <h3>{mod.titulo}</h3>
                <p>{mod.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* PRECIOS */}
      <section id="precios" className="lp-section lp-pricing-section">
        <div className="lp-container">
          <div className="lp-section-header">
            <span className="lp-section-tag">Planes y Precios</span>
            <h2>Transparente desde el primer día</h2>
            <p>Sin letra pequeña. Sin cobros ocultos. Empieza gratis hasta con 40 animales activos.</p>
          </div>

          <div className="lp-periodo-wrapper">
            <div className="lp-periodo-pills">
              {(['semestral', 'anual'] as Periodicidad[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`lp-periodo-btn ${periodicidad === p ? 'active' : ''}`}
                  onClick={() => setPeriodicidad(p)}
                >
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                  {p === 'anual' && <span className="lp-periodo-badge anual">Mejor precio</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="lp-planes-grid">
            {planes.map((plan) => {
              const pricing = pricingData[plan.id][periodicidad];
              const isDemo = plan.id === 'demo';
              const msg = isDemo
                ? `Hola, quiero crear mi cuenta gratuita en AgroGestion.\nPlan: ${plan.nombre}`
                : `Hola, quiero el ${plan.nombre} en AgroGestion.\nPeriodicidad: ${periodicidad.charAt(0).toUpperCase() + periodicidad.slice(1)}`;
              const waLink = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(msg)}`;

              return (
                <div
                  key={plan.id}
                  className={`lp-plan-card ${plan.popular ? 'popular' : ''}`}
                  style={{ background: plan.bg, border: `1.5px solid ${plan.popular ? plan.color : plan.border}` }}
                >
                  {plan.popular && <div className="lp-plan-popular-tag">Más Popular</div>}
                  <div className="lp-plan-top">
                    <h3 className="lp-plan-name" style={{ color: plan.color }}>{plan.nombre}</h3>
                    <span className="lp-plan-badge" style={{ borderColor: plan.border, color: plan.color }}>{plan.badge}</span>
                  </div>
                  <div className="lp-plan-pricing">
                    <div className="lp-plan-price">{pricing.precio}</div>
                    <div className="lp-plan-subprice">{pricing.subprecio}</div>
                    {pricing.ahorroTag && <div className="lp-plan-ahorro">{pricing.ahorroTag}</div>}
                    <div className="lp-plan-limit" style={{ color: plan.color }}>
                      {plan.limite}
                    </div>
                  </div>
                  <ul className="lp-feature-list">
                    {plan.caracteristicas.map((c, i) => (
                      <li key={i}>
                        <CheckIcon color={plan.color} />
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                  <a
                    href={waLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lp-plan-btn"
                    style={{
                      background: isDemo
                        ? 'linear-gradient(135deg, #ffb74d, #f59e0b)'
                        : plan.popular
                          ? `linear-gradient(135deg, ${plan.color}, #0ea5e9)`
                          : `linear-gradient(135deg, ${plan.color}, #7c3aed)`,
                    }}
                  >
                    <WhatsAppIcon />
                    <span>{isDemo ? 'Crear Cuenta Gratis' : `Quiero el ${plan.nombre}`}</span>
                  </a>
                </div>
              );
            })}
          </div>

          <div className="lp-activacion-card">
            <h3>¿Cómo activar mi plan?</h3>
            <p>Gestionamos la activación mediante <strong>transferencia bancaria directa</strong>.</p>
            <div className="lp-steps-grid">
              <div className="lp-step">
                <div className="lp-step-num">1</div>
                <div className="lp-step-title">Selecciona tu plan</div>
                <div className="lp-step-desc">Plan Finca (500 animales) o Hacienda (Ilimitado), en modalidad semestral o anual.</div>
              </div>
              <div className="lp-step">
                <div className="lp-step-num">2</div>
                <div className="lp-step-title">Realiza la transferencia</div>
                <div className="lp-step-desc">Te compartimos las cuentas bancarias autorizadas por WhatsApp al momento.</div>
              </div>
              <div className="lp-step">
                <div className="lp-step-num">3</div>
                <div className="lp-step-title">Envía el comprobante</div>
                <div className="lp-step-desc">Envía el soporte por WhatsApp con el nombre de tu organización y tu plan se activa el mismo día.</div>
              </div>
            </div>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: '14px', marginBottom: '18px', lineHeight: 1.5 }}>
              <strong>Nota sobre carga de información:</strong> la licencia te permite cargar tu inventario directamente en la app. Si requieres servicio de migración histórica (pesajes, compras o limpieza de datos), se cotiza aparte a partir de los archivos de Excel o libretas que nos entregues; no incluye pesaje ni levantamiento en campo.
            </p>
            <a
              href={`https://wa.me/${WA_NUMBER}?text=${encodeURIComponent('Hola, quiero activar mi plan en AgroGestión. ¿Me puede indicar las cuentas para el pago?')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="lp-btn-primary lp-btn-lg lp-activacion-btn"
            >
              <WhatsAppIcon /> Contactar para Activar mi Plan
            </a>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="lp-section">
        <div className="lp-container">
          <div className="lp-section-header">
            <span className="lp-section-tag">Preguntas Frecuentes</span>
            <h2>Lo que todo ganadero nos pregunta</h2>
          </div>
          <div className="lp-faq-list">
            {faqs.map((faq, i) => (
              <div key={i} className={`lp-faq-item ${openFaq === i ? 'open' : ''}`}>
                <button
                  type="button"
                  aria-expanded={openFaq === i}
                  className="lp-faq-question"
                  onClick={() => setOpenFaq(openFaq === i ? null : i)}
                >
                  <span>{faq.q}</span>
                  <span className="lp-faq-arrow" aria-hidden="true">{openFaq === i ? '▲' : '▼'}</span>
                </button>
                {openFaq === i && (
                  <div className="lp-faq-answer"><p>{faq.a}</p></div>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CONTACTO */}
      <section id="contacto" className="lp-section lp-contact">
        <div className="lp-container">
          <div className="lp-contact-inner">
            <div className="lp-contact-text">
              <h2>¿Tiene preguntas? Estamos en el campo con usted.</h2>
              <p>Contáctenos directamente, sin formularios ni filas de espera.</p>
              <div className="lp-contact-links">
                <a
                  href={`https://wa.me/${WA_NUMBER}?text=${encodeURIComponent('Hola, quiero información sobre AgroGestión.')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="lp-contact-item whatsapp"
                >
                  <WhatsAppIcon />
                  <div>
                    <strong>WhatsApp Comercial</strong>
                    <span>@fedejaramilloo</span>
                  </div>
                </a>
                <a href="mailto:soporte@appagrogestion.com" className="lp-contact-item email">
                  <span className="lp-email-icon" aria-hidden="true">✉️</span>
                  <div>
                    <strong>Correo de Soporte</strong>
                    <span>soporte@appagrogestion.com</span>
                  </div>
                </a>
              </div>
            </div>
            <div className="lp-contact-cta">
              <Link to="/login" className="lp-btn-primary lp-btn-xl">
                Crear Cuenta Gratis
              </Link>
              <span className="lp-contact-note">Sin tarjeta de crédito - Hasta 40 animales - Siempre gratis</span>
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="lp-footer">
        <div className="lp-container">
          <div className="lp-footer-inner">
            <div className="lp-footer-brand">
              <LeafIcon />
              <span>AgroGestión</span>
            </div>
            <p className="lp-footer-tagline">
              Software ganadero para Colombia — ceba, levante, potreros y ganado al partir desde el corral.
            </p>
            <div className="lp-footer-links">
              <a href="#inicio">Inicio</a>
              <a href="#modulos">Módulos</a>
              <a href="#precios">Precios</a>
              <a href="#faq">FAQ</a>
              <a href="mailto:soporte@appagrogestion.com">soporte@appagrogestion.com</a>
              <Link to="/login">Iniciar Sesión</Link>
            </div>
            <p className="lp-footer-copy">
              {new Date().getFullYear()} AgroGestión - Colombia - Todos los derechos reservados.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
