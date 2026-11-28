import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { playPreloaderOpen, playPreloaderReady } from '../../lib/sound';

const STORAGE_KEY = 'bifrost_preloader_seen';
const LOGO_SRC = '/logos/bifrost-white.png';

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInCubic(t: number) {
  return t * t * t;
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeInOutSine(t: number) {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

function shouldShowPreloader() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
    if (window.sessionStorage.getItem(STORAGE_KEY) === '1') {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

export function BifrostPreloader() {
  const [visible, setVisible] = useState<boolean>(() => shouldShowPreloader());
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() =>
    typeof window !== 'undefined'
      ? { w: window.innerWidth, h: window.innerHeight }
      : { w: 1280, h: 800 }
  );

  const overlayRef = useRef<HTMLDivElement>(null);
  const solidWrapRef = useRef<HTMLDivElement>(null);
  const shineBeamRef = useRef<HTMLDivElement>(null);
  const maskGroupRef = useRef<SVGGElement>(null);
  const maskLogoRef = useRef<SVGImageElement>(null);
  const dilateRef = useRef<SVGFEMorphologyElement>(null);

  useLayoutEffect(() => {
    if (!visible) return undefined;

    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';

    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);

    return () => {
      document.documentElement.style.overflow = prevOverflow;
      window.removeEventListener('resize', onResize);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible) return undefined;

    let rafId = 0;
    let cancelled = false;
    let started = false;
    let openSoundFired = false;
    let readySoundFired = false;

    const pageContainer = document.querySelector<HTMLElement>('[data-barba="container"]');
    const clearPageTransform = () => {
      if (!pageContainer) return;
      pageContainer.style.transform = '';
      pageContainer.style.transformOrigin = '';
      pageContainer.style.filter = '';
      pageContainer.style.willChange = '';
    };

    if (pageContainer) {
      pageContainer.style.willChange = 'transform, filter';
      pageContainer.style.transformOrigin = '50% 45%';
      pageContainer.style.transform = 'scale(1.06)';
      pageContainer.style.filter = 'brightness(0.88)';
    }

    const finish = () => {
      if (cancelled) return;
      clearPageTransform();
      try {
        window.sessionStorage.setItem(STORAGE_KEY, '1');
      } catch {
        // ignore storage restrictions
      }
      document.documentElement.style.overflow = '';
      setVisible(false);
    };

    const startAnimation = () => {
      if (started || cancelled) return;
      started = true;

      const t0 = performance.now();
      const ENTRANCE_MS = 950;
      const ZOOM_MS = 2150;
      const TOTAL_MS = ENTRANCE_MS + ZOOM_MS;

      const step = (now: number) => {
        if (cancelled) return;
        const elapsed = now - t0;

        const w = window.innerWidth || viewport.w;
        const h = window.innerHeight || viewport.h;
        const cx = w / 2;
        const cy = h / 2;

        let logoScale = 1;
        let solidOpacity = 1;
        let shineX = -130;
        let shineOpacity = 0;
        let maskLogoOpacity = 0;
        let dilateRadius = 0;
        let overlayOpacity = 1;
        let pageScale = 1.06;
        let pageBright = 0.88;

        if (elapsed < ENTRANCE_MS) {
          // Stage 1: Crisp white BIFROST emblem appears on pitch black with luminous prismatic shine sweep
          const appearP = clamp01(elapsed / 520);
          const settleP = clamp01(elapsed / ENTRANCE_MS);
          logoScale = 0.84 + 0.16 * easeOutCubic(appearP) + 0.02 * easeInOutSine(settleP);
          solidOpacity = easeOutCubic(clamp01(elapsed / 420));

          const sweepP = clamp01((elapsed - 120) / 740);
          shineX = -130 + 260 * easeInOutCubic(sweepP);
          shineOpacity = Math.sin(sweepP * Math.PI);

          maskLogoOpacity = 0;
          dilateRadius = 0;
          overlayOpacity = 1;
        } else {
          // Stage 2: Smooth exponential zoom + gradual melt from solid emblem into organic knotwork mask
          if (!openSoundFired) {
            openSoundFired = true;
            playPreloaderOpen();
          }

          const p = clamp01((elapsed - ENTRANCE_MS) / ZOOM_MS);
          const zoomCurve = easeInOutCubic(p);
          logoScale = 1.02 * Math.pow(20, zoomCurve);

          // Gradual crossfade from shining white emblem -> transparent mask window
          const maskIn = easeInOutSine(clamp01(p / 0.30));
          const solidOut = easeInOutSine(clamp01(p / 0.36));
          maskLogoOpacity = maskIn;
          solidOpacity = 1 - solidOut;
          shineOpacity = 0;

          // Organic mask opening: strokes swell gently after the knotwork fills the viewport
          const dilateP = easeInCubic(clamp01((p - 0.62) / 0.32));
          dilateRadius = dilateP * 13;

          // Synced subtle parallax settle on homepage underneath
          const pageP = easeOutCubic(clamp01((p - 0.08) / 0.88));
          pageScale = 1.06 - 0.06 * pageP;
          pageBright = 0.88 + 0.12 * pageP;

          if (!readySoundFired && p >= 0.86) {
            readySoundFired = true;
            playPreloaderReady();
          }

          overlayOpacity = 1 - easeInOutSine(clamp01((p - 0.70) / 0.28));
        }

        if (overlayRef.current) {
          overlayRef.current.style.opacity = `${overlayOpacity}`;
        }
        if (solidWrapRef.current) {
          solidWrapRef.current.style.opacity = `${solidOpacity}`;
          solidWrapRef.current.style.transform = `translate3d(-50%, -50%, 0) scale(${logoScale})`;
        }
        if (shineBeamRef.current) {
          shineBeamRef.current.style.opacity = `${shineOpacity}`;
          shineBeamRef.current.style.transform = `translate3d(${shineX}%, 0, 0) skewX(-20deg)`;
        }
        if (maskGroupRef.current) {
          maskGroupRef.current.setAttribute(
            'transform',
            `translate(${cx} ${cy}) scale(${logoScale})`
          );
        }
        if (maskLogoRef.current) {
          maskLogoRef.current.setAttribute('opacity', `${maskLogoOpacity}`);
        }
        if (dilateRef.current) {
          dilateRef.current.setAttribute('radius', `${dilateRadius.toFixed(2)}`);
        }
        if (pageContainer) {
          pageContainer.style.transform = `scale(${pageScale.toFixed(4)})`;
          pageContainer.style.filter = `brightness(${pageBright.toFixed(3)})`;
        }

        if (elapsed >= TOTAL_MS) {
          finish();
          return;
        }
        rafId = requestAnimationFrame(step);
      };

      rafId = requestAnimationFrame(step);
    };

    const img = new Image();
    img.src = LOGO_SRC;
    const fallbackTimer = window.setTimeout(startAnimation, 350);
    if (typeof img.decode === 'function') {
      img.decode().then(startAnimation).catch(startAnimation);
    } else {
      img.onload = startAnimation;
      img.onerror = startAnimation;
    }

    return () => {
      cancelled = true;
      clearPageTransform();
      window.clearTimeout(fallbackTimer);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [visible]);

  if (!visible) return null;

  const { w, h } = viewport;
  const cx = w / 2;
  const cy = h / 2;
  const baseSize = Math.round(Math.min(196, Math.max(132, Math.min(w, h) * 0.24)));

  return (
    <div
      ref={overlayRef}
      data-slot="bifrost-preloader"
      aria-hidden="true"
      className="fixed inset-0 z-[9999] pointer-events-auto select-none overflow-hidden"
    >
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        shapeRendering="geometricPrecision"
        className="absolute inset-0 w-full h-full block"
      >
        <defs>
          {/* Dilate knotwork strokes organically before mapping opaque white strokes to black mask cutouts */}
          <filter
            id="bifrost-preloader-invert"
            x="-35%"
            y="-35%"
            width="170%"
            height="170%"
            colorInterpolationFilters="sRGB"
          >
            <feMorphology ref={dilateRef} operator="dilate" radius="0" in="SourceAlpha" result="expanded" />
            <feColorMatrix
              in="expanded"
              type="matrix"
              values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1.35 -0.1"
            />
          </filter>

          <mask id="bifrost-preloader-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={w} height={h}>
            <rect x="0" y="0" width={w} height={h} fill="white" />

            <g ref={maskGroupRef} transform={`translate(${cx} ${cy}) scale(0.84)`}>
              {/* Slight -0.01*baseSize vertical alignment centers the zoom on the solid central bridge of the emblem */}
              <image
                ref={maskLogoRef}
                href={LOGO_SRC}
                x={-baseSize / 2}
                y={-baseSize / 2 - baseSize * 0.01}
                width={baseSize}
                height={baseSize}
                opacity="0"
                filter="url(#bifrost-preloader-invert)"
                preserveAspectRatio="xMidYMid meet"
              />
            </g>
          </mask>
        </defs>

        <rect
          x="0"
          y="0"
          width={w}
          height={h}
          fill="#000000"
          mask="url(#bifrost-preloader-mask)"
        />
      </svg>

      {/* Luminous emblem + subtle Bifrost iridescent specular sweep clipped strictly to logo strokes */}
      <div
        ref={solidWrapRef}
        style={{
          width: baseSize,
          height: baseSize,
          left: '50%',
          top: '50%',
          opacity: 0,
          transform: 'translate3d(-50%, -50%, 0) scale(0.84)',
          willChange: 'transform, opacity',
        }}
        className="absolute pointer-events-none flex items-center justify-center"
      >
        <img
          src={LOGO_SRC}
          alt=""
          draggable={false}
          className="w-full h-full object-contain brightness-95 drop-shadow-[0_0_26px_rgba(255,255,255,0.22)]"
        />

        <div
          className="absolute inset-0 overflow-hidden pointer-events-none"
          style={{
            WebkitMaskImage: `url(${LOGO_SRC})`,
            maskImage: `url(${LOGO_SRC})`,
            WebkitMaskSize: 'contain',
            maskSize: 'contain',
            WebkitMaskRepeat: 'no-repeat',
            maskRepeat: 'no-repeat',
            WebkitMaskPosition: 'center',
            maskPosition: 'center',
          }}
        >
          <div
            ref={shineBeamRef}
            style={{
              opacity: 0,
              transform: 'translate3d(-130%, 0, 0) skewX(-20deg)',
              background:
                'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.35) 24%, rgba(165,220,255,0.95) 44%, rgba(255,255,255,1) 52%, rgba(255,225,175,0.9) 62%, rgba(255,255,255,0.35) 78%, transparent 100%)',
              filter: 'blur(3px)',
            }}
            className="w-[72%] h-full"
          />
        </div>
      </div>
    </div>
  );
}

export default BifrostPreloader;
