import { useState, useMemo } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { useAppSettings } from '../hooks/useAppSettings';
import { useStaffSession } from '../hooks/useStaffSession';
import { canUseNana } from '../lib/staffPermissions';
import { useLanguage } from '../i18n/LanguageContext';
import AIActionSheet from '../components/Nana/AIActionSheet';
import './Home.css';
import {
  CookingPot,
  Carrot,
  Sparkles,
  ShoppingBag,
  TrendingUp,
  Settings,
  Users,
  Palette,
  Truck,
  UtensilsCrossed,
  ClipboardList,
  BarChart3,
  LayoutGrid,
  Package,
} from 'lucide-react';

const HOME_ICONS = {
  ShoppingBag: () => <ShoppingBag size={42} strokeWidth={1.2} />,
  Users: () => <Users size={42} strokeWidth={1.2} />,
  Palette: () => <Palette size={42} strokeWidth={1.2} />,
  ClipboardList: () => <ClipboardList size={42} strokeWidth={1.2} />,
  BarChart3: () => <BarChart3 size={42} strokeWidth={1.2} />,
  TrendingUp: () => <TrendingUp size={42} strokeWidth={1.2} />,
  UtensilsCrossed: () => <UtensilsCrossed size={42} strokeWidth={1.2} />,
  CookingPot: () => <CookingPot size={42} strokeWidth={1.2} />,
  Package: () => <Package size={42} strokeWidth={1.2} />,
  Carrot: () => <Carrot size={42} strokeWidth={1.2} />,
  Truck: () => <Truck size={42} strokeWidth={1.2} />,
  Settings: () => <Settings size={42} strokeWidth={1.2} />,
  LayoutGrid: () => <LayoutGrid size={42} strokeWidth={1.2} />,
};

const CUSTOM_SECTION_ICONS = {
  pos: '/assets/icons/icon-tpv.png',
  'bento-teishoku': '/assets/icons/icon-bento.png',
  bento: '/assets/icons/icon-bento.png',
  preparations: '/assets/icons/icon-elaboraciones.png',
  warehouse: '/assets/icons/icon-almacen.png',
  almacen: '/assets/icons/icon-almacen.png',
  contacts: '/assets/icons/icon-contactos.png',
  contactos: '/assets/icons/icon-contactos.png',
  flyers: '/assets/icons/icon-flyers.png',
  analytics: '/assets/icons/icon-analitica.png',
  settings: '/assets/icons/icon-ajustes.png',
};

const SparkleAIIcon = () => <Sparkles size={24} color="var(--color-accent)" strokeWidth={1.5} />;

const ArrowIcon = () => (
  <svg
    className="arrow-icon"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m9 18 6-6-6-6" />
  </svg>
);

export default function Home() {
  const navigate = useNavigate();
  const { openNana } = useOutletContext();
  const { homeMenuItems, businessConfig } = useAppSettings();
  const { activeStaff, permissions } = useStaffSession();
  const nanaAllowed = canUseNana(activeStaff);
  const { t, isJa } = useLanguage();
  const [isActionSheetOpen, setIsActionSheetOpen] = useState(false);

  const visibleHomeItems = useMemo(() => {
    if (!activeStaff) return homeMenuItems;
    return homeMenuItems.filter((item) => Boolean(permissions.sections?.[item.id]));
  }, [homeMenuItems, activeStaff, permissions]);

  return (
    <div className="home-root">
      {/* ── HEADER: Logo ──────────────────────────────────────────────────── */}
      <header className="header-navy">
        <div className="home-hero-logo-wrapper">
          <img
            src="/logo-bachan-bueno.jpeg"
            alt={businessConfig?.brandName || 'BaChan Teishoku & Izakaya'}
            className="home-hero-logo-img"
          />
        </div>
      </header>

      {/* ── BODY: Dashboard de tarjetas (orden sincronizado con Ajustes) ──── */}
      <main className="body-paper">
        <div className="home-menu-container">
          {visibleHomeItems.map((item) => {
            const IconRenderer = HOME_ICONS[item.iconName] || HOME_ICONS.LayoutGrid;
            const customIconSrc = CUSTOM_SECTION_ICONS[item.id];
            const itemDesc = isJa ? t(`home.cards.${item.id}.desc`, item.homeDesc) : item.homeDesc;
            return (
              <button
                key={item.id}
                onClick={() => navigate(item.path)}
                className="home-menu-card"
                title={itemDesc || undefined}
              >
                <div className="menu-card-icon">
                  {customIconSrc ? (
                    <img
                      src={customIconSrc}
                      alt={item.label || item.id}
                      className="home-section-custom-icon"
                      loading="eager"
                    />
                  ) : (
                    <IconRenderer />
                  )}
                </div>
                <div className="menu-card-text">
                  <h3 className="menu-card-title">
                    {isJa
                      ? t(`home.cards.${item.id}.title`, t(`nav.${item.id}`, item.homeTitle || item.label))
                      : (item.homeTitle || item.label)}
                  </h3>
                </div>
                <ArrowIcon />
              </button>
            );
          })}
        </div>

        {/* ── FOOTER: Nana IA (Solo Admin / Jefe de Cocina) ───────────────── */}
        {nanaAllowed && (
          <footer className="home-footer-master">
            <button className="master-ai-pill" onClick={() => setIsActionSheetOpen(true)}>
              <SparkleAIIcon />
              <span>{isJa ? t('home.openNana') : 'NANA IA'}</span>
            </button>
          </footer>
        )}
      </main>

      {nanaAllowed && (
        <AIActionSheet
          isOpen={isActionSheetOpen}
          onClose={() => setIsActionSheetOpen(false)}
          onSelectOption={(mode) => openNana(mode === 'vision')}
        />
      )}
    </div>
  );
}
