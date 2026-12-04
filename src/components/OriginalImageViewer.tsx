import { useCallback, useEffect, useRef, useState } from 'react';
import type { DriveClient, DriveFile } from '../drive';

interface OriginalImageViewerProps {
  driveClient: DriveClient;
  file: DriveFile;
  onClose: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const DOUBLE_TAP_WINDOW_MS = 320;
const TAP_MOVE_TOLERANCE_PX = 12;

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

export function OriginalImageViewer({
  driveClient,
  file,
  onClose,
}: OriginalImageViewerProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const dragStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const touchTapRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const lastTouchTapTimeRef = useRef<number>(0);

  // 下載原始 JPG 並在關閉／切換檔案時確實 revoke blob URL 與中止請求
  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;
    let active = true;

    setIsLoading(true);
    setError(null);
    setBlobUrl(null);
    setScale(1);
    setOffset({ x: 0, y: 0 });

    void driveClient
      .downloadFileBlob(file.id, controller.signal)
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
  }, [driveClient, file.id, reloadNonce]);

  // 按 F 或 Esc 關閉原圖檢視器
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
        setScale((prev) => clampScale(prev * 1.25));
      } else if (event.key === '-') {
        event.preventDefault();
        setScale((prev) => {
          const next = clampScale(prev / 1.25);
          if (next === 1) {
            setOffset({ x: 0, y: 0 });
          }
          return next;
        });
      } else if (event.key === '0') {
        event.preventDefault();
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const applyScale = useCallback((nextScale: number) => {
    const clamped = clampScale(nextScale);
    setScale(clamped);
    if (clamped <= 1) {
      setOffset({ x: 0, y: 0 });
    }
  }, []);

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2;
    applyScale(scale * factor);
  };

  const handleDoubleClick = () => {
    if (scale > 1.1) {
      applyScale(1);
    } else {
      applyScale(2.5);
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse') {
      touchTapRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
      };
    }

    if (scale <= 1) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const tap = touchTapRef.current;
    if (tap && tap.pointerId === event.pointerId) {
      if (
        Math.hypot(event.clientX - tap.startX, event.clientY - tap.startY) >
        TAP_MOVE_TOLERANCE_PX
      ) {
        tap.moved = true;
      }
    }

    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) {
      return;
    }
    setOffset({
      x: start.originX + (event.clientX - start.startX),
      y: start.originY + (event.clientY - start.startY),
    });
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const tap = touchTapRef.current;
    if (tap && tap.pointerId === event.pointerId) {
      touchTapRef.current = null;
      if (event.type === 'pointerup' && !tap.moved) {
        const now = performance.now();
        if (now - lastTouchTapTimeRef.current <= DOUBLE_TAP_WINDOW_MS) {
          lastTouchTapTimeRef.current = 0;
          handleDoubleClick();
        } else {
          lastTouchTapTimeRef.current = now;
        }
      }
    }

    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragStartRef.current = null;
    setIsDragging(false);
  };

  return (
    <div
      className="original-viewer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`原圖檢視：${file.name}`}
    >
      <div className="original-viewer-toolbar">
        <div className="original-viewer-title">
          <strong>{file.name}</strong>
          <span className="original-viewer-hint">
            滾輪或按鈕縮放、放大後可拖曳檢查對焦（F / Esc 關閉）
          </span>
        </div>

        <div className="original-viewer-controls">
          <button
            type="button"
            className="sort-tool-btn"
            onClick={() => applyScale(scale / 1.35)}
            disabled={isLoading || scale <= MIN_SCALE}
            aria-label="縮小"
          >
            −
          </button>
          <span className="original-zoom-readout">{Math.round(scale * 100)}%</span>
          <button
            type="button"
            className="sort-tool-btn"
            onClick={() => applyScale(scale * 1.35)}
            disabled={isLoading || scale >= MAX_SCALE}
            aria-label="放大"
          >
            ＋
          </button>
          <button
            type="button"
            className="sort-tool-btn"
            onClick={() => applyScale(1)}
            disabled={isLoading || scale === 1}
          >
            符合視窗
          </button>
          <button
            type="button"
            className="sort-tool-btn"
            onClick={() => applyScale(2.5)}
            disabled={isLoading}
          >
            250%
          </button>
          <button
            type="button"
            className="sort-tool-btn sort-tool-btn-close"
            onClick={onClose}
          >
            關閉 (Esc)
          </button>
        </div>
      </div>

      <div
        className={`original-viewer-canvas ${scale > 1 ? (isDragging ? 'is-grabbing' : 'is-grabbable') : ''}`}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        {isLoading && (
          <div className="original-viewer-status">
            <div className="sort-spinner" aria-hidden="true" />
            <div>正在從 Google Drive 下載原始 JPG…</div>
          </div>
        )}

        {error && (
          <div className="original-viewer-status original-viewer-error">
            <div>原圖下載失敗：{error}</div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              重試下載
            </button>
          </div>
        )}

        {!isLoading && !error && blobUrl && (
          <img
            src={blobUrl}
            alt={file.name}
            draggable={false}
            className="original-viewer-img"
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            }}
          />
        )}
      </div>
    </div>
  );
}
