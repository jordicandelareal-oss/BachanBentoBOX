import React, { useState, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Package,
  Carrot,
  ClipboardList,
  ShoppingCart,
  Calculator,
  Clock,
  FileText,
} from 'lucide-react';
import Ingredients from './Ingredients';
import Operations from './Operations';
import SupplierOrderModal from '../components/Warehouse/SupplierOrderModal';
import ScanDeliveryNoteModal from '../components/Warehouse/ScanDeliveryNoteModal';
import { useIngredients } from '../hooks/useIngredients';
import { useProviders } from '../hooks/useProviders';
import { useAppSettings } from '../hooks/useAppSettings';
import { useStaffSession } from '../hooks/useStaffSession';
import { canUseNana } from '../lib/staffPermissions';
import { useLanguage } from '../i18n/LanguageContext';
import '../styles/UnifiedHub.css';

const formatMrpTimestamp = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function Warehouse() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { ingredients, updateIngredient, fetchIngredients } = useIngredients();
  const { providers } = useProviders();
  const { mrpStockConfig } = useAppSettings();
  const { activeStaff, permissions } = useStaffSession();
  const { t, isJa } = useLanguage();

  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [scanNoteOpen, setScanNoteOpen] = useState(false);
  const nanaAllowed = canUseNana(activeStaff);

  const canSeeCatalog = Boolean(permissions?.warehouse_tabs?.catalog);
  const canSeeStock = Boolean(permissions?.warehouse_tabs?.stock);
  const canCreateOrders = Boolean(permissions?.can_create_supplier_orders);
  const canSeeMrp = Boolean(permissions?.analytics_tabs?.mrp);

  const tabParam = searchParams.get('tab');
  const activeTab =
    tabParam === 'stock'
      ? canSeeStock ? 'stock' : 'catalog'
      : tabParam === 'catalog'
      ? canSeeCatalog ? 'catalog' : 'stock'
      : canSeeCatalog ? 'catalog' : 'stock';

  const setTab = (nextTab) => {
    setSearchParams({ tab: nextTab }, { replace: true });
  };

  const lowStockCount = useMemo(() => {
    return (ingredients || []).filter((ing) => {
      const minStock = Number(ing.min_stock || 0);
      const stock = Number(ing.stock || 0);
      return minStock > 0 && stock <= minStock;
    }).length;
  }, [ingredients]);

  const lastMrpTime = formatMrpTimestamp(mrpStockConfig?.lastAppliedAt);
  const lastMrpCount = mrpStockConfig?.lastUpdatedCount;

  return (
    <div className="page-container fade-in hub-page">
      {/* Cabecera unificada de Almacén */}
      <header className="hub-header">
        <div className="hub-title-wrap">
          <div className="hub-title-icon">
            <Package size={24} />
          </div>
          <div>
            <h1 className="hub-title">{t('warehouse.title')}</h1>
            <p className="hub-subtitle">
              {isJa
                ? '食材カタログ・仕入単価・在庫数コントロール・仕入先発注管理'
                : 'Catálogo de insumos, precios de compra, control de stock y pedidos a proveedores'}
            </p>
          </div>
        </div>

        <div className="hub-actions">
          {nanaAllowed && (
            <button
              type="button"
              className="hub-btn-order"
              style={{ background: '#0f172a', borderColor: '#38bdf8', color: '#f8fafc' }}
              onClick={() => setScanNoteOpen(true)}
            >
              <FileText size={17} color="#38bdf8" />
              <span>{t('nana.scanDeliveryNote')}</span>
            </button>
          )}

          {canCreateOrders && (
            <button
              type="button"
              className="hub-btn-order"
              onClick={() => setOrderModalOpen(true)}
            >
              <ShoppingCart size={17} />
              <span>{t('warehouse.supplierOrder')}</span>
              <span className={`hub-btn-order-badge ${lowStockCount === 0 ? 'is-zero' : ''}`}>
                {lowStockCount}
              </span>
            </button>
          )}

          {canSeeMrp && (
            <div className="hub-action-stack">
              <button
                type="button"
                className="hub-btn-mrp"
                onClick={() => navigate('/analytics?tab=mrp')}
              >
                <Calculator size={17} />
                <span>{t('warehouse.calcMrp')}</span>
              </button>
              <span className="hub-mrp-meta">
                <Clock size={12} />
                {lastMrpTime
                  ? `${t('warehouse.lastMrp')}: ${lastMrpTime}${
                      lastMrpCount !== null && lastMrpCount !== undefined
                        ? ` · ${lastMrpCount} ${isJa ? '品目' : 'insumos'}`
                        : ''
                    }`
                  : t('warehouse.noMrpYet')}
              </span>
            </div>
          )}
        </div>
      </header>

      {/* Pestañas superiores */}
      <div className="hub-tabs-bar" role="tablist" aria-label={t('warehouse.title')}>
        {canSeeCatalog && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'catalog'}
            className={`hub-tab-btn ${activeTab === 'catalog' ? 'is-active' : ''}`}
            onClick={() => setTab('catalog')}
          >
            <Carrot size={17} />
            <span>{t('warehouse.tabCatalog')}</span>
            <span className="hub-tab-count">{ingredients.length}</span>
          </button>
        )}

        {canSeeStock && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'stock'}
            className={`hub-tab-btn ${activeTab === 'stock' ? 'is-active' : ''}`}
            onClick={() => setTab('stock')}
          >
            <ClipboardList size={17} />
            <span>{t('warehouse.tabStock')}</span>
            {lowStockCount > 0 && (
              <span className="hub-tab-count is-alert" title={t('warehouse.lowStockCount', { count: lowStockCount })}>
                {lowStockCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Contenido de la pestaña activa */}
      <div className="hub-embedded-body">
        {activeTab === 'catalog' ? <Ingredients embedded /> : <Operations embedded />}
      </div>

      {orderModalOpen && (
        <SupplierOrderModal
          ingredients={ingredients}
          providers={providers}
          onUpdateIngredient={updateIngredient}
          onClose={() => setOrderModalOpen(false)}
        />
      )}

      {nanaAllowed && (
        <ScanDeliveryNoteModal
          isOpen={scanNoteOpen}
          onClose={() => setScanNoteOpen(false)}
          ingredients={ingredients}
          onCompleted={() => fetchIngredients?.()}
        />
      )}
    </div>
  );
}
