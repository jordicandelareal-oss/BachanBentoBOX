import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import Cropper from 'react-cropper';
import 'cropperjs/dist/cropper.css';
import { RotateCw, RotateCcw, Check, X, Sun, Contrast } from 'lucide-react';
import './ImageEditorModal.css';

const ASPECT_PRESETS = [
  { id: '16:10', label: '16:10', value: 16 / 10 },
  { id: '1:1', label: '1:1', value: 1 },
  { id: 'free', label: 'Libre', value: NaN },
];

/**
 * ImageEditorModal - Photo editor with crop, rotate, brightness, and contrast.
 * Awaits async onSave(blob) so the user sees upload progress and cannot trigger race conditions.
 */
export default function ImageEditorModal({
  image,
  onSave,
  onCancel,
  aspectRatio = 1,
}) {
  const cropperRef = useRef(null);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [activeAspect, setActiveAspect] = useState(aspectRatio);
  const [isImageReady, setIsImageReady] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingLabel, setProcessingLabel] = useState('Procesando...');
  const [errorMsg, setErrorMsg] = useState('');

  // Bloquear scroll del documento mientras el editor de foto está abierto
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const handleAspectChange = (nextAspect) => {
    setActiveAspect(nextAspect);
    const cropper = cropperRef.current?.cropper;
    if (cropper) {
      cropper.setAspectRatio(nextAspect);
    }
  };

  const rotateLeft = () => {
    const cropper = cropperRef.current?.cropper;
    if (cropper && isImageReady) cropper.rotate(-90);
  };

  const rotateRight = () => {
    const cropper = cropperRef.current?.cropper;
    if (cropper && isImageReady) cropper.rotate(90);
  };

  const handleApply = async () => {
    const cropper = cropperRef.current?.cropper;
    if (!cropper || !isImageReady) {
      setErrorMsg('Espera un instante a que termine de cargar la imagen.');
      return;
    }

    setErrorMsg('');
    setIsProcessing(true);
    setProcessingLabel('Recortando...');

    try {
      // 1. Get the cropped canvas (max 1024px)
      const croppedCanvas = cropper.getCroppedCanvas({
        maxWidth: 1024,
        maxHeight: 1024,
        fillColor: '#ffffff',
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
      });

      if (!croppedCanvas || !croppedCanvas.width || !croppedCanvas.height) {
        throw new Error('No se pudo recortar la imagen. Prueba a seleccionarla de nuevo (JPG o PNG).');
      }

      // 2. Create a temporary canvas to apply white background + brightness/contrast filters
      const finalCanvas = document.createElement('canvas');
      finalCanvas.width = croppedCanvas.width;
      finalCanvas.height = croppedCanvas.height;
      const ctx = finalCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('No se pudo inicializar el editor de imagen en este navegador.');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, finalCanvas.width, finalCanvas.height);

      if (brightness !== 0 || contrast !== 0) {
        const bValue = 100 + brightness;
        const cValue = 100 + contrast;
        ctx.filter = `brightness(${bValue}%) contrast(${cValue}%)`;
      }

      ctx.drawImage(croppedCanvas, 0, 0);

      // 3. Export as JPEG Blob (already resized <= 1024px, quality 0.84 -> no double compression)
      const blob = await new Promise((resolve, reject) => {
        finalCanvas.toBlob(
          (result) => {
            finalCanvas.width = 0;
            finalCanvas.height = 0;
            croppedCanvas.width = 0;
            croppedCanvas.height = 0;
            if (!result) {
              reject(new Error('No se pudo generar la imagen final (memoria insuficiente en el dispositivo).'));
              return;
            }
            resolve(result);
          },
          'image/jpeg',
          0.84
        );
      });

      setProcessingLabel('Subiendo foto...');
      await onSave(blob);
      setIsProcessing(false);
    } catch (err) {
      console.error('Error processing/uploading image:', err);
      setIsProcessing(false);
      setErrorMsg(err?.message || 'Error al procesar o subir la imagen.');
    }
  };

  const modalContent = (
    <div className="image-editor-backdrop fade-in" role="dialog" aria-modal="true" aria-label="Editar Foto">
      <div className="image-editor-header">
        <h2 className="image-editor-title">Editar Foto</h2>
        <button
          type="button"
          onClick={onCancel}
          disabled={isProcessing}
          className="p-2 opacity-60 hover:opacity-100 disabled:opacity-30"
          aria-label="Cerrar editor"
        >
          <X size={24} />
        </button>
      </div>

      <div className="image-editor-body">
        <div
          className="cropper-container-wrapper shadow-2xl"
          style={{
            '--brightness': `${100 + brightness}%`,
            '--contrast': `${100 + contrast}%`,
          }}
        >
          <Cropper
            src={image}
            style={{ height: '100%', width: '100%' }}
            initialAspectRatio={aspectRatio}
            aspectRatio={activeAspect}
            guides={true}
            ref={cropperRef}
            viewMode={1}
            dragMode="move"
            autoCropArea={0.96}
            background={false}
            responsive={true}
            checkOrientation={false}
            ready={() => {
              setIsImageReady(true);
              setErrorMsg('');
            }}
          />
          {(!isImageReady || isProcessing) && (
            <div className="editor-processing-overlay">
              <div className="w-10 h-10 border-4 border-white/20 border-t-white rounded-full animate-spin mb-3" />
              <span className="text-xs font-black uppercase tracking-widest text-white/80">
                {!isImageReady ? 'Cargando imagen...' : processingLabel}
              </span>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="editor-error-banner" role="alert">
            {errorMsg}
          </div>
        )}

        <div className="editor-controls">
          <div className="aspect-controls" role="group" aria-label="Proporción de recorte">
            {ASPECT_PRESETS.map((preset) => {
              const isSelected = Number.isNaN(preset.value)
                ? Number.isNaN(activeAspect)
                : Math.abs((activeAspect || 0) - preset.value) < 0.02;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={!isImageReady || isProcessing}
                  onClick={() => handleAspectChange(preset.value)}
                  className={`aspect-btn ${isSelected ? 'active' : ''}`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="rotation-controls">
            <button
              type="button"
              onClick={rotateLeft}
              disabled={!isImageReady || isProcessing}
              className="rotate-btn"
            >
              <RotateCcw size={18} /> 90° Izq
            </button>
            <button
              type="button"
              onClick={rotateRight}
              disabled={!isImageReady || isProcessing}
              className="rotate-btn"
            >
              <RotateCw size={18} /> 90° Der
            </button>
          </div>

          <div className="control-group">
            <div className="control-label-wrapper">
              <span className="control-label flex items-center gap-2">
                <Sun size={14} /> Brillo
              </span>
              <span className="control-value">{brightness > 0 ? '+' : ''}{brightness}%</span>
            </div>
            <input
              type="range"
              min="-100"
              max="100"
              value={brightness}
              disabled={isProcessing}
              onChange={(e) => setBrightness(Number(e.target.value))}
              className="editor-slider"
            />
          </div>

          <div className="control-group">
            <div className="control-label-wrapper">
              <span className="control-label flex items-center gap-2">
                <Contrast size={14} /> Contraste
              </span>
              <span className="control-value">{contrast > 0 ? '+' : ''}{contrast}%</span>
            </div>
            <input
              type="range"
              min="-100"
              max="100"
              value={contrast}
              disabled={isProcessing}
              onChange={(e) => setContrast(Number(e.target.value))}
              className="editor-slider"
            />
          </div>
        </div>
      </div>

      <div className="image-editor-footer">
        <button
          type="button"
          onClick={onCancel}
          disabled={isProcessing}
          className="editor-btn-cancel"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={handleApply}
          className="editor-btn-apply"
          disabled={!isImageReady || isProcessing}
        >
          {!isProcessing && <Check size={20} />}
          <span>{isProcessing ? processingLabel : 'Aplicar y Subir'}</span>
        </button>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
}
