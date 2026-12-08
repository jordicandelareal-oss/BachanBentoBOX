import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import AIActionSheet from '../components/Nana/AIActionSheet';
import './Home.css';
import { CookingPot, Carrot, Sparkles, ShoppingBag, TrendingUp, Settings, Users, Palette, Truck, UtensilsCrossed } from 'lucide-react';

// ─── Iconos ──────────────────────────────────────────────────────────────────
const ChefIcon        = () => <CookingPot size={42} strokeWidth={1.2} />;
const IngredientsIcon = () => <Carrot     size={42} strokeWidth={1.2} />;
const SparkleAIIcon   = () => <Sparkles   size={24} color="var(--color-accent)" strokeWidth={1.5} />;

const ArrowIcon = () => (
  <svg className="arrow-icon" width="16" height="16" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m9 18 6-6-6-6" />
  </svg>
);

// ─── Menú principal ───────────────────────────────────────────────────────────
const MENU_ITEMS = [
  { id: 'pos',          title: 'TPV / Caja',        desc: 'Cobro rápido y gestión de pedidos',          icon: <ShoppingBag    size={42} strokeWidth={1.2} />, path: '/pos' },
  { id: 'customers',    title: 'Ficha de Clientes', desc: 'Consumo, favoritos, cumpleaños y ofertas',   icon: <Users          size={42} strokeWidth={1.2} />, path: '/customers' },
  { id: 'flyers',       title: 'Flyers & Menús',    desc: 'Publicidad visual y menú semanal WhatsApp',  icon: <Palette        size={42} strokeWidth={1.2} />, path: '/flyers' },
  { id: 'operations',   title: 'Operaciones',       desc: 'Compras, Stock y Facturas',                  icon: <TrendingUp     size={42} strokeWidth={1.2} />, path: '/operations' },
  { id: 'analytics',      title: 'Analítica',       desc: 'Dashboard y análisis histórico',             icon: <TrendingUp      size={42} strokeWidth={1.2} />, path: '/analytics' },
  { id: 'bento-teishoku', title: 'Bento&Teishoku',  desc: 'Ensamblaje de bentos, teishoku y carta TPV', icon: <UtensilsCrossed size={42} strokeWidth={1.2} />, path: '/bento-teishoku' },
  { id: 'preparations',   title: 'Elaboraciones',   desc: 'Mise en place, recetas base y escandallos',  icon: <ChefIcon />,                                    path: '/preparations' },
  { id: 'ingredients',  title: 'Insumos',            desc: 'Control de stock y precios de mercado',      icon: <IngredientsIcon />,                            path: '/ingredients' },
  { id: 'providers',    title: 'Proveedores',        desc: 'Gestión de contactos y pedidos mínimos',     icon: <Truck          size={42} strokeWidth={1.2} />, path: '/providers' },
  { id: 'settings',     title: 'Ajustes',            desc: 'Configuración general del sistema',          icon: <Settings       size={42} strokeWidth={1.2} />, path: '/settings' },
];

// ─────────────────────────────────────────────────────────────────────────────
export default function Home() {
  const navigate = useNavigate();
  const { openNana } = useOutletContext();
  const [isActionSheetOpen, setIsActionSheetOpen] = useState(false);

  return (
    <div className="home-root">

      {/* ── HEADER: Logo ──────────────────────────────────────────────────── */}
      <header className="header-navy">
        <div className="seal-logo-wrapper">
          <img src="/logo-bachan.png" alt="BaChan BentoBox" className="seal-logo-crema" />
        </div>
      </header>

      {/* ── BODY: Dashboard de tarjetas ───────────────────────────────────── */}
      <main className="body-paper">
        <div className="home-menu-container">
          {MENU_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => navigate(item.path)}
              className="home-menu-card"
            >
              <div className="menu-card-icon">{item.icon}</div>
              <div className="menu-card-text">
                <h3 className="menu-card-title">{item.title}</h3>
                <p  className="menu-card-desc">{item.desc}</p>
              </div>
              <ArrowIcon />
            </button>
          ))}
        </div>

        {/* ── FOOTER: Nana IA ───────────────────────────────────────────────── */}
        <footer className="home-footer-master">
          <button className="master-ai-pill" onClick={() => setIsActionSheetOpen(true)}>
            <SparkleAIIcon />
            <span>NANA IA</span>
          </button>
        </footer>
      </main>

      <AIActionSheet
        isOpen={isActionSheetOpen}
        onClose={() => setIsActionSheetOpen(false)}
        onSelectOption={(mode) => openNana(mode === 'vision')}
      />
    </div>
  );
}
