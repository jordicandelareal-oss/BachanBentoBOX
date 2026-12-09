import React, { useId, useState } from 'react';
import './BaChanCalligraphyAnim.css';

/**
 * Trazos vectoriales de máscara calibrados al píxel sobre public/bachan-wordmark-white.png
 * (aspecto nativo 960×132 -> viewBox 0 0 1000 138, cobertura 100 % verificada).
 * Secuencia natural de escritura manual en 1,80 s totales:
 *   - BaChan:   0.00s – 0.62s
 *   - Teishoku: 0.64s – 1.28s (T vertical -> T travesaño, i tallo -> i punto)
 *   - Izakaya:  1.30s – 1.80s (incluyendo descendente completa de la "y")
 */
const CALLIGRAPHY_STROKES = [
  // ── BaChan (0.00s – 0.62s) ──────────────────────────────────────────────────
  { id: 'B-stem',  d: 'M 30 24 L 22 86', sw: 28, delay: 0.00, dur: 0.07 },
  { id: 'B-bowls', d: 'M 22 33 C 48 20, 68 30, 56 46 C 48 56, 36 56, 46 57 C 72 60, 68 86, 22 84', sw: 28, delay: 0.06, dur: 0.11 },
  { id: 'a1',      d: 'M 103 44 C 82 36, 68 62, 72 80 C 76 90, 96 72, 102 52 L 98 84', sw: 28, delay: 0.16, dur: 0.09 },
  { id: 'C',       d: 'M 157 38 C 142 20, 118 32, 118 62 C 118 88, 142 90, 158 74', sw: 30, delay: 0.24, dur: 0.09 },
  { id: 'h1-stem', d: 'M 176 12 L 170 88', sw: 28, delay: 0.32, dur: 0.06 },
  { id: 'h1-arch', d: 'M 173 60 C 184 36, 206 38, 201 64 L 198 86', sw: 28, delay: 0.37, dur: 0.07 },
  { id: 'a2',      d: 'M 244 46 C 224 36, 210 62, 214 82 C 218 90, 238 72, 244 52 L 241 84', sw: 28, delay: 0.43, dur: 0.09 },
  { id: 'n-stem',  d: 'M 263 40 L 258 84', sw: 28, delay: 0.51, dur: 0.05 },
  { id: 'n-arch',  d: 'M 262 56 C 276 36, 296 40, 292 64 L 290 84', sw: 28, delay: 0.55, dur: 0.07 },

  // ── Teishoku (0.64s – 1.28s) ────────────────────────────────────────────────
  { id: 'T-stem',  d: 'M 346 13 L 336 92', sw: 30, delay: 0.64, dur: 0.07 },
  { id: 'T-bar',   d: 'M 322 52 L 366 49', sw: 26, delay: 0.70, dur: 0.06 },
  { id: 'e',       d: 'M 366 64 C 384 62, 398 46, 386 40 C 370 38, 360 66, 368 82 C 376 90, 394 82, 399 74', sw: 28, delay: 0.75, dur: 0.08 },
  { id: 'i-stem',  d: 'M 412 42 L 407 88', sw: 26, delay: 0.82, dur: 0.05 },
  { id: 'i-dot',   d: 'M 414 16 L 417 22', sw: 26, delay: 0.87, dur: 0.04 },
  { id: 's',       d: 'M 459 42 C 442 36, 430 44, 436 56 C 446 66, 460 72, 450 84 C 440 92, 428 90, 424 88', sw: 28, delay: 0.90, dur: 0.08 },
  { id: 'h2-stem', d: 'M 476 12 L 470 88', sw: 28, delay: 0.97, dur: 0.05 },
  { id: 'h2-arch', d: 'M 473 60 C 486 38, 506 40, 502 64 L 500 84', sw: 28, delay: 1.01, dur: 0.06 },
  { id: 'o',       d: 'M 538 42 C 520 38, 514 66, 520 82 C 528 92, 548 76, 548 56 C 548 44, 542 42, 534 42', sw: 30, delay: 1.06, dur: 0.07 },
  { id: 'k1-stem', d: 'M 564 13 L 558 88', sw: 30, delay: 1.12, dur: 0.05 },
  { id: 'k1-arms', d: 'M 586 42 L 564 64 L 584 88', sw: 28, delay: 1.16, dur: 0.06 },
  { id: 'u',       d: 'M 604 42 L 602 74 C 602 90, 624 84, 634 62 L 634 42 L 634 86', sw: 28, delay: 1.20, dur: 0.08 },

  // ── Izakaya (1.30s – 1.80s) ─────────────────────────────────────────────────
  { id: 'I',       d: 'M 716 26 L 712 90', sw: 30, delay: 1.30, dur: 0.06 },
  { id: 'z',       d: 'M 734 46 L 766 42 L 736 82 L 770 80', sw: 28, delay: 1.35, dur: 0.08 },
  { id: 'a3',      d: 'M 808 44 C 788 36, 774 62, 778 82 C 782 90, 802 72, 808 52 L 806 84', sw: 28, delay: 1.42, dur: 0.07 },
  { id: 'k2-stem', d: 'M 831 12 L 824 88', sw: 30, delay: 1.48, dur: 0.05 },
  { id: 'k2-arms', d: 'M 854 42 L 830 64 L 850 88', sw: 28, delay: 1.52, dur: 0.06 },
  { id: 'a4',      d: 'M 894 44 C 874 36, 860 62, 864 82 C 868 90, 888 72, 894 52 L 892 84', sw: 28, delay: 1.57, dur: 0.07 },
  { id: 'y-left',  d: 'M 910 42 L 916 68', sw: 30, delay: 1.63, dur: 0.05 },
  { id: 'y-desc',  d: 'M 940 42 L 918 76 L 918 124', sw: 32, delay: 1.67, dur: 0.08 },
  { id: 'a5',      d: 'M 980 44 C 960 36, 946 62, 950 82 C 954 90, 974 72, 980 52 L 978 84', sw: 28, delay: 1.72, dur: 0.08 },
];

export default function BaChanCalligraphyAnim({
  className = '',
  replayKey = 0,
  allowClickReplay = true,
}) {
  const reactId = useId().replace(/:/g, '');
  const [internalReplay, setInternalReplay] = useState(0);
  const animCycle = `${replayKey}-${internalReplay}`;
  const maskId = `bachan-brush-reveal-mask-${reactId}`;

  const handleReplay = () => {
    if (!allowClickReplay) return;
    setInternalReplay((n) => n + 1);
  };

  return (
    <div
      className={`bachan-calligraphy-wrap ${allowClickReplay ? 'is-clickable' : ''} ${className}`}
      onClick={handleReplay}
      title={allowClickReplay ? 'BaChan Teishoku Izakaya (toca para repetir caligrafía)' : 'BaChan Teishoku Izakaya'}
    >
      <svg
        key={animCycle}
        viewBox="0 0 1000 138"
        preserveAspectRatio="xMidYMid meet"
        className="bachan-calligraphy-svg"
        role="img"
        aria-label="BaChan Teishoku Izakaya"
      >
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="1000"
            height="138"
          >
            <rect x="0" y="0" width="1000" height="138" fill="black" />
            {CALLIGRAPHY_STROKES.map((s) => (
              <path
                key={s.id}
                d={s.d}
                pathLength="100"
                strokeWidth={s.sw}
                className="bachan-brush-stroke"
                style={{
                  animationDuration: `${s.dur}s`,
                  animationDelay: `${s.delay}s`,
                }}
              />
            ))}
          </mask>
        </defs>

        <image
          href="/bachan-wordmark-white.png"
          x="0"
          y="0"
          width="1000"
          height="138"
          preserveAspectRatio="xMidYMid meet"
          mask={`url(#${maskId})`}
        />
      </svg>
    </div>
  );
}
