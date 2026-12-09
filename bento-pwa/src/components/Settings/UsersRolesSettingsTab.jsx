import React, { useState, useEffect } from 'react';
import {
  Users,
  Shield,
  Plus,
  Edit2,
  KeyRound,
  Save,
  Loader2,
  Check,
  Lock,
  Mail,
  LogOut,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../hooks/useAuth';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useStaffSession } from '../../hooks/useStaffSession';
import {
  SECTION_LABELS,
  ACTION_PERMISSION_META,
  normalizePermissions,
} from '../../lib/staffPermissions';
import './UsersRolesSettingsTab.css';

const EMOJI_PRESETS = ['👨‍💻', '👩‍🍳', '🔥', '🔪', '🛎️', '🍱', '🧑‍🍳', '🍜', '🥢', '⭐'];
const COLOR_PRESETS = ['#0c1c2e', '#b91c1c', '#d97706', '#059669', '#2563eb', '#7c3aed', '#0f766e', '#be185d'];

export default function UsersRolesSettingsTab({ showToast }) {
  const { user, signIn, signOut } = useAuth();
  const { securityConfig, updateSetting, savingKey } = useAppSettings();
  const { activeStaff, allStaffMembers, roles, refreshStaff } = useStaffSession();

  // ── 1. Estado del formulario de operario ───────────────────────────────────
  const [editingMember, setEditingMember] = useState(null); // null | { id?, name, role_id, avatar_emoji, avatar_color, pin, is_active }
  const [savingMember, setSavingMember] = useState(false);

  // ── 2. Estado de edición de matriz de permisos por rol ─────────────────────
  const [selectedRoleId, setSelectedRoleId] = useState('head_chef');
  const [roleDraft, setRoleDraft] = useState(null);
  const [savingRole, setSavingRole] = useState(false);

  // ── 3. Estado de seguridad del dispositivo y auto-bloqueo ──────────────────
  const [secDraft, setSecDraft] = useState(securityConfig);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  useEffect(() => {
    setSecDraft(securityConfig);
  }, [securityConfig]);

  useEffect(() => {
    const found = roles.find((r) => r.id === selectedRoleId) || roles[0];
    if (found) {
      setRoleDraft({
        id: found.id,
        label: found.label,
        description: found.description || '',
        default_landing_route: found.default_landing_route || '/',
        permissions: normalizePermissions(found.permissions, found.id),
      });
    }
  }, [roles, selectedRoleId]);

  const handleOpenNewMember = () => {
    setEditingMember({
      id: null,
      name: '',
      role_id: 'waiter',
      avatar_emoji: '🍱',
      avatar_color: '#2563eb',
      pin: '',
      is_active: true,
    });
  };

  const handleOpenEditMember = (m) => {
    setEditingMember({
      id: m.id,
      name: m.name || '',
      role_id: m.role_id || 'waiter',
      avatar_emoji: m.avatar_emoji || '👤',
      avatar_color: m.avatar_color || '#0c1c2e',
      pin: '',
      is_active: m.is_active !== false,
    });
  };

  const handleSaveMember = async (e) => {
    e.preventDefault();
    if (!editingMember || !activeStaff?.id) return;
    if (!editingMember.id && !/^\d{4}$/.test(editingMember.pin)) {
      showToast('Indica un PIN inicial de 4 dígitos numéricos', 'error');
      return;
    }
    if (editingMember.pin && !/^\d{4}$/.test(editingMember.pin)) {
      showToast('El nuevo PIN debe tener exactamente 4 dígitos numéricos', 'error');
      return;
    }

    setSavingMember(true);
    try {
      const { data, error } = await supabase.rpc('admin_upsert_staff_member', {
        p_admin_staff_id: activeStaff.id,
        p_id: editingMember.id || null,
        p_name: editingMember.name,
        p_role_id: editingMember.role_id,
        p_avatar_emoji: editingMember.avatar_emoji,
        p_avatar_color: editingMember.avatar_color,
        p_pin: editingMember.pin || null,
        p_is_active: editingMember.is_active,
      });

      if (error || !data?.ok) {
        showToast(data?.error || error?.message || 'No se pudo guardar el operario', 'error');
      } else {
        await refreshStaff();
        setEditingMember(null);
        showToast(editingMember.id ? 'Operario actualizado correctamente' : 'Nuevo operario creado');
      }
    } finally {
      setSavingMember(false);
    }
  };

  const toggleRoleSection = (sectionKey) => {
    if (!roleDraft) return;
    if (roleDraft.id === 'admin' && sectionKey === 'settings') return;
    setRoleDraft((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        sections: {
          ...prev.permissions.sections,
          [sectionKey]: !prev.permissions.sections[sectionKey],
        },
      },
    }));
  };

  const toggleRoleSubTab = (groupKey, tabKey) => {
    if (!roleDraft) return;
    setRoleDraft((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [groupKey]: {
          ...prev.permissions[groupKey],
          [tabKey]: !prev.permissions[groupKey][tabKey],
        },
      },
    }));
  };

  const toggleRoleAction = (actionKey) => {
    if (!roleDraft) return;
    if (roleDraft.id === 'admin' && actionKey === 'can_manage_users_settings') return;
    setRoleDraft((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [actionKey]: !prev.permissions[actionKey],
      },
    }));
  };

  const handleSaveRole = async () => {
    if (!roleDraft || !activeStaff?.id) return;
    setSavingRole(true);
    try {
      const { data, error } = await supabase.rpc('admin_update_staff_role', {
        p_admin_staff_id: activeStaff.id,
        p_role_id: roleDraft.id,
        p_label: roleDraft.label,
        p_description: roleDraft.description,
        p_default_landing_route: roleDraft.default_landing_route,
        p_permissions: roleDraft.permissions,
      });
      if (error || !data?.ok) {
        showToast(data?.error || error?.message || 'Error guardando permisos del perfil', 'error');
      } else {
        await refreshStaff();
        showToast(`Permisos de "${roleDraft.label}" actualizados`);
      }
    } finally {
      setSavingRole(false);
    }
  };

  const handleSaveSecurity = async (e) => {
    e.preventDefault();
    const res = await updateSetting('security_config', secDraft);
    if (res.success) {
      showToast('Configuración de seguridad y auto-bloqueo guardada');
    } else {
      showToast(res.error || 'Error guardando seguridad', 'error');
    }
  };

  const handleDeviceSignIn = async (e) => {
    e.preventDefault();
    setAuthBusy(true);
    try {
      const { error } = await signIn(authEmail.trim(), authPassword);
      if (error) {
        showToast(error.message || 'Credenciales de Supabase incorrectas', 'error');
      } else {
        setAuthEmail('');
        setAuthPassword('');
        showToast('Dispositivo autorizado con Supabase Auth');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDeviceSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOut();
      showToast('Sesión Supabase Auth cerrada en este dispositivo');
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="settings-panel-stack">
      {/* ── BLOQUE 1: OPERARIOS Y PINS ──────────────────────────────────────── */}
      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>
              <Users size={18} style={{ verticalAlign: 'middle', marginRight: '8px' }} />
              Operarios y Acceso por Avatar + PIN
            </h2>
            <p>
              Crea, edita o desactiva operarios y restablece su PIN de 4 dígitos. Los PINs se cifran con bcrypt en Supabase.
            </p>
          </div>
          <button type="button" className="settings-btn-primary" onClick={handleOpenNewMember}>
            <Plus size={16} />
            <span>Nuevo Operario</span>
          </button>
        </div>

        <div className="urs-staff-grid">
          {allStaffMembers.map((m) => (
            <div key={m.id} className={`urs-staff-card ${m.is_active === false ? 'is-inactive' : ''}`}>
              <div className="urs-staff-top">
                <div className="urs-staff-avatar" style={{ background: m.avatar_color || '#0c1c2e' }}>
                  {m.avatar_emoji || '👤'}
                </div>
                <div style={{ minWidth: 0 }}>
                  <h4 className="urs-staff-name">{m.name}</h4>
                  <div className="urs-staff-role">{m.role_label}</div>
                </div>
              </div>
              <div className="urs-staff-footer">
                <span className={`urs-status-pill ${m.is_active !== false ? 'is-active' : 'is-off'}`}>
                  {m.is_active !== false ? 'Activo' : 'Desactivado'}
                </span>
                <button
                  type="button"
                  className="settings-btn-secondary"
                  style={{ padding: '6px 12px', fontSize: '0.78rem' }}
                  onClick={() => handleOpenEditMember(m)}
                >
                  <Edit2 size={13} />
                  <span>Editar / PIN</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        {editingMember && (
          <form className="urs-edit-form" onSubmit={handleSaveMember}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ color: '#0c1c2e', fontSize: '0.96rem' }}>
                {editingMember.id ? `Editando: ${editingMember.name}` : 'Nuevo Operario'}
              </strong>
              <button
                type="button"
                className="settings-btn-secondary"
                style={{ padding: '5px 8px' }}
                onClick={() => setEditingMember(null)}
              >
                <X size={15} />
              </button>
            </div>

            <div className="settings-form-grid">
              <div className="settings-field">
                <label>Nombre *</label>
                <input
                  type="text"
                  required
                  className="settings-input"
                  value={editingMember.name}
                  onChange={(e) => setEditingMember((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Ej. María, Carlos..."
                />
              </div>

              <div className="settings-field">
                <label>Perfil / Rol *</label>
                <select
                  className="settings-input"
                  value={editingMember.role_id}
                  onChange={(e) => setEditingMember((prev) => ({ ...prev, role_id: e.target.value }))}
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="settings-field">
                <label>
                  <KeyRound size={12} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                  {editingMember.id ? 'Nuevo PIN de 4 dígitos (dejar vacío para mantener)' : 'PIN inicial de 4 dígitos *'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="[0-9]{4}"
                  className="settings-input"
                  value={editingMember.pin}
                  onChange={(e) =>
                    setEditingMember((prev) => ({
                      ...prev,
                      pin: e.target.value.replace(/\D/g, '').slice(0, 4),
                    }))
                  }
                  placeholder="••••"
                />
              </div>

              <div className="settings-field">
                <label>Estado</label>
                <select
                  className="settings-input"
                  value={editingMember.is_active ? 'active' : 'inactive'}
                  onChange={(e) =>
                    setEditingMember((prev) => ({ ...prev, is_active: e.target.value === 'active' }))
                  }
                >
                  <option value="active">Activo (visible en selector PIN)</option>
                  <option value="inactive">Desactivado (sin acceso)</option>
                </select>
              </div>
            </div>

            <div>
              <label style={{ fontSize: '0.76rem', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '6px' }}>
                Icono del Avatar
              </label>
              <div className="urs-emoji-row">
                {EMOJI_PRESETS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    className={`urs-emoji-btn ${editingMember.avatar_emoji === em ? 'is-selected' : ''}`}
                    onClick={() => setEditingMember((prev) => ({ ...prev, avatar_emoji: em }))}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label style={{ fontSize: '0.76rem', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '6px' }}>
                Color del Avatar
              </label>
              <div className="urs-color-row">
                {COLOR_PRESETS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    className={`urs-color-btn ${editingMember.avatar_color === col ? 'is-selected' : ''}`}
                    style={{ background: col }}
                    onClick={() => setEditingMember((prev) => ({ ...prev, avatar_color: col }))}
                  />
                ))}
              </div>
            </div>

            <div className="settings-card-footer" style={{ paddingTop: '6px' }}>
              <button type="button" className="settings-btn-secondary" onClick={() => setEditingMember(null)}>
                Cancelar
              </button>
              <button type="submit" className="settings-btn-primary" disabled={savingMember}>
                {savingMember ? <Loader2 size={15} className="settings-spin" /> : <Save size={15} />}
                <span>Guardar Operario</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* ── BLOQUE 2: MATRIZ DE PERMISOS POR PERFIL ─────────────────────────── */}
      {roleDraft && (
        <div className="settings-card">
          <div className="settings-card-head">
            <div>
              <h2>
                <Shield size={18} style={{ verticalAlign: 'middle', marginRight: '8px' }} />
                Matriz de Permisos por Perfil
              </h2>
              <p>
                Personaliza qué secciones, pestañas, costes (€) y acciones puede usar cada perfil. Los cambios aplican en tiempo real.
              </p>
            </div>
          </div>

          <div className="urs-role-pills">
            {roles.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`urs-role-pill ${selectedRoleId === r.id ? 'is-active' : ''}`}
                onClick={() => setSelectedRoleId(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>

          <div className="settings-form-grid" style={{ marginBottom: '8px' }}>
            <div className="settings-field">
              <label>Pantalla inicial al validar PIN</label>
              <select
                className="settings-input"
                value={roleDraft.default_landing_route}
                onChange={(e) =>
                  setRoleDraft((prev) => ({ ...prev, default_landing_route: e.target.value }))
                }
              >
                <option value="/">Inicio (Panel Principal)</option>
                <option value="/pos">TPV (Directo a Caja)</option>
                <option value="/preparations">Elaboraciones</option>
                <option value="/almacen">Almacén</option>
                <option value="/contactos">Contactos</option>
                <option value="/analytics">Analítica</option>
              </select>
            </div>
            <div className="settings-field">
              <label>Descripción del Perfil</label>
              <input
                type="text"
                className="settings-input"
                value={roleDraft.description}
                onChange={(e) => setRoleDraft((prev) => ({ ...prev, description: e.target.value }))}
              />
            </div>
          </div>

          <div className="urs-perm-section-title">Secciones Visibles en Menú e Inicio</div>
          <div className="urs-chip-checks">
            {Object.entries(SECTION_LABELS).map(([secKey, label]) => {
              const isOn = Boolean(roleDraft.permissions.sections?.[secKey]);
              const isLocked = roleDraft.id === 'admin' && secKey === 'settings';
              return (
                <button
                  key={secKey}
                  type="button"
                  disabled={isLocked}
                  className={`urs-chip-check ${isOn ? 'is-on' : ''}`}
                  onClick={() => toggleRoleSection(secKey)}
                >
                  {isOn && <Check size={14} />}
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <div className="urs-perm-section-title">Pestañas Internas (Almacén, Contactos y Analítica)</div>
          <div className="urs-chip-checks">
            {[
              { group: 'warehouse_tabs', key: 'catalog', label: 'Almacén · Catálogo y Precios' },
              { group: 'warehouse_tabs', key: 'stock', label: 'Almacén · Control de Stock' },
              { group: 'contacts_tabs', key: 'providers', label: 'Contactos · Proveedores' },
              { group: 'contacts_tabs', key: 'customers', label: 'Contactos · Clientes' },
              { group: 'analytics_tabs', key: 'sales', label: 'Analítica · Historial y Equipo' },
              { group: 'analytics_tabs', key: 'mrp', label: 'Analítica · Previsión MRP' },
              { group: 'analytics_tabs', key: 'financial', label: 'Analítica · Control Financiero' },
            ].map((sub) => {
              const isOn = Boolean(roleDraft.permissions[sub.group]?.[sub.key]);
              return (
                <button
                  key={`${sub.group}-${sub.key}`}
                  type="button"
                  className={`urs-chip-check ${isOn ? 'is-on' : ''}`}
                  onClick={() => toggleRoleSubTab(sub.group, sub.key)}
                >
                  {isOn && <Check size={14} />}
                  <span>{sub.label}</span>
                </button>
              );
            })}
          </div>

          <div className="urs-perm-section-title">Permisos de Acción y Datos Sensibles</div>
          <div>
            {ACTION_PERMISSION_META.map((perm) => {
              const isOn = Boolean(roleDraft.permissions[perm.key]);
              const isLocked = roleDraft.id === 'admin' && perm.key === 'can_manage_users_settings';
              return (
                <div key={perm.key} className="settings-toggle-row">
                  <div>
                    <strong>{perm.label}</strong>
                    <p>{perm.desc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isOn}
                    disabled={isLocked}
                    className={`settings-switch ${isOn ? 'is-on' : ''}`}
                    onClick={() => toggleRoleAction(perm.key)}
                  >
                    <span className="settings-switch-thumb" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="settings-card-footer">
            <button type="button" className="settings-btn-primary" onClick={handleSaveRole} disabled={savingRole}>
              {savingRole ? <Loader2 size={16} className="settings-spin" /> : <Save size={16} />}
              <span>Guardar Permisos de {roleDraft.label}</span>
            </button>
          </div>
        </div>
      )}

      {/* ── BLOQUE 3: SEGURIDAD DEL DISPOSITIVO, SUPABASE AUTH Y AUTO-BLOQUEO ─ */}
      <div className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>
              <Lock size={18} style={{ verticalAlign: 'middle', marginRight: '8px' }} />
              Seguridad del Dispositivo (Capa 1) y Auto-Bloqueo
            </h2>
            <p>
              Vincula este PC o iPad con tu cuenta real de Supabase Auth, controla la llave de transición y configura el bloqueo automático.
            </p>
          </div>
        </div>

        {/* Estado de Supabase Auth en el dispositivo actual */}
        <div className="urs-auth-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Mail size={15} /> Sesión Supabase Auth en este dispositivo
              </strong>
              <p style={{ margin: '3px 0 0', fontSize: '0.8rem', color: '#64748b' }}>
                {user?.email
                  ? `Conectado como ${user.email} (cumple RLS de forma nativa).`
                  : 'Este dispositivo está usando la llave de transición. Inicia sesión con Supabase Auth antes de desactivarla.'}
              </p>
            </div>
            {user?.email && (
              <button
                type="button"
                className="settings-btn-secondary"
                disabled={authBusy}
                onClick={handleDeviceSignOut}
              >
                <LogOut size={14} />
                <span>Cerrar sesión Auth</span>
              </button>
            )}
          </div>

          {!user?.email && (
            <form onSubmit={handleDeviceSignIn} style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              <input
                type="email"
                required
                className="settings-input"
                style={{ flex: '1 1 200px' }}
                placeholder="Email Supabase Auth..."
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
              />
              <input
                type="password"
                required
                className="settings-input"
                style={{ flex: '1 1 180px' }}
                placeholder="Contraseña..."
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
              />
              <button type="submit" className="settings-btn-primary" disabled={authBusy}>
                {authBusy ? <Loader2 size={15} className="settings-spin" /> : <Lock size={15} />}
                <span>Vincular Dispositivo</span>
              </button>
            </form>
          )}
        </div>

        <form onSubmit={handleSaveSecurity}>
          <div className="settings-toggle-row">
            <div>
              <strong>Permitir llave de transición BENTO2026</strong>
              <p>
                Mantén este switch activo mientras terminas de iniciar sesión con Supabase Auth en el iPad. Desactívalo para exigir siempre email y contraseña.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(secDraft.allowLegacyMasterKey)}
              className={`settings-switch ${secDraft.allowLegacyMasterKey ? 'is-on' : ''}`}
              onClick={() =>
                setSecDraft((prev) => ({ ...prev, allowLegacyMasterKey: !prev.allowLegacyMasterKey }))
              }
            >
              <span className="settings-switch-thumb" />
            </button>
          </div>

          <div className="settings-form-grid" style={{ marginTop: '14px' }}>
            <div className="settings-field">
              <label>Auto-bloqueo por inactividad (Selector PIN)</label>
              <select
                className="settings-input"
                value={Number(secDraft.autoLockMinutes || 0)}
                onChange={(e) =>
                  setSecDraft((prev) => ({ ...prev, autoLockMinutes: Number(e.target.value) }))
                }
              >
                <option value={0}>Desactivado (no bloquear automáticamente)</option>
                <option value={5}>5 minutos de inactividad</option>
                <option value={10}>10 minutos de inactividad</option>
                <option value={15}>15 minutos de inactividad</option>
              </select>
              <span className="settings-field-help">
                Al cumplirse el tiempo, la app vuelve a la pantalla de Avatar + PIN sin cerrar la sesión del dispositivo.
              </span>
            </div>
          </div>

          <div className="settings-card-footer">
            <button type="submit" className="settings-btn-primary" disabled={savingKey === 'security_config'}>
              {savingKey === 'security_config' ? <Loader2 size={16} className="settings-spin" /> : <Save size={16} />}
              <span>Guardar Seguridad</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
