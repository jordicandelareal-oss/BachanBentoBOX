import React, { useState, useEffect } from 'react';
import { useIngredients } from '../hooks/useIngredients';
import { supabase } from '../lib/supabaseClient';
import { Carrot, Search, Plus, AlertCircle, Trash2, LayoutGrid, CheckCircle2, ArrowUpDown, ShieldAlert, ShoppingBasket, Store } from 'lucide-react';
import ConfirmationModal from '../components/Common/ConfirmationModal';
import CategoryOrderModal from '../components/Common/CategoryOrderModal';
import { AllergenBadges } from '../components/Common/AllergenBadges';
import { useIngredientCategories } from '../hooks/useIngredientCategories';
import NumPad from '../components/Common/NumPad';
import { useProviders } from '../hooks/useProviders';
import ShoppingListModal from '../components/Ingredients/ShoppingListModal';
import IngredientDetailModal, { computeNetCost } from '../components/Ingredients/IngredientDetailModal';
import '../styles/Common.css';
import './Ingredients.css';

// ─── Alphabet Sidebar Component ──────────────────────────────────────────────
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

function AlphabetSidebar({ scrollToLetter, presentLetters }) {
  return (
    <aside className="alphabet-sidebar">
      {alphabet.map(letter => {
        const isPresent = presentLetters.includes(letter);
        return (
          <button
            key={letter}
            className={`alphabet-letter ${isPresent ? 'present' : 'absent'}`}
            onClick={(e) => {
              e.preventDefault();
              if (isPresent && typeof scrollToLetter === 'function') {
                scrollToLetter(letter);
              }
            }}
            disabled={!isPresent}
          >
            {letter}
          </button>
        );
      })}
    </aside>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function Ingredients({ embedded = false }) {
  const { ingredients, loading, error, updateIngredient, addIngredient, deleteIngredient, togglePublish } = useIngredients();
  const { providers } = useProviders();
  const { categories, reorderCategories: reorderIngredientCategories } = useIngredientCategories();
  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState('Todos');
  const [activeSubcategory, setActiveSubcategory] = useState('Todos');
  const [activeProvider, setActiveProvider] = useState('Todos');
  const [onlyPendingAllergens, setOnlyPendingAllergens] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [showShoppingList, setShowShoppingList] = useState(false);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [subcategories, setSubcategories] = useState([]);
  const [modal, setModal] = useState(null); // null | { ingredient, isNew }
  const [confirmDelete, setConfirmDelete] = useState(null); // null | ingredientId
  const [saving, setSaving] = useState(false);
  const [publishAction, setPublishAction] = useState(null);

  // Fetch subcategories when activeCategory changes
  useEffect(() => {
    if (activeCategory === 'Todos') {
      setSubcategories([]);
      setActiveSubcategory('Todos');
      return;
    }
    async function load() {
      const { data } = await supabase
        .from('subcategories')
        .select('id, name, sort_order')
        .eq('category_id', activeCategory)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      setSubcategories(data || []);
      setActiveSubcategory('Todos');
    }
    load();
  }, [activeCategory]);

  const pendingAllergensCount = ingredients.filter(ing => ing.allergens_reviewed === false).length;

  const filteredIngredients = ingredients.filter(ing => {
    const matchesSearch = ing.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = activeCategory === 'Todos' || ing.category_id === activeCategory;
    const matchesSubcategory = activeSubcategory === 'Todos' || ing.subcategory_id === activeSubcategory;
    const matchesProvider = activeProvider === 'Todos' || ing.provider_id === activeProvider;
    const matchesPending = !onlyPendingAllergens || ing.allergens_reviewed === false;
    return matchesSearch && matchesCategory && matchesSubcategory && matchesProvider && matchesPending;
  });

  const presentLetters = [...new Set(filteredIngredients.map(ing => (ing.name || "")[0]?.toUpperCase()))].filter(Boolean);

  const scrollToLetter = (letter) => {
    const el = document.getElementById(`letter-${letter}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const openEdit = (ingredient) => setModal({ ingredient, isNew: false });
  const openAdd = () => setModal({ ingredient: {}, isNew: true });
  const closeModal = () => { setModal(null); setSaving(false); };

  const toggleSelection = (id, e) => {
    e.stopPropagation();
    setSelectedIds(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const handleSave = async (payload) => {
    setSaving(true);
    try {
      let result;
      if (modal.isNew) result = await addIngredient(payload);
      else result = await updateIngredient(modal.ingredient.id, payload);
      
      setSaving(false);
      if (!result.success) alert(result.error);
      else closeModal();
    } catch (err) {
      setSaving(false);
      alert(err.message);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    const result = await deleteIngredient(confirmDelete);
    if (!result.success) alert('Error: ' + result.error);
    setConfirmDelete(null);
  };

  const handleToggleStore = async (id, currentStatus, currentPrice) => {
    if (!currentStatus) {
      setPublishAction({ id, price: currentPrice?.toString() || '0' });
    } else {
      setSaving(true);
      const res = await togglePublish(id, true, currentPrice);
      setSaving(false);
      if (!res.success) alert(res.error);
    }
  };

  if (error) {
    return (
      <div className="page-container">
        <div className="flex flex-col items-center justify-center p-8 text-center bg-red-50 rounded-xl border border-red-100 m-4">
          <AlertCircle className="text-red-500 mb-2" size={32} />
          <h3 className="text-red-800 font-bold">Error de Conexión</h3>
          <p className="text-red-600 text-sm">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={embedded ? 'fade-in insumos-container' : 'page-container fade-in insumos-container'}>
      {embedded ? (
        <div className="hub-embedded-toolbar">
          <span className="hub-embedded-summary">
            Mostrando {filteredIngredients.length} de {ingredients.length} insumos · Costes netos, alérgenos y modo MRP
          </span>
          <div className="flex gap-3 items-center">
            <button
              type="button"
              className="btn-reorder-categories"
              onClick={() => setOrderModalOpen(true)}
              title="Ordenar categorías de insumos"
            >
              <ArrowUpDown size={18} />
              <span>Ordenar categorías</span>
            </button>
            <button type="button" className="btn-primary" onClick={openAdd} style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <Plus size={18} />
              <span>Nuevo Insumo</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="page-header" style={{ marginBottom: '0', paddingBottom: '8px' }}>
          <div>
            <h1 className="page-title">Insumos</h1>
            <p className="page-subtitle">Gestiona tus ingredientes y precios base de compra</p>
          </div>
          <div className="flex gap-3 items-center">
            <button
              type="button"
              className="btn-reorder-categories"
              onClick={() => setOrderModalOpen(true)}
              title="Ordenar categorías de insumos"
            >
              <ArrowUpDown size={18} />
              <span>Ordenar</span>
            </button>
            <button onClick={() => window.location.href='/'} className="btn-dashboard">
              <LayoutGrid size={18}/>
              <span>Inicio</span>
            </button>
            <button className="btn-icon-main" onClick={openAdd}>
              <Plus size={24} />
            </button>
          </div>
        </div>
      )}

      {selectedIds.length > 0 && (
        <div className="bulk-action-bar fade-in">
          <div className="bulk-action-content">
            <div className="bulk-action-info">
              <div className="bulk-action-icon">
                <ShoppingBasket size={20} />
              </div>
              <div className="bulk-action-text">
                <span className="bulk-action-count">{selectedIds.length} productos</span>
                <span className="bulk-action-label">en tu lista</span>
              </div>
            </div>

            <button 
              className="bulk-action-btn"
              onClick={() => {
                console.log('--- CLICK DETECTADO ---');
                console.log('Estado actual de la lista:', selectedIds);
                setShowShoppingList(true);
              }}
            >
              <ShoppingBasket size={16} />
              REVISAR PEDIDO
            </button>
          </div>
        </div>
      )}

      <div className="responsive-toolbar-row">
        <div className="search-wrapper">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" style={{ left: '16px', top: '50%', position: 'absolute', transform: 'translateY(-50%)' }} size={18} />
          <input 
            type="text" 
            placeholder="Buscar ingrediente..." 
            className="search-input"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="provider-filter-wrapper">
          <div className="provider-filter-premium">
            <select 
              value={activeProvider}
              onChange={(e) => setActiveProvider(e.target.value)}
            >
              <option value="Todos">📦 Todos los Proveedores</option>
              {providers.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="category-tabs-wrapper">
        <div className="category-tabs">
          <button 
            className={`category-tab ${activeCategory === 'Todos' && !onlyPendingAllergens ? 'active' : ''}`}
            onClick={() => { setActiveCategory('Todos'); setOnlyPendingAllergens(false); }}
          >
            Todos
          </button>
          {pendingAllergensCount > 0 && (
            <button
              type="button"
              className={`category-tab ${onlyPendingAllergens ? 'active' : ''}`}
              style={!onlyPendingAllergens ? { borderColor: '#fcd34d', background: '#fffbeb', color: '#b45309' } : undefined}
              onClick={() => setOnlyPendingAllergens(prev => !prev)}
              title="Insumos comerciales pendientes de confirmar etiqueta de alérgenos"
            >
              <ShieldAlert size={14} />
              Revisar alérgenos ({pendingAllergensCount})
            </button>
          )}
          {categories.map(cat => (
            <button 
              key={cat.id} 
              className={`category-tab ${activeCategory === cat.id ? 'active' : ''}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {subcategories.length > 0 && (
        <div className="category-tabs-wrapper mb-6" style={{ marginTop: '-12px' }}>
          <div className="category-tabs">
            <button 
              className={`category-tab sub ${activeSubcategory === 'Todos' ? 'active' : ''}`}
              onClick={() => setActiveSubcategory('Todos')}
            >
              Cualquier subcategoría
            </button>
            {subcategories.map(sub => (
              <button 
                key={sub.id} 
                className={`category-tab sub ${activeSubcategory === sub.id ? 'active' : ''}`}
                onClick={() => setActiveSubcategory(sub.id)}
              >
                {sub.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Layout Principal: Flexbox para separar Abecedario y Lista (v2.3.2) */}
      <div className="insumos-layout-wrapper">
        <AlphabetSidebar scrollToLetter={scrollToLetter} presentLetters={presentLetters} />


        <section className="card-grid-container">
          {loading && !ingredients.length ? (
            <div className="insumos-grid">
              {[1, 2, 3, 4, 5].map(i => (
                <div key={i} className="h-20 bg-slate-100 rounded-xl animate-pulse" style={{ height: '80px', background: '#f1f5f9', borderRadius: '16px' }} />
              ))}
            </div>
          ) : (
            <div className="insumos-grid">
              {filteredIngredients.map((ingredient, idx) => {
                const firstLetter = (ingredient.name || "")[0]?.toUpperCase() || "#";
                const isFirstOfLetter = idx === 0 || (filteredIngredients[idx - 1].name || "")[0]?.toUpperCase() !== firstLetter;
                
                return (
                  <div 
                    key={ingredient.id} 
                    id={isFirstOfLetter ? `letter-${firstLetter}` : undefined}
                    className={`insumo-card ${selectedIds.includes(ingredient.id) ? 'selected' : ''}`} 
                    onClick={(e) => {
                      if (selectedIds.length > 0) {
                        toggleSelection(ingredient.id, e);
                      } else {
                        openEdit(ingredient);
                      }
                    }}
                  >
                    <div 
                      className={`selection-checkbox ${selectedIds.includes(ingredient.id) ? 'active' : ''}`}
                      onClick={(e) => toggleSelection(ingredient.id, e)}
                    >
                      {selectedIds.includes(ingredient.id) && <CheckCircle2 size={16} />}
                    </div>

                    <div className="card-avatar">
                      {ingredient.image_url ? (
                        <img src={ingredient.image_url} alt={ingredient.name} loading="lazy" />
                      ) : (
                        <div className="avatar-initials">
                          {ingredient.name.substring(0, 2).toUpperCase()}
                        </div>
                      )}
                    </div>

                    <div className="card-info-center">
                      <h3 className="card-name-bold">{ingredient.name}</h3>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="card-subtext">
                          {ingredient.category_name || 'General'} · {ingredient.brand || 'S/M'}
                        </p>
                        {ingredient.allergens_reviewed === false && (
                          <span
                            style={{
                              fontSize: '9px',
                              fontWeight: 800,
                              textTransform: 'uppercase',
                              letterSpacing: '0.04em',
                              padding: '2px 6px',
                              borderRadius: '999px',
                              background: '#fffbeb',
                              border: '1px solid #fcd34d',
                              color: '#b45309',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            Revisar etiqueta
                          </span>
                        )}
                      </div>
                      {Array.isArray(ingredient.allergens) && ingredient.allergens.length > 0 && (
                        <div style={{ marginTop: '4px' }}>
                          <AllergenBadges allergens={ingredient.allergens} size="xs" maxVisible={6} />
                        </div>
                      )}
                    </div>
                    
                    <div className="card-price-right">
                      <div className="price-main">
                        {/* ✅ FIX: Usar exclusivamente net_cost_per_unit de la base de datos */}
                        {(Number(ingredient.net_cost_per_unit) || 0).toFixed(2)} €
                      </div>
                      <div className="price-unit-label">
                        {ingredient.calculation_type === 'unidad' ? '/ UD' : '/ KG'}
                      </div>
                    </div>


                    <div className="card-actions-subtle flex items-center gap-2">
                      <button 
                        className={`p-2 rounded-lg transition-all ${ingredient.is_published ? 'btn-published-blue' : 'text-slate-300 hover:bg-slate-100'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleStore(ingredient.id, ingredient.is_published, ingredient.sale_price);
                        }}
                        title={ingredient.is_published ? "Quitar de la tienda" : "Enviar a la tienda"}
                      >
                        <Store size={18} />
                      </button>
                      <button 
                        className="delete-btn-subtle"
                        style={{ opacity: 0.3 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDelete(ingredient.id);
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}

              {!loading && filteredIngredients.length === 0 && (
                <div className="text-center py-12" style={{ textAlign: 'center', padding: '48px 0' }}>
                  <Carrot className="mx-auto text-slate-200 mb-4" size={48} style={{ margin: '0 auto 16px', color: '#e2e8f0' }} />
                  <p style={{ color: '#94a3b8' }}>No se encontraron insumos</p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {modal && (
        <IngredientDetailModal
          ingredient={modal.ingredient}
          onClose={closeModal}
          onSave={handleSave}
          loading={saving}
        />
      )}

      {publishAction && (
        <NumPad
          label="Precio de Venta (PVP)"
          value={publishAction.price}
          onChange={(val) => setPublishAction(prev => ({ ...prev, price: val }))}
          onClose={async () => {
            setSaving(true);
            const res = await togglePublish(publishAction.id, false, publishAction.price);
            setSaving(false);
            setPublishAction(null);
            if (!res.success) alert(res.error);
          }}
        />
      )}

      <CategoryOrderModal
        isOpen={orderModalOpen}
        title="Ordenar Categorías de Insumos"
        subtitle="Arrastra o usa las flechas para fijar el orden de pestañas y desplegables"
        items={categories}
        labelField="name"
        onClose={() => setOrderModalOpen(false)}
        onSave={reorderIngredientCategories}
      />

      <ConfirmationModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
        title="¿Eliminar insumo?"
        message="Esta acción no se puede deshacer y podría afectar a las recetas que usan este ingrediente."
      />

      {showShoppingList && (
        <ShoppingListModal 
          selectedItems={selectedIds}
          ingredients={ingredients}
          providers={providers}
          onClose={() => setShowShoppingList(false)}
          onClearSelection={() => {
            setSelectedIds([]);
            setShowShoppingList(false);
          }}
        />
      )}
    </div>
  );
}
