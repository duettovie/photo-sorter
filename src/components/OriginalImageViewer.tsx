import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DriveClient, DriveFile } from '../drive';
import type { ShootingInfo } from '../logic/photoMeta';
import {
  clamp,
  clampZoomScale,
  computeMinimapBoxSize,
  computeZoomMetrics,
  ZOOM_MIN_SCALE,
  ZOOM_PRESET_SCALES,
} from '../logic/zoomViewport';
import { ZoomIcon } from './CameraIcons';

interface OriginalImageViewerProps {
  driveClient: DriveClient;
  file: DriveFile;
  shootingInfo?: ShootingInfo | null;
  /** 可傳入共用的完整 JPG Blob 快取讀取函式；未傳時直接呼叫 driveClient.downloadFileBlob */
  loadOriginalBlob?: (fileId: string, signal?: AbortSignal) => Promise<Blob>;
  onClose: () => void;
}

const DOUBLE_TAP_WINDOW_MS = 320;
const TAP_MOVE_TOLERANCE_PX = 12;
const INITIAL_ZOOM_SCALE = 2;

interface ActivePointer {
  x: number;
  y: number;
}

export function OriginalImageViewer({
  driveClient,
  file,
  shootingInfo,
  loadOriginalBlob,
  onClose,
}: OriginalImageViewerProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [scale, setScale] = useState<number>(INITIAL_ZOOM_SCALE);
  const [focus, setFocus] = useState({ x: 0.5, y: 0.5 });
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
  }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  });
  const [isDragging, setIsDragging] = useState(false);

  const screenRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);

  // 多指捏合與單指拖曳追蹤
  const activePointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startFocusX: number;
    startFocusY: number;
    moved: boolean;
  } | null>(null);
  const pinchStateRef = useRef<{
    startDist: number;
    startScale: number;
  } | null>(null);
  const miniDraggingRef = useRef(false);
  const lastTapTimeRef = useRef(0);

  // 下載原始 JPG（優先使用共用快取）並在關閉／切換檔案時確實 revoke blob URL
  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;
    let active = true;

    setIsLoading(true);
    setError(null);
    setBlobUrl(null);
    setNaturalSize(null);
    setScale(INITIAL_ZOOM_SCALE);
    setFocus({ x: 0.5, y: 0.5 });

    const fetcher = loadOriginalBlob
      ? loadOriginalBlob(file.id, controller.signal)
      : driveClient.downloadFileBlob(file.id, controller.signal);

    void fetcher
      .then((blob) => {
        if (!active) {
          return;
        }
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof Error ? err.message : '下載原始圖片時發生錯誤。';
        setError(message);
        setIsLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [driveClient, file.id, loadOriginalBlob, reloadNonce]);

  // 追蹤容器實際尺寸，確保縮放與小地圖計算精準
  useEffect(() => {
    const updateSize = () => {
      const el = screenRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    window.addEventListener('resize', updateSize);
    if (typeof ResizeObserver !== 'undefined' && screenRef.current) {
      const ro = new ResizeObserver(updateSize);
      ro.observe(screenRef.current);
      return () => {
        ro.disconnect();
        window.removeEventListener('resize', updateSize);
      };
    }
    return () => {
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  const metrics = useMemo(() => {
    if (!naturalSize) {
      return null;
    }
    return computeZoomMetrics({
      viewportWidth: viewportSize.width,
      viewportHeight: viewportSize.height,
      naturalWidth: naturalSize.width,
      naturalHeight: naturalSize.height,
      scale,
      focusX: focus.x,
      focusY: focus.y,
    });
  }, [focus.x, focus.y, naturalSize, scale, viewportSize.height, viewportSize.width]);

  const effectiveFocusX = metrics ? metrics.focusX : focus.x;
  const effectiveFocusY = metrics ? metrics.focusY : focus.y;

  const applyScale = useCallback((nextScale: number) => {
    const clamped = clampZoomScale(nextScale);
    setScale(clamped);
    if (clamped <= ZOOM_MIN_SCALE) {
      setFocus({ x: 0.5, y: 0.5 });
    }
  }, []);

  const resetView = useCallback(() => {
    setScale(1);
    setFocus({ x: 0.5, y: 0.5 });
  }, []);

  // 放大檢視獨佔最上層鍵盤（capture 階段攔截，避免事件外洩到分類畫面）
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      if (event.key === 'Escape' || event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        event.stopPropagation();
        setScale((prev) => clampZoomScale(prev + 0.5));
        return;
      }

      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        event.stopPropagation();
        setScale((prev) => {
          const next = clampZoomScale(prev - 0.5);
          if (next <= 1) {
            setFocus({ x: 0.5, y: 0.5 });
          }
          return next;
        });
        return;
      }

      if (event.key === '0') {
        event.preventDefault();
        event.stopPropagation();
        resetView();
        return;
      }

      if (
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown'
      ) {
        event.preventDefault();
        event.stopPropagation();
        const step = 0.06;
        setFocus((prev) => ({
          x: clamp(
            prev.x +
              (event.key === 'ArrowRight'
                ? step
                : event.key === 'ArrowLeft'
                  ? -step
                  : 0),
            0,
            1,
          ),
          y: clamp(
            prev.y +
              (event.key === 'ArrowDown'
                ? step
                : event.key === 'ArrowUp'
                  ? -step
                  : 0),
            0,
            1,
          ),
        }));
        return;
      }

      // 其他分類按鍵在放大檢視開著時一律攔截，不影響底層畫面
      if (
        event.key === ' ' ||
        event.key === 'z' ||
        event.key === 'Z' ||
        event.key === 'd' ||
        event.key === 'D' ||
        event.key === 'i' ||
        event.key === 'I' ||
        event.key === 'h' ||
        event.key === 'H' ||
        event.key === 'm' ||
        event.key === 'M'
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose, resetView]);

  // 滾輪縮放（使用非 passive 監聽以確保 preventDefault 生效）
  useEffect(() => {
    const el = screenRef.current;
    if (!el) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.18 : 1 / 1.18;
      setScale((prev) => {
        const next = clampZoomScale(prev * factor);
        if (next <= 1) {
          setFocus({ x: 0.5, y: 0.5 });
        }
        return next;
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, []);

  const handleToggleDoubleTapZoom = useCallback(() => {
    setScale((prev) => {
      if (prev > 1.2) {
        setFocus({ x: 0.5, y: 0.5 });
        return 1;
      }
      return 4;
    });
  }, []);

  // 主畫布 Pointer Events：滑鼠拖曳、單指拖曳、雙指捏合縮放、雙擊切換
  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    activePointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    if (activePointersRef.current.size === 2) {
      const points = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      pinchStateRef.current = {
        startDist: Math.max(1, dist),
        startScale: scale,
      };
      panStateRef.current = null;
      setIsDragging(false);
      return;
    }

    if (activePointersRef.current.size === 1) {
      pinchStateRef.current = null;
      panStateRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startFocusX: effectiveFocusX,
        startFocusY: effectiveFocusY,
        moved: false,
      };
      if (scale > 1) {
        setIsDragging(true);
      }
    }
  };

  const handleStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(event.pointerId)) {
      return;
    }
    activePointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    // 雙指捏合縮放
    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const points = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      const ratio = dist / pinchStateRef.current.startDist;
      applyScale(pinchStateRef.current.startScale * ratio);
      return;
    }

    // 單指／滑鼠拖曳平移
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (Math.hypot(dx, dy) > TAP_MOVE_TOLERANCE_PX) {
      pan.moved = true;
    }

    if (!metrics || scale <= 1) {
      return;
    }

    const nextX = clamp(pan.startFocusX - dx / (metrics.baseWidth * scale), 0, 1);
    const nextY = clamp(pan.startFocusY - dy / (metrics.baseHeight * scale), 0, 1);
    setFocus({ x: nextX, y: nextY });
  };

  const handleStagePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }

    const pan = panStateRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      panStateRef.current = null;
      setIsDragging(false);

      if (event.type === 'pointerup' && !pan.moved) {
        const now = performance.now();
        if (now - lastTapTimeRef.current <= DOUBLE_TAP_WINDOW_MS) {
          lastTapTimeRef.current = 0;
          handleToggleDoubleTapZoom();
        } else {
          lastTapTimeRef.current = now;
        }
      }
    }
  };

  // 小地圖點擊與拖曳直接定位
  const updateFocusFromMinimap = useCallback((clientX: number, clientY: number) => {
    const mapEl = minimapRef.current;
    if (!mapEl) return;
    const rect = mapEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nextX = clamp((clientX - rect.left) / rect.width, 0, 1);
    const nextY = clamp((clientY - rect.top) / rect.height, 0, 1);
    setFocus({ x: nextX, y: nextY });
  }, []);

  const handleMinimapPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    miniDraggingRef.current = true;
    updateFocusFromMinimap(event.clientX, event.clientY);
  };

  const handleMinimapPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!miniDraggingRef.current) return;
    event.stopPropagation();
    updateFocusFromMinimap(event.clientX, event.clientY);
  };

  const handleMinimapPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!miniDraggingRef.current) return;
    event.stopPropagation();
    miniDraggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const minimapSize = useMemo(() => {
    if (!naturalSize) {
      return null;
    }
    const isCompact = viewportSize.width <= 1220;
    return computeMinimapBoxSize(
      naturalSize.width,
      naturalSize.height,
      isCompact ? 174 : 204,
      isCompact ? 116 : 136,
    );
  }, [naturalSize, viewportSize.width]);

  const metaSummary = useMemo(() => {
    const parts: string[] = [];
    if (naturalSize) {
      parts.push(`${naturalSize.width} × ${naturalSize.height}`);
    } else if (shootingInfo && shootingInfo.dimensions !== '—') {
      parts.push(shootingInfo.dimensions);
    }
    if (shootingInfo) {
      if (shootingInfo.shutterSpeed !== '—') parts.push(shootingInfo.shutterSpeed);
      if (shootingInfo.aperture !== '—') parts.push(shootingInfo.aperture);
      if (shootingInfo.iso !== '—') parts.push(shootingInfo.iso);
      if (shootingInfo.exposureBias !== '—') parts.push(shootingInfo.exposureBias);
      if (shootingInfo.focalLengthDetail !== '—') {
        parts.push(shootingInfo.focalLengthDetail);
      }
    }
    return parts.join(' · ');
  }, [naturalSize, shootingInfo]);

  const magLabel = `×${scale.toFixed(1)}`;
  const transformStyle = metrics
    ? `translate3d(${metrics.translateX.toFixed(1)}px, ${metrics.translateY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
    : `scale(${scale.toFixed(3)})`;

  return (
    <div
      ref={screenRef}
      className={`cam-zoom-screen ${isDragging ? 'is-dragging' : ''} ${scale <= 1 ? 'is-fit' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`原圖放大檢視：${file.name}`}
    >
      <div
        className="cam-zoom-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerEnd}
        onPointerCancel={handleStagePointerEnd}
      >
        {isLoading && (
          <div className="cam-zoom-status">
            <div className="sort-spinner" aria-hidden="true" />
            <div>正在從 Google Drive 下載原始 JPG…</div>
          </div>
        )}

        {error && (
          <div
            className="cam-zoom-status cam-zoom-error"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div>原圖下載失敗：{error}</div>
            <button
              type="button"
              className="cam-zoom-retry-btn"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              重試下載
            </button>
          </div>
        )}

        {!isLoading && !error && blobUrl && (
          <>
            <img
              src={blobUrl}
              alt={file.name}
              draggable={false}
              className="cam-zoom-img"
              style={{ transform: transformStyle }}
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  });
                }
              }}
            />
            {scale > 1.2 && <div className="cam-focus-cross" aria-hidden="true" />}
          </>
        )}
      </div>

      <div className="cam-zoom-osd">
        <div className="cam-zoom-top">
          <div className="cam-zoom-tl">
            <div className="cam-zoom-tl-main">
              <span>{file.name}</span>
              <span className="cam-orig-badge">ORIGINAL 1:1</span>
            </div>
            {metaSummary && <div className="cam-zoom-tl-sub">{metaSummary}</div>}
          </div>

          <div
            className="cam-zoom-tr"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="cam-mag-readout">
              <ZoomIcon className="cam-ic cam-ic-lg" />
              <span>{magLabel}</span>
            </div>
            <div className="cam-mag-btns">
              {ZOOM_PRESET_SCALES.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`cam-mag-btn ${Math.abs(scale - preset) < 0.15 ? 'active' : ''}`}
                  disabled={isLoading || Boolean(error)}
                  onClick={() => applyScale(preset)}
                >
                  ×{preset}
                </button>
              ))}
              <button
                type="button"
                className="cam-zoom-exit-btn"
                onClick={onClose}
              >
                返回 [F/ESC]
              </button>
            </div>
          </div>
        </div>

        <div className="cam-zoom-bottom">
          <div className="cam-zoom-bl">
            <div className="cam-zoom-coords">
              VIEW CENTER · X: {Math.round(effectiveFocusX * 100)}% · Y:{' '}
              {Math.round(effectiveFocusY * 100)}%
            </div>
            <div className="cam-zoom-keys">
              拖曳平移 · 滾輪／雙指／[+][-] 縮放 · 點小地圖跳轉 · [0] 重設 · [F/ESC] 離開
            </div>
          </div>

          {!isLoading && !error && blobUrl && naturalSize && metrics && minimapSize && (
            <div
              className="cam-minimap-wrap"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="cam-minimap-head">
                <span>NAVIGATOR</span>
                <span className="cam-minimap-mag">{magLabel}</span>
              </div>
              <div
                ref={minimapRef}
                className="cam-minimap"
                style={{
                  width: `${minimapSize.width}px`,
                  height: `${minimapSize.height}px`,
                }}
                title="點擊或拖曳移動檢視位置"
                onPointerDown={handleMinimapPointerDown}
                onPointerMove={handleMinimapPointerMove}
                onPointerUp={handleMinimapPointerEnd}
                onPointerCancel={handleMinimapPointerEnd}
              >
                <img src={blobUrl} alt="位置小地圖" draggable={false} />
                <div
                  className="cam-minimap-rect"
                  style={{
                    left: `${metrics.minimapLeftPct.toFixed(2)}%`,
                    top: `${metrics.minimapTopPct.toFixed(2)}%`,
                    width: `${metrics.minimapWidthPct.toFixed(2)}%`,
                    height: `${metrics.minimapHeightPct.toFixed(2)}%`,
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
