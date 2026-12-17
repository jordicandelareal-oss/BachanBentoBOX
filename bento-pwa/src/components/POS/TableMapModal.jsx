import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Users,
  Clock,
  Zap,
  Utensils,
  Sun,
  Coffee,
  ShoppingBag,
  WifiOff,
  CheckCircle2,
  Calendar,
  LayoutGrid,
  Map as MapIcon,
} from 'lucide-react';
import { TABLE_ZONES } from '../../hooks/useRestaurantTables';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useLanguage } from '../../i18n/LanguageContext';
import RestaurantFloorPlan from './RestaurantFloorPlan';
import './TableMapModal.css';

const ZONE_META = {
  interior: { label: 'Interior', icon: Utensils },
  terrace: { label: 'Terraza', icon: Sun },
  bar: { label: 'Barra', icon: Coffee },
};

function formatElapsed(iso) {
  if (!iso) return 'Recién abierta';
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'Hace <1 min';
  if (mins < 60) return `Hace ${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return `Hace ${h}h ${rem}m`;
}

export default function TableMapModal({
  isOpen,
  onClose,
  tables = [],
  openOrders = [],
  activeOrderId = null,
  activeTableRefId = null,
  upcomingSoonByTableId = null,
  todayConfirmedCount = 0,
  onOpenReservations = null,
  onSelectFreeTable,
  onSelectOpenOrder,
  onSelectQuickBar,
}) {
  const { t, isJa } = useLanguage();
  const { settings } = useAppSettings();
  const floorplanLayout = settings?.business_config?.floorplanLayout;
  const getZoneLabel = (zoneId, fallback) => {
    if (zoneId === 'interior') return t('tables.interior');
    if (zoneId === 'terrace') return t('tables.terrace');
    if (zoneId === 'bar') return t('tables.bar');
    return fallback || zoneId;
  };
  const [zoneFilter, setZoneFilter] = useState('all');
  const [viewMode, setViewMode] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768 ? 'plan' : 'list'
  );
  const [openingTable, setOpeningTable] = useState(null);
  const [dinersDraft, setDinersDraft] = useState(2);
  const planBodyRef = useRef(null);
  const [planFitSize, setPlanFitSize] = useState(null);

  useEffect(() => {
    if (!isOpen || viewMode !== 'plan') return undefined;
    const el = planBodyRef.current;
    if (!el) return undefined;

    const targetW = Number(floorplanLayout?.canvasWidth || 680);
    const targetH = Number(floorplanLayout?.canvasHeight || 900);
    const ratio = targetW / targetH;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const availW = Math.max(240, rect.width - 32);
      // Reserve ~44px for the bottom legend bar + gap
      const availH = Math.max(320, rect.height - 56);
      let fitW = availW;
      let fitH = fitW / ratio;
      if (fitH > availH) {
        fitH = availH;
        fitW = fitH * ratio;
      }
      setPlanFitSize({ width: Math.floor(fitW), height: Math.floor(fitH) });
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isOpen, viewMode, floorplanLayout?.canvasWidth, floorplanLayout?.canvasHeight]);

  // Mapa rápido table_ref_id -> cuenta abierta
  const openOrderByTableId = useMemo(() => {
    const map = new Map();
    for (const o of openOrders) {
      if (o.table_ref_id) {
        map.set(o.table_ref_id, o);
      }
    }
    return map;
  }, [openOrders]);

  // Cuentas abiertas sin mesa física (Take-Away, Delivery o cuentas legacy)
  const unlinkedOpenOrders = useMemo(
    () => openOrders.filter((o) => !o.table_ref_id || !tables.some((t) => t.id === o.table_ref_id)),
    [openOrders, tables]
  );

  const stats = useMemo(() => {
    let occupied = 0;
    let totalAmount = 0;
    let totalDiners = 0;
    for (const o of openOrders) {
      totalAmount += Number(o.total || 0);
      totalDiners += Number(o.diners_count || 1);
    }
    for (const t of tables) {
      if (openOrderByTableId.has(t.id)) occupied += 1;
    }
    return {
      occupied,
      totalTables: tables.length,
      totalAmount,
      totalDiners,
      openCount: openOrders.length,
    };
  }, [tables, openOrders, openOrderByTableId]);

  if (!isOpen) return null;

  const zonesToRender = zoneFilter === 'all'
    ? TABLE_ZONES
    : TABLE_ZONES.filter((z) => z.id === zoneFilter);

  const handleCardClick = (table) => {
    const existing = openOrderByTableId.get(table.id);
    if (existing) {
      onSelectOpenOrder(existing, table);
      onClose();
      return;
    }
    const defaultDiners = Math.min(Math.max(1, Number(table.seats) || 2), 4);
    onSelectFreeTable(table, defaultDiners);
    onClose();
  };

  const handleConfirmOpenTable = () => {
    if (!openingTable) return;
    onSelectFreeTable(openingTable, Math.max(1, Number(dinersDraft) || 1));
    setOpeningTable(null);
    onClose();
  };

  return (
    <div className="tmap-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="Plano de Mesas">
      <div className="tmap-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="tmap-header">
          <div>
            <h2 className="tmap-title">{t('tables.title')}</h2>
            <p className="tmap-subtitle">
              {stats.occupied} / {stats.totalTables} {isJa ? '席利用中' : 'mesas ocupadas'} · {stats.totalDiners} {isJa ? '名' : 'comensales'} ·{' '}
              <strong>{stats.totalAmount.toFixed(2).replace('.', ',')} € {isJa ? '会計前合計' : 'en vivo'}</strong>
            </p>
          </div>
          <div className="tmap-header-actions">
            <button
              type="button"
              className="tmap-quick-bar-btn hidden md:inline-flex"
              style={{ background: '#f1f5f9', color: '#0f172a', border: '1px solid #cbd5e1' }}
              onClick={() => setViewMode((m) => (m === 'plan' ? 'list' : 'plan'))}
              title={viewMode === 'plan' ? 'Cambiar a vista lista' : 'Cambiar a plano visual'}
            >
              {viewMode === 'plan' ? <LayoutGrid size={15} /> : <MapIcon size={15} />}
              <span>{viewMode === 'plan' ? 'Vista Lista' : 'Plano Visual'}</span>
            </button>
            {typeof onOpenReservations === 'function' && (
              <button
                type="button"
                className="tmap-quick-bar-btn"
                style={{ background: '#fef3c7', color: '#92400e', border: '1px solid #fcd34d' }}
                onClick={() => {
                  onClose();
                  onOpenReservations();
                }}
              >
                <Calendar size={15} />
                <span>{t('pos.reservations')}{todayConfirmedCount > 0 ? ` (${todayConfirmedCount})` : ''}</span>
              </button>
            )}
            <button
              type="button"
              className="tmap-quick-bar-btn"
              onClick={() => {
                onSelectQuickBar();
                onClose();
              }}
            >
              <Zap size={16} />
              <span>{t('tables.quickBarBtn')}</span>
            </button>
            <button type="button" className="tmap-close-btn" onClick={onClose} aria-label={t('common.close')}>
              <X size={20} />
            </button>
          </div>
        </header>

        {/* Filtros de zona */}
        <div className="tmap-zone-tabs">
          <button
            type="button"
            className={`tmap-zone-pill ${zoneFilter === 'all' ? 'active' : ''}`}
            onClick={() => setZoneFilter('all')}
          >
            {t('common.allF')} ({tables.length})
          </button>
          {TABLE_ZONES.map((z) => {
            const count = tables.filter((tItem) => tItem.zone === z.id).length;
            if (count === 0) return null;
            const occ = tables.filter((tItem) => tItem.zone === z.id && openOrderByTableId.has(tItem.id)).length;
            return (
              <button
                key={z.id}
                type="button"
                className={`tmap-zone-pill ${zoneFilter === z.id ? 'active' : ''}`}
                onClick={() => setZoneFilter(z.id)}
              >
                {getZoneLabel(z.id, z.label)} ({occ}/{count})
              </button>
            );
          })}
        </div>

        {/* Selector rápido de comensales al abrir mesa libre */}
        {openingTable && (() => {
          const soonResv = upcomingSoonByTableId?.get?.(openingTable.id) || null;
          const resvTimeStr = soonResv
            ? new Date(soonResv.reserved_at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
            : '';
          return (
            <div className="tmap-diners-bar">
              <div className="tmap-diners-info">
                <strong>Abrir {openingTable.label}</strong>
                <span>Selecciona el nº de comensales:</span>
                {soonResv && (
                  <span style={{ display: 'block', marginTop: '4px', color: '#b45309', fontWeight: 800, fontSize: '0.78rem' }}>
                    ⚠️ Atención: reserva confirmada a las {resvTimeStr} ({soonResv.customer_name} · {soonResv.diners_count} pax).
                  </span>
                )}
              </div>
              <div className="tmap-diners-pills">
                {[1, 2, 3, 4, 5, 6, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`tmap-diner-btn ${dinersDraft === n ? 'active' : ''}`}
                    onClick={() => setDinersDraft(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div className="tmap-diners-confirm">
                <button type="button" className="tmap-btn-secondary" onClick={() => setOpeningTable(null)}>
                  Cancelar
                </button>
                <button type="button" className="tmap-btn-primary" onClick={handleConfirmOpenTable}>
                  <CheckCircle2 size={16} /> Abrir {openingTable.label} ({dinersDraft} pax)
                </button>
              </div>
            </div>
          );
        })()}

        <div ref={planBodyRef} className={viewMode === 'plan' ? 'tmap-body tmap-body--plan' : 'tmap-body'}>
          {viewMode === 'plan' ? (
            <RestaurantFloorPlan
              tables={zoneFilter === 'all' ? tables : tables.filter((tItem) => tItem.zone === zoneFilter)}
              layout={floorplanLayout}
              forcedSize={planFitSize}
              editable={false}
              activeTableCode={
                tables.find((tItem) => tItem.id === activeTableRefId)?.code || null
              }
              onSelectTable={handleCardClick}
              getTableMeta={(table) => {
                const order = openOrderByTableId.get(table.id);
                const soonResv = upcomingSoonByTableId?.get?.(table.id) || null;
                const nextReservationLabel = soonResv
                  ? `${new Date(soonResv.reserved_at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} · ${soonResv.diners_count}p`
                  : null;
                if (!order) {
                  return { isOccupied: false, nextReservationLabel };
                }
                const mins = Math.max(0, Math.floor((Date.now() - new Date(order.opened_at || order.created_at).getTime()) / 60000));
                const elapsedLabel = mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${mins % 60}m`;
                return {
                  isOccupied: true,
                  total: Number(order.total || 0),
                  guests: Number(order.diners_count || 1),
                  elapsedLabel,
                  nextReservationLabel,
                };
              }}
            />
          ) : (
            <>
          {zonesToRender.map((z) => {
            const zoneTables = tables.filter((t) => t.zone === z.id);
            if (zoneTables.length === 0) return null;
            const ZoneIcon = ZONE_META[z.id]?.icon || Utensils;
            return (
              <section key={z.id} className="tmap-zone-section">
                <h3 className="tmap-zone-heading">
                  <ZoneIcon size={15} />
                  <span>{z.label}</span>
                </h3>
                <div className="tmap-grid">
                  {zoneTables.map((table) => {
                    const order = openOrderByTableId.get(table.id);
                    const isOccupied = Boolean(order);
                    const isCurrent =
                      (order && order.id === activeOrderId) ||
                      (!order && table.id === activeTableRefId);

                    return (
                      <button
                        key={table.id}
                        type="button"
                        onClick={() => handleCardClick(table)}
                        className={`tmap-card ${isOccupied ? 'is-occupied' : 'is-free'} ${isCurrent ? 'is-current' : ''}`}
                      >
                        <div className="tmap-card-top">
                          <span className="tmap-code">{table.code}</span>
                          <span className={`tmap-status-pill ${isOccupied ? 'is-occupied' : 'is-free'}`}>
                            {isOccupied ? 'OCUPADA' : 'LIBRE'}
                          </span>
                        </div>
                        <div className="tmap-label">{table.label}</div>

                        {isOccupied ? (
                          <div className="tmap-order-meta">
                            <div className="tmap-amount">
                              {Number(order.total || 0).toFixed(2).replace('.', ',')} €
                            </div>
                            <div className="tmap-meta-row">
                              <span>
                                <Users size={12} /> {order.diners_count || 1} pax
                              </span>
                              <span>
                                <Clock size={12} /> {formatElapsed(order.last_round_at || order.opened_at || order.created_at)}
                              </span>
                            </div>
                            {order.staff_name && (
                              <div className="tmap-staff-note">Atiende: {order.staff_name}</div>
                            )}
                            {order._offlinePending && (
                              <div className="tmap-offline-chip">
                                <WifiOff size={11} /> Pendiente sync
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="tmap-free-meta" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span>
                              <Users size={12} /> {table.seats} plazas · Toca para abrir
                            </span>
                            {(() => {
                              const soonResv = upcomingSoonByTableId?.get?.(table.id);
                              if (!soonResv) return null;
                              const timeStr = new Date(soonResv.reserved_at).toLocaleTimeString('es-ES', {
                                hour: '2-digit',
                                minute: '2-digit',
                              });
                              return (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    background: '#fef3c7',
                                    color: '#92400e',
                                    border: '1px solid #fcd34d',
                                    borderRadius: '8px',
                                    padding: '3px 7px',
                                    fontSize: '0.7rem',
                                    fontWeight: 800,
                                  }}
                                >
                                  🕒 Reserva {timeStr} · {soonResv.diners_count} pax
                                </span>
                              );
                            })()}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {unlinkedOpenOrders.length > 0 && (
            <section className="tmap-zone-section">
              <h3 className="tmap-zone-heading">
                <ShoppingBag size={15} />
                <span>Take-Away / Delivery / Otras cuentas abiertas ({unlinkedOpenOrders.length})</span>
              </h3>
              <div className="tmap-grid">
                {unlinkedOpenOrders.map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => {
                      onSelectOpenOrder(order, null);
                      onClose();
                    }}
                    className={`tmap-card is-occupied ${order.id === activeOrderId ? 'is-current' : ''}`}
                  >
                    <div className="tmap-card-top">
                      <span className="tmap-code">{order.order_ref || order.table_id || 'CTA'}</span>
                      <span className="tmap-status-pill is-occupied">ABIERTA</span>
                    </div>
                    <div className="tmap-label">{order.customer_name || 'Sin nombre'}</div>
                    <div className="tmap-order-meta">
                      <div className="tmap-amount">
                        {Number(order.total || 0).toFixed(2).replace('.', ',')} €
                      </div>
                      <div className="tmap-meta-row">
                        <span>{order.table_id || order.channel}</span>
                        <span>
                          <Clock size={12} /> {formatElapsed(order.last_round_at || order.created_at)}
                        </span>
                      </div>
                      {order._offlinePending && (
                        <div className="tmap-offline-chip">
                          <WifiOff size={11} /> Pendiente sync
                        </div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
