import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Users, Truck } from 'lucide-react';
import Providers from './Providers';
import Customers from './Customers';
import { useProviders } from '../hooks/useProviders';
import { useCustomers } from '../hooks/useCustomers';
import { useStaffSession } from '../hooks/useStaffSession';
import '../styles/UnifiedHub.css';

export default function Contacts() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { providers } = useProviders();
  const { customers } = useCustomers();
  const { permissions } = useStaffSession();

  const canSeeProviders = Boolean(permissions?.contacts_tabs?.providers);
  const canSeeCustomers = Boolean(permissions?.contacts_tabs?.customers);

  const tabParam = searchParams.get('tab');
  const activeTab =
    tabParam === 'customers'
      ? canSeeCustomers ? 'customers' : 'providers'
      : tabParam === 'providers'
      ? canSeeProviders ? 'providers' : 'customers'
      : canSeeProviders ? 'providers' : 'customers';

  const setTab = (nextTab) => {
    setSearchParams({ tab: nextTab }, { replace: true });
  };

  return (
    <div className="page-container fade-in hub-page">
      {/* Cabecera unificada de Contactos */}
      <header className="hub-header">
        <div className="hub-title-wrap">
          <div className="hub-title-icon">
            <Users size={24} />
          </div>
          <div>
            <h1 className="hub-title">Contactos</h1>
            <p className="hub-subtitle">
              Red de proveedores, tarifas y KPIs de compra junto con fichas e historial de clientes
            </p>
          </div>
        </div>
      </header>

      {/* Pestañas superiores */}
      <div className="hub-tabs-bar" role="tablist" aria-label="Secciones de Contactos">
        {canSeeProviders && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'providers'}
            className={`hub-tab-btn ${activeTab === 'providers' ? 'is-active' : ''}`}
            onClick={() => setTab('providers')}
          >
            <Truck size={17} />
            <span>Proveedores</span>
            <span className="hub-tab-count">{providers.length}</span>
          </button>
        )}

        {canSeeCustomers && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'customers'}
            className={`hub-tab-btn ${activeTab === 'customers' ? 'is-active' : ''}`}
            onClick={() => setTab('customers')}
          >
            <Users size={17} />
            <span>Clientes</span>
            <span className="hub-tab-count">{customers.length}</span>
          </button>
        )}
      </div>

      {/* Contenido de la pestaña activa */}
      <div className="hub-embedded-body">
        {activeTab === 'providers' ? <Providers embedded /> : <Customers embedded />}
      </div>
    </div>
  );
}
