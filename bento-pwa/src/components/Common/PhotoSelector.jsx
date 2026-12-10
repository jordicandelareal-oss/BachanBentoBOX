import React, { useEffect, useRef, useState } from 'react';
import { Camera, Trash2, Scan, Image as ImageIcon, EyeOff, Loader2 } from 'lucide-react';
import ImageEditorModal from './ImageEditorModal';
import './PhotoSelector.css';

/**
 * Unified Photo Selector Component with built-in Editor.
 * Supports read-only mode (`disabled`), upload progress overlay (`uploading`),
 * and configurable crop aspect ratio (`aspectRatio`).
 */
export default function PhotoSelector({
  imageUrl,
  onUpload,
  onRemove,
  onNanaScan,
  onHide,
  label,
  isCircular = false,
  disabled = false,
  uploading = false,
  aspectRatio = 1,
  placeholder = 'Añadir foto',
}) {
  const fileInputRef = useRef(null);
  const [editorImage, setEditorImage] = useState(null);
  const [internalUploading, setInternalUploading] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const isBusy = Boolean(uploading || internalUploading);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  // Liberar ObjectURL si el componente se desmonta con el editor abierto
  useEffect(() => {
    return () => {
      if (editorImage) URL.revokeObjectURL(editorImage);
    };
  }, [editorImage]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file && !disabled && !isBusy) {
      if (editorImage) URL.revokeObjectURL(editorImage);
      const url = URL.createObjectURL(file);
      setEditorImage(url);
    }
    // Reset input value to allow selecting the same file again
    e.target.value = '';
  };

  const handleEditorSave = async (blob) => {
    setInternalUploading(true);
    try {
      await onUpload(blob);
      if (editorImage) URL.revokeObjectURL(editorImage);
      setEditorImage(null);
    } finally {
      setInternalUploading(false);
    }
  };

  const handleEditorCancel = () => {
    if (isBusy) return;
    if (editorImage) URL.revokeObjectURL(editorImage);
    setEditorImage(null);
  };

  const triggerInput = () => {
    if (disabled || isBusy) return;
    fileInputRef.current?.click();
  };

  const hasValidImage = Boolean(imageUrl) && !imgFailed;

  return (
    <div className={`photo-selector-container ${isCircular ? 'is-circular' : ''} ${disabled ? 'is-disabled' : ''}`}>
      {label && <label className="form-label mb-2 block">{label}</label>}

      <div className={`photo-box ${hasValidImage ? 'has-image' : 'is-empty'} ${isCircular ? 'aspect-square rounded-full' : 'rounded-2xl'}`}>
        {!disabled && (
          <input
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            ref={fileInputRef}
            onChange={handleFileChange}
            disabled={disabled || isBusy}
          />
        )}

        {hasValidImage ? (
          <div className={`image-wrapper group ${disabled ? 'cursor-default' : ''}`}>
            <img
              src={imageUrl}
              alt="Foto seleccionada"
              className="selected-image"
              onClick={triggerInput}
              onError={() => setImgFailed(true)}
            />

            {/* Premium Top Floating Actions Bar */}
            {(!disabled || onHide) && (
              <div className="photo-floating-bar" onClick={(e) => e.stopPropagation()}>
                <div className="photo-left-controls">
                  {!disabled && (
                    <button
                      type="button"
                      onClick={triggerInput}
                      disabled={isBusy}
                      className="photo-action-btn btn-glass"
                      title="Cambiar foto"
                    >
                      <Camera size={14} />
                      <span>Cambiar</span>
                    </button>
                  )}

                  {onHide && (
                    <button
                      type="button"
                      onClick={onHide}
                      className="photo-action-btn btn-glass"
                      title="Ocultar foto"
                    >
                      <EyeOff size={14} />
                      <span>Ocultar</span>
                    </button>
                  )}
                </div>

                {!disabled && onRemove && (
                  <button
                    type="button"
                    onClick={onRemove}
                    disabled={isBusy}
                    className="photo-action-btn btn-destructive-glass"
                    title="Eliminar foto"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div
            className={`empty-state ${disabled ? 'cursor-default opacity-75' : ''}`}
            onClick={triggerInput}
          >
            <div className="icon-wrapper">
              <ImageIcon size={isCircular ? 20 : 28} className="text-slate-300" />
            </div>
            {!isCircular && (
              <span className="placeholder-text">
                {imgFailed
                  ? 'Imagen no disponible — pulsa para subir otra'
                  : disabled
                    ? 'Sin foto'
                    : placeholder}
              </span>
            )}
          </div>
        )}

        {isBusy && (
          <div className="photo-uploading-overlay" role="status" aria-live="polite">
            <Loader2 size={24} className="animate-spin text-white" />
            <span>Subiendo foto...</span>
          </div>
        )}

        {!disabled && onNanaScan && !hasValidImage && !isBusy && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onNanaScan();
            }}
            className="nana-scan-badge"
            title="Escanear con Nana"
          >
            <Scan size={14} className="text-sky-400" />
            <span className="badge-text">Nana Scan</span>
          </button>
        )}
      </div>

      {editorImage && (
        <ImageEditorModal
          image={editorImage}
          aspectRatio={aspectRatio}
          onSave={handleEditorSave}
          onCancel={handleEditorCancel}
        />
      )}
    </div>
  );
}
