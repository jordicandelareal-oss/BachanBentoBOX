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
  Upload,
  Trash2,
  Image as ImageIcon,
  Film,
  Sparkles,
  Clock,
  Download,
  FileSpreadsheet,
  RefreshCw,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { compressImage, uploadImage, uploadMediaFile } from '../../lib/imageUtils';
import { useAuth } from '../../hooks/useAuth';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useLanguage } from '../../i18n/LanguageContext';
import {
  buildTimeClockReport,
  formatMinutesHM,
  exportTimeReportCsv,
  exportTimeReportPdf,
} from '../../utils/timeClockExport';
import {
  SECTION_LABELS,
  ACTION_PERMISSION_META,
  normalizePermissions,
} from '../../lib/staffPermissions';
import './UsersRolesSettingsTab.css';

const EMOJI_PRESETS = ['👨‍💻', '👩‍🍳', '🔥', '🔪', '🛎️', '🍱', '🍙', '🍣', '🍜', '🍡', '🍵', '🦊', '🏯', '🎎', '👺'];
const COLOR_PRESETS = ['#0c1c2e', '#b91c1c', '#d97706', '#059669', '#2563eb', '#7c3aed', '#0f766e', '#be185d'];

export default function UsersRolesSettingsTab({ showToast }) {
  const { user, signIn, signOut } = useAuth();
  const { securityConfig, businessConfig, updateSetting, savingKey } = useAppSettings();
  const { activeStaff, allStaffMembers, roles, refreshStaff } = useStaffSession();
  const { t, isJa } = useLanguage();

  // ── 0. Estado Registro Horario (RD-ley 8/2019) ────────────────────────────
  const nowMonthStr = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const [tcMonth, setTcMonth] = useState(nowMonthStr);
  const [tcStaffFilter, setTcStaffFilter] = useState('all');
  const [tcLogs, setTcLogs] = useState([]);
  const [tcLoading, setTcLoading] = useState(false);

  const fetchTimeLogs = async (monthStr = tcMonth, staffId = tcStaffFilter) => {
    setTcLoading(true);
    try {
      const [y, m] = String(monthStr || nowMonthStr).split('-').map(Number);
      const startIso = new Date(y, (m || 1) - 1, 1, 0, 0, 0).toISOString();
      const endIso = new Date(y, m || 1, 1, 0, 0, 0).toISOString();
      let q = supabase
        .from('staff_time_logs')
        .select('*')
        .gte('recorded_at', startIso)
        .lt('recorded_at', endIso)
        .order('recorded_at', { ascending: true });
      if (staffId && staffId !== 'all') {
        q = q.eq('staff_id', staffId);
      }
      const { data, error } = await q;
      if (error) throw error;
      setTcLogs(data || []);
    } catch (err) {
      showToast('Error cargando registro horario: ' + (err?.message || err), 'error');
    } finally {
      setTcLoading(false);
    }
  };

  useEffect(() => {
    fetchTimeLogs(tcMonth, tcStaffFilter);
  }, [tcMonth, tcStaffFilter]);

  const tcReport = React.useMemo(() => buildTimeClockReport(tcLogs), [tcLogs]);
  const tcStaffFilterLabel =
    tcStaffFilter === 'all'
      ? 'Toda la plantilla'
      : allStaffMembers.find((s) => s.id === tcStaffFilter)?.name || 'Operario';

  // ── 1. Estado del formulario de operario ───────────────────────────────────
  const [editingMember, setEditingMember] = useState(null); // null | { id?, name, role_id, avatar_emoji, avatar_color, avatar_url, pin, is_active }
  const [savingMember, setSavingMember] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingBackdrop, setUploadingBackdrop] = useState(false);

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
      avatar_url: '',
      preferred_language: 'es',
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
      avatar_url: m.avatar_url || '',
      preferred_language: m.preferred_language === 'ja' ? 'ja' : 'es',
      pin: '',
      is_active: m.is_active !== false,
    });
  };

  const compressAvatarTo400WebP = (file) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const size = 400;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
        canvas.toBlob(
          (blob) => {
            if (blob) return resolve({ blob, ext: 'webp', contentType: 'image/webp' });
            canvas.toBlob(
              (jpegBlob) => {
                if (!jpegBlob) return reject(new Error('No se pudo comprimir la imagen'));
                resolve({ blob: jpegBlob, ext: 'jpg', contentType: 'image/jpeg' });
              },
              'image/jpeg',
              0.84
            );
          },
          'image/webp',
          0.84
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Archivo de imagen no válido'));
      };
      img.src = objectUrl;
    });

  const handleAvatarUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const { blob, ext, contentType } = await compressAvatarTo400WebP(file);
      const staffKey = editingMember?.id || 'new';
      const filePath = `${staffKey}_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('staff-avatars')
        .upload(filePath, blob, { contentType, upsert: true });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from('staff-avatars').getPublicUrl(filePath);
      const url = pub?.publicUrl || '';
      setEditingMember((prev) => (prev ? { ...prev, avatar_url: url } : prev));
      showToast('Foto de avatar optimizada y subida');
    } catch (err) {
      showToast(err?.message || 'Error subiendo foto de avatar', 'error');
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const handleBackdropUpload = async (e, kind) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBackdrop(true);
    try {
      const url = await uploadMediaFile(file, 'images', 'backdrops');
      setSecDraft((prev) => ({
        ...prev,
        login_backdrop: {
          ...(prev.login_backdrop || { mode: kind, imageUrl: '', videoUrl: '' }),
          mode: kind,
          ...(kind === 'image' ? { imageUrl: url } : { videoUrl: url }),
        },
      }));
      showToast(kind === 'video' ? 'Vídeo de intro subido. Pulsa Guardar Seguridad.' : 'Imagen de fondo subida. Pulsa Guardar Seguridad.');
    } catch (err) {
      showToast(err?.message || 'Error subiendo archivo multimedia', 'error');
    } finally {
      setUploadingBackdrop(false);
      e.target.value = '';
    }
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
        p_avatar_url: editingMember.avatar_url || null,
        p_preferred_language: editingMember.preferred_language === 'ja' ? 'ja' : 'es',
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
                  {m.avatar_url ? <img src={m.avatar_url} alt={m.name} /> : (m.avatar_emoji || '👤')}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <h4 className="urs-staff-name" style={{ margin: 0 }}>{m.name}</h4>
                    {m.preferred_language === 'ja' && (
                      <span
                        title="Idioma predeterminado: 日本語"
                        style={{
                          padding: '1px 6px',
                          borderRadius: '999px',
                          background: '#0c1c2e',
                          color: '#f5e6c8',
                          fontSize: '0.66rem',
                          fontWeight: 900,
                          letterSpacing: '0.04em',
                          flexShrink: 0,
                        }}
                      >
                        JP
                      </span>
                    )}
                  </div>
                  <div className="urs-staff-role">
                    {isJa ? t(`roles.${m.role_id}`, m.role_label) : m.role_label}
                  </div>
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
                <label>{t('settings.users.languageLabel')}</label>
                <select
                  className="settings-input"
                  value={editingMember.preferred_language || 'es'}
                  onChange={(e) =>
                    setEditingMember((prev) => ({
                      ...prev,
                      preferred_language: e.target.value === 'ja' ? 'ja' : 'es',
                    }))
                  }
                >
                  <option value="es">🇪🇸 {t('settings.users.languageEs')}</option>
                  <option value="ja">🇯🇵 {t('settings.users.languageJa')}</option>
                </select>
              </div>

              <div className="settings-field">
                <label>{t('common.status')}</label>
                <select
                  className="settings-input"
                  value={editingMember.is_active ? 'active' : 'inactive'}
                  onChange={(e) =>
                    setEditingMember((prev) => ({ ...prev, is_active: e.target.value === 'active' }))
                  }
                >
                  <option value="active">{isJa ? '有効（PIN選択画面に表示）' : 'Activo (visible en selector PIN)'}</option>
                  <option value="inactive">{isJa ? '無効（アクセス不可）' : 'Desactivado (sin acceso)'}</option>
                </select>
              </div>
            </div>

            {/* Foto de Avatar personalizada o ilustración japonesa */}
            <div className="urs-avatar-upload-row">
              <div
                className="urs-avatar-preview-lg"
                style={{ background: editingMember.avatar_color || '#0c1c2e' }}
              >
                {editingMember.avatar_url ? (
                  <img src={editingMember.avatar_url} alt={editingMember.name || 'Avatar'} />
                ) : (
                  <span>{editingMember.avatar_emoji || '👤'}</span>
                )}
              </div>
              <div style={{ flex: 1, minWidth: '180px' }}>
                <strong style={{ fontSize: '0.84rem', color: '#0f172a', display: 'block' }}>
                  Foto de perfil personalizada (opcional)
                </strong>
                <span style={{ fontSize: '0.75rem', color: '#64748b', display: 'block', marginBottom: '8px' }}>
                  Si no subes foto, se mostrará el icono japonés sobre el color elegido.
                </span>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <label className="settings-btn-secondary" style={{ cursor: 'pointer', padding: '6px 12px', fontSize: '0.78rem' }}>
                    {uploadingAvatar ? <Loader2 size={14} className="settings-spin" /> : <Upload size={14} />}
                    <span>{uploadingAvatar ? 'Subiendo...' : 'Subir foto'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      disabled={uploadingAvatar}
                      onChange={handleAvatarUpload}
                    />
                  </label>
                  {editingMember.avatar_url && (
                    <button
                      type="button"
                      className="settings-btn-secondary"
                      style={{ padding: '6px 10px', fontSize: '0.78rem', color: '#b91c1c' }}
                      onClick={() => setEditingMember((prev) => ({ ...prev, avatar_url: '' }))}
                    >
                      <Trash2 size={14} />
                      <span>Quitar foto</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label style={{ fontSize: '0.76rem', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '6px' }}>
                Avatares Japoneses e Iconos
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

          {/* Configuración de Fondo / Intro de la Pantalla de Perfiles */}
          <div style={{ marginTop: '18px', paddingTop: '16px', borderTop: '1px solid #e2e8f0' }}>
            <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'block' }}>
              Escenario Visual de la Pantalla de Perfiles (Intro / Fondo)
            </strong>
            <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
              Elige entre el logo circular BaChan sobre atmósfera nocturna, una imagen a pantalla completa o un vídeo en bucle.
            </p>

            <div className="urs-backdrop-modes">
              {[
                { id: 'logo', label: 'Logo Estático', desc: 'Logo BaChan + halo nocturno', icon: Sparkles },
                { id: 'image', label: 'Imagen Full-Screen', desc: 'Foto con viñeta cinematográfica', icon: ImageIcon },
                { id: 'video', label: 'Intro / Vídeo Bucle', desc: 'MP4/WebM en bucle automático', icon: Film },
              ].map((m) => {
                const IconC = m.icon;
                const currentMode = secDraft.login_backdrop?.mode || 'logo';
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`urs-backdrop-mode-btn ${currentMode === m.id ? 'is-active' : ''}`}
                    onClick={() =>
                      setSecDraft((prev) => ({
                        ...prev,
                        login_backdrop: {
                          ...(prev.login_backdrop || { mode: 'logo', imageUrl: '', videoUrl: '' }),
                          mode: m.id,
                        },
                      }))
                    }
                  >
                    <strong>
                      <IconC size={15} /> {m.label}
                    </strong>
                    <span>{m.desc}</span>
                  </button>
                );
              })}
            </div>

            {secDraft.login_backdrop?.mode === 'image' && (
              <div className="settings-field" style={{ marginBottom: '10px' }}>
                <label>URL de Imagen de Fondo o subida directa</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="url"
                    className="settings-input"
                    style={{ flex: '1 1 240px' }}
                    placeholder="https://... (JPG / PNG / WebP)"
                    value={secDraft.login_backdrop?.imageUrl || ''}
                    onChange={(e) =>
                      setSecDraft((prev) => ({
                        ...prev,
                        login_backdrop: { ...(prev.login_backdrop || {}), mode: 'image', imageUrl: e.target.value },
                      }))
                    }
                  />
                  <label className="settings-btn-secondary" style={{ cursor: 'pointer' }}>
                    {uploadingBackdrop ? <Loader2 size={15} className="settings-spin" /> : <Upload size={15} />}
                    <span>{uploadingBackdrop ? 'Subiendo...' : 'Subir Imagen'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      disabled={uploadingBackdrop}
                      onChange={(e) => handleBackdropUpload(e, 'image')}
                    />
                  </label>
                </div>
              </div>
            )}

            {secDraft.login_backdrop?.mode === 'video' && (
              <div className="settings-field" style={{ marginBottom: '10px' }}>
                <label>URL de Vídeo de Intro (.mp4 / .webm) o subida a Supabase Storage</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="url"
                    className="settings-input"
                    style={{ flex: '1 1 240px' }}
                    placeholder="https://.../intro-bachan.mp4"
                    value={secDraft.login_backdrop?.videoUrl || ''}
                    onChange={(e) =>
                      setSecDraft((prev) => ({
                        ...prev,
                        login_backdrop: { ...(prev.login_backdrop || {}), mode: 'video', videoUrl: e.target.value },
                      }))
                    }
                  />
                  <label className="settings-btn-secondary" style={{ cursor: 'pointer' }}>
                    {uploadingBackdrop ? <Loader2 size={15} className="settings-spin" /> : <Upload size={15} />}
                    <span>{uploadingBackdrop ? 'Subiendo...' : 'Subir Vídeo'}</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm"
                      style={{ display: 'none' }}
                      disabled={uploadingBackdrop}
                      onChange={(e) => handleBackdropUpload(e, 'video')}
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="urs-backdrop-preview">
              {secDraft.login_backdrop?.mode === 'image' && secDraft.login_backdrop?.imageUrl ? (
                <img src={secDraft.login_backdrop.imageUrl} alt="Vista previa fondo" className="is-cover" />
              ) : secDraft.login_backdrop?.mode === 'video' && secDraft.login_backdrop?.videoUrl ? (
                <video
                  src={secDraft.login_backdrop.videoUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="is-cover"
                />
              ) : (
                <img src="/logo-bachan-teishoku.png" alt="Logo BaChan Teishoku & Izakaya" className="is-logo" />
              )}
            </div>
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

          {/* Configuración de Fondo / Intro de la Pantalla de Perfiles */}
          <div style={{ marginTop: '18px', paddingTop: '16px', borderTop: '1px solid #e2e8f0' }}>
            <strong style={{ fontSize: '0.9rem', color: '#0f172a', display: 'block' }}>
              Escenario Visual de la Pantalla de Perfiles (Intro / Fondo)
            </strong>
            <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: '#64748b' }}>
              Elige entre el logo circular BaChan sobre atmósfera nocturna, una imagen a pantalla completa o un vídeo en bucle.
            </p>

            <div className="urs-backdrop-modes">
              {[
                { id: 'logo', label: 'Logo Estático', desc: 'Logo BaChan + halo nocturno', icon: Sparkles },
                { id: 'image', label: 'Imagen Full-Screen', desc: 'Foto con viñeta cinematográfica', icon: ImageIcon },
                { id: 'video', label: 'Intro / Vídeo Bucle', desc: 'MP4/WebM en bucle automático', icon: Film },
              ].map((m) => {
                const IconC = m.icon;
                const currentMode = secDraft.login_backdrop?.mode || 'logo';
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`urs-backdrop-mode-btn ${currentMode === m.id ? 'is-active' : ''}`}
                    onClick={() =>
                      setSecDraft((prev) => ({
                        ...prev,
                        login_backdrop: {
                          ...(prev.login_backdrop || { mode: 'logo', imageUrl: '', videoUrl: '' }),
                          mode: m.id,
                        },
                      }))
                    }
                  >
                    <strong>
                      <IconC size={15} /> {m.label}
                    </strong>
                    <span>{m.desc}</span>
                  </button>
                );
              })}
            </div>

            {secDraft.login_backdrop?.mode === 'image' && (
              <div className="settings-field" style={{ marginBottom: '10px' }}>
                <label>URL de Imagen de Fondo o subida directa</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="url"
                    className="settings-input"
                    style={{ flex: '1 1 240px' }}
                    placeholder="https://... (JPG / PNG / WebP)"
                    value={secDraft.login_backdrop?.imageUrl || ''}
                    onChange={(e) =>
                      setSecDraft((prev) => ({
                        ...prev,
                        login_backdrop: { ...(prev.login_backdrop || {}), mode: 'image', imageUrl: e.target.value },
                      }))
                    }
                  />
                  <label className="settings-btn-secondary" style={{ cursor: 'pointer' }}>
                    {uploadingBackdrop ? <Loader2 size={15} className="settings-spin" /> : <Upload size={15} />}
                    <span>{uploadingBackdrop ? 'Subiendo...' : 'Subir Imagen'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      disabled={uploadingBackdrop}
                      onChange={(e) => handleBackdropUpload(e, 'image')}
                    />
                  </label>
                </div>
              </div>
            )}

            {secDraft.login_backdrop?.mode === 'video' && (
              <div className="settings-field" style={{ marginBottom: '10px' }}>
                <label>URL de Vídeo de Intro (.mp4 / .webm) o subida a Supabase Storage</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="url"
                    className="settings-input"
                    style={{ flex: '1 1 240px' }}
                    placeholder="https://.../intro-bachan.mp4"
                    value={secDraft.login_backdrop?.videoUrl || ''}
                    onChange={(e) =>
                      setSecDraft((prev) => ({
                        ...prev,
                        login_backdrop: { ...(prev.login_backdrop || {}), mode: 'video', videoUrl: e.target.value },
                      }))
                    }
                  />
                  <label className="settings-btn-secondary" style={{ cursor: 'pointer' }}>
                    {uploadingBackdrop ? <Loader2 size={15} className="settings-spin" /> : <Upload size={15} />}
                    <span>{uploadingBackdrop ? 'Subiendo...' : 'Subir Vídeo'}</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm"
                      style={{ display: 'none' }}
                      disabled={uploadingBackdrop}
                      onChange={(e) => handleBackdropUpload(e, 'video')}
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="urs-backdrop-preview">
              {secDraft.login_backdrop?.mode === 'image' && secDraft.login_backdrop?.imageUrl ? (
                <img src={secDraft.login_backdrop.imageUrl} alt="Vista previa fondo" className="is-cover" />
              ) : secDraft.login_backdrop?.mode === 'video' && secDraft.login_backdrop?.videoUrl ? (
                <video
                  src={secDraft.login_backdrop.videoUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="is-cover"
                />
              ) : (
                <img src="/logo-bachan-teishoku.png" alt="Logo BaChan Teishoku & Izakaya" className="is-logo" />
              )}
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

      {/* ════════════════════════════════════════════════════════════════════
          BLOQUE 4: REGISTRO HORARIO OBLIGATORIO (RD-LEY 8/2019)
          ════════════════════════════════════════════════════════════════════ */}
      <div className="settings-card" style={{ marginTop: '20px' }}>
        <div className="settings-card-head">
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Clock size={19} /> Registro Horario de Jornada (RD-ley 8/2019)
            </h2>
            <p>
              Consulta mensual de entradas, pausas, salidas y horas efectivas trabajadas. Exportable en <strong>PDF A4</strong> (listo para firma) y <strong>CSV</strong> para Inspección de Trabajo.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="settings-btn-secondary"
              disabled={tcLoading}
              onClick={() => fetchTimeLogs(tcMonth, tcStaffFilter)}
            >
              <RefreshCw size={14} className={tcLoading ? 'settings-spin' : ''} />
              <span>Actualizar</span>
            </button>
            <button
              type="button"
              className="settings-btn-secondary"
              disabled={tcReport.dailyRows.length === 0}
              onClick={() =>
                exportTimeReportCsv(tcReport, {
                  monthLabel: tcMonth,
                  staffFilterLabel: tcStaffFilterLabel,
                })
              }
            >
              <FileSpreadsheet size={14} />
              <span>Exportar CSV</span>
            </button>
            <button
              type="button"
              className="settings-btn-primary"
              disabled={tcReport.dailyRows.length === 0}
              onClick={() =>
                exportTimeReportPdf(tcReport, {
                  monthLabel: tcMonth,
                  staffFilterLabel: tcStaffFilterLabel,
                  businessConfig,
                })
              }
            >
              <Download size={14} />
              <span>Informe PDF A4</span>
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
          <div className="settings-field" style={{ margin: 0, minWidth: '160px' }}>
            <label>Mes</label>
            <input
              type="month"
              className="settings-input"
              value={tcMonth}
              onChange={(e) => setTcMonth(e.target.value)}
            />
          </div>
          <div className="settings-field" style={{ margin: 0, minWidth: '210px' }}>
            <label>Trabajador</label>
            <select
              className="settings-input"
              value={tcStaffFilter}
              onChange={(e) => setTcStaffFilter(e.target.value)}
            >
              <option value="all">Toda la plantilla</option>
              {allStaffMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {tcReport.staffTotals.length > 0 && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
            {tcReport.staffTotals.map((t) => (
              <div
                key={t.staff_id}
                style={{
                  padding: '8px 12px',
                  borderRadius: '10px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  fontSize: '0.8rem',
                }}
              >
                <strong style={{ color: '#0f172a' }}>{t.staff_name}:</strong>{' '}
                <span style={{ color: '#0369a1', fontWeight: 800 }}>{formatMinutesHM(t.workedMinutes)}</span>{' '}
                <span style={{ color: '#64748b' }}>({t.daysCount} d · pausas {t.breakMinutes}m)</span>
              </div>
            ))}
          </div>
        )}

        <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left' }}>
                <th style={{ padding: '9px 12px' }}>Fecha</th>
                <th style={{ padding: '9px 12px' }}>Trabajador</th>
                <th style={{ padding: '9px 12px' }}>Entrada</th>
                <th style={{ padding: '9px 12px' }}>Salida</th>
                <th style={{ padding: '9px 12px' }}>Pausas</th>
                <th style={{ padding: '9px 12px', textAlign: 'right' }}>Horas Efectivas</th>
              </tr>
            </thead>
            <tbody>
              {tcLoading ? (
                <tr>
                  <td colSpan={6} style={{ padding: '20px', textAlign: 'center', color: '#64748b' }}>
                    Cargando fichajes...
                  </td>
                </tr>
              ) : tcReport.dailyRows.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '20px', textAlign: 'center', color: '#64748b' }}>
                    Sin fichajes registrados en {tcMonth}. Usa el botón «Fichar» en la cabecera o en la pantalla de perfiles.
                  </td>
                </tr>
              ) : (
                tcReport.dailyRows.map((row) => (
                  <tr key={`${row.staff_id}-${row.dayKey}`} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '8px 12px', fontWeight: 700 }}>{row.dayKey}</td>
                    <td style={{ padding: '8px 12px', fontWeight: 700, color: '#0f172a' }}>{row.staff_name}</td>
                    <td style={{ padding: '8px 12px' }}>
                      {row.firstIn ? new Date(row.firstIn).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '—'}
                    </td>
                    <td style={{ padding: '8px 12px' }}>
                      {row.lastOut
                        ? new Date(row.lastOut).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
                        : row.isOpenShift
                          ? '🟢 En turno'
                          : '—'}
                    </td>
                    <td style={{ padding: '8px 12px', color: '#64748b' }}>{row.breakMinutes} min</td>
                    <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 800, color: '#0f172a' }}>
                      {formatMinutesHM(row.workedMinutes)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
