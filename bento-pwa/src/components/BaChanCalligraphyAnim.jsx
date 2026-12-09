import React, { useEffect, useRef, useState } from 'react';
import './BaChanCalligraphyAnim.css';

const VIDEO_SRC = '/bachan-wordmark-anim.mp4';
const FALLBACK_PNG_SRC = '/bachan-wordmark-white.png';

/**
 * Animación caligráfica "BaChan Teishoku Izakaya" mediante vídeo H.264 optimizado
 * (1280×296, 2,17 s, fondo negro puro #000000 + tinta blanca #FFFFFF) compuesto
 * con `mix-blend-mode: screen` para fundirse con transparencia visual real sobre
 * el azul noche de la app.
 *
 * - Reproduce 1 sola vez al entrar (sin loop infinito) y queda fijo en el último fotograma nítido.
 * - Al tocar el logo o la firma, reinicia limpiamente desde 0 s.
 * - Con `prefers-reduced-motion: reduce` o bloqueo de autoplay (ej. iOS Bajo Consumo),
 *   muestra directamente el PNG transparente `/bachan-wordmark-white.png`.
 */
export default function BaChanCalligraphyAnim({
  className = '',
  replayKey = 0,
  allowClickReplay = true,
}) {
  const videoRef = useRef(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [videoFailed, setVideoFailed] = useState(false);
  const [internalReplay, setInternalReplay] = useState(0);

  // Escuchar cambios dinámicos en la preferencia de movimiento reducido del sistema
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Reproducir desde el inicio al montar o cuando se solicita repetir la animación
  useEffect(() => {
    if (prefersReducedMotion || videoFailed) return;
    const el = videoRef.current;
    if (!el) return;

    el.muted = true;
    try {
      el.currentTime = 0;
    } catch {
      // Si el vídeo aún no tiene metadatos cargados, arrancará en 0 por defecto
    }

    const playPromise = el.play?.();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // En iOS Modo Bajo Consumo o políticas estrictas, caer limpiamente al PNG nítido
        if (el.currentTime === 0 && el.paused) {
          setVideoFailed(true);
        }
      });
    }
  }, [replayKey, internalReplay, prefersReducedMotion, videoFailed]);

  const handleReplay = () => {
    if (!allowClickReplay || prefersReducedMotion) return;
    if (videoFailed) {
      setVideoFailed(false);
    }
    setInternalReplay((n) => n + 1);
  };

  const showStaticFallback = prefersReducedMotion || videoFailed;

  return (
    <div
      className={`bachan-calligraphy-wrap ${allowClickReplay && !prefersReducedMotion ? 'is-clickable' : ''} ${className}`}
      onClick={handleReplay}
      title={
        allowClickReplay && !prefersReducedMotion
          ? 'BaChan Teishoku Izakaya (toca para repetir caligrafía)'
          : 'BaChan Teishoku Izakaya'
      }
    >
      {showStaticFallback ? (
        <img
          src={FALLBACK_PNG_SRC}
          alt="BaChan Teishoku Izakaya"
          className="bachan-calligraphy-fallback"
          draggable="false"
        />
      ) : (
        <video
          ref={videoRef}
          src={VIDEO_SRC}
          autoPlay
          muted
          playsInline
          preload="auto"
          width={1280}
          height={296}
          className="bachan-calligraphy-video"
          aria-label="BaChan Teishoku Izakaya"
          onError={() => setVideoFailed(true)}
        />
      )}
    </div>
  );
}
