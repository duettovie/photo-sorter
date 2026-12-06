import { useMemo } from 'react';
import type { DriveFile } from '../drive';
import {
  buildHistogramSvgPath,
  getLuminanceZoneLabel,
  type HistogramData,
} from '../logic/histogram';
import type { PhotoPair } from '../logic/pairing';
import type { ShootingInfo } from '../logic/photoMeta';
import { formatFileSize } from '../logic/storageStats';
import {
  BatteryIcon,
  CardIcon,
  FolderIcon,
  PlayIcon,
  StarIcon,
} from './CameraIcons';

export type HistogramLoadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: HistogramData }
  | { status: 'error' };

export interface DetailViewPanelProps {
  folderName: string;
  sequenceText: string;
  pair: PhotoPair;
  jpgFile?: DriveFile;
  rawFile?: DriveFile;
  qualityLabel: string;
  qualityVariant: 'pair' | 'jpg_only' | 'raw_only';
  rating?: number | null;
  shootingInfo: ShootingInfo | null;
  previewUrl: string | null;
  isPreviewLoading: boolean;
  previewLoadingLabel?: string;
  histogramState: HistogramLoadState;
  syncStatus: 'idle' | 'syncing' | 'error';
  pendingQueueCount: number;
  failedQueueCount: number;
  batteryLevel: 1 | 2 | 3;
  onPreviewError: () => void;
  onCycleDisplay: () => void;
  onOpenMenu: () => void;
  onSyncClick: () => void;
  onOpenZoom?: () => void;
}

function parseBytes(size?: string): number {
  if (!size) return 0;
  const parsed = Number(size);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function formatAspectInfo(width?: number, height?: number): string {
  if (!width || !height) return '—';
  const mp = ((width * height) / 1_000_000).toFixed(1);
  return `${width} × ${height} (${mp} MP)`;
}

export function DetailViewPanel({
  folderName,
  sequenceText,
  pair,
  jpgFile,
  rawFile,
  qualityLabel,
  qualityVariant,
  rating,
  shootingInfo,
  previewUrl,
  isPreviewLoading,
  previewLoadingLabel,
  histogramState,
  syncStatus,
  pendingQueueCount,
  failedQueueCount,
  batteryLevel,
  onPreviewError,
  onCycleDisplay,
  onOpenMenu,
  onSyncClick,
  onOpenZoom,
}: DetailViewPanelProps) {
  const fileSizeLine = useMemo(() => {
    const parts: string[] = [];
    const jpgBytes = parseBytes(jpgFile?.size);
    const rawBytes = parseBytes(rawFile?.size);
    if (jpgFile) {
      parts.push(`JPG: ${jpgBytes > 0 ? formatFileSize(jpgBytes) : '—'}`);
    }
    if (rawFile) {
      parts.push(`ARW: ${rawBytes > 0 ? formatFileSize(rawBytes) : '—'}`);
    }
    if (jpgFile && rawFile && jpgBytes + rawBytes > 0) {
      return `${parts.join(' | ')}（合計 ${formatFileSize(jpgBytes + rawBytes)}）`;
    }
    return parts.join(' | ') || '—';
  }, [jpgFile, rawFile]);

  const histPaths = useMemo(() => {
    if (histogramState.status !== 'ready') {
      return null;
    }
    const { data } = histogramState;
    return {
      y: buildHistogramSvgPath(data.y, 200, 56, 64),
      r: buildHistogramSvgPath(data.r, 200, 56, 64),
      g: buildHistogramSvgPath(data.g, 200, 56, 64),
      b: buildHistogramSvgPath(data.b, 200, 56, 64),
      zone: getLuminanceZoneLabel(data.meanY),
    };
  }, [histogramState]);

  const syncLabel =
    syncStatus === 'error'
      ? '同步失敗'
      : syncStatus === 'syncing'
        ? '搬檔中'
        : '已同步';
  const queueText =
    syncStatus === 'error' ? `${failedQueueCount}!` : String(pendingQueueCount);
  const hasStar = typeof rating === 'number' && rating > 0;

  return (
    <section
      className="cam-detail-view"
      aria-label="詳細資訊模式"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="cam-detail-head">
        <div className="cam-tl-primary cam-detail-title">
          <PlayIcon className="cam-ic cam-ic-sm" />
          <FolderIcon className="cam-ic cam-ic-sm" />
          <span>{sequenceText}</span>
          <span className="cam-folder-name">
            {folderName} / {pair.stem}
          </span>
          {hasStar && (
            <span className="cam-rating-osd" aria-label={`相機評等 ${rating} 星`}>
              <StarIcon className="cam-ic cam-ic-sm" />
              {rating}
            </span>
          )}
        </div>

        <div className="cam-osd-tr cam-detail-head-right">
          <span
            className={`cam-quality-badge ${
              qualityVariant === 'jpg_only'
                ? 'is-jpg'
                : qualityVariant === 'raw_only'
                  ? 'is-raw'
                  : ''
            }`}
          >
            {qualityLabel}
          </span>
          <button
            type="button"
            className={`cam-hw-item ${
              syncStatus === 'syncing'
                ? 'is-syncing'
                : syncStatus === 'error'
                  ? 'is-error'
                  : ''
            }`}
            onClick={onSyncClick}
            title="背景同步狀態"
          >
            <CardIcon className="cam-ic cam-ic-sm" />
            <span className="cam-sub-lbl">{syncLabel}</span>
          </button>
          <div className="cam-hw-item" title="背景待處理動作數">
            <BatteryIcon level={batteryLevel} className="cam-ic cam-ic-batt" />
            <span>{queueText}</span>
          </div>
          <button
            type="button"
            className="cam-osd-key"
            onClick={onCycleDisplay}
          >
            DISP
          </button>
          <button
            type="button"
            className="cam-osd-key is-menu"
            onClick={onOpenMenu}
          >
            MENU [M]
          </button>
        </div>
      </div>

      <div className="cam-detail-grid">
        <div className="cam-detail-left">
          <div
            className="cam-detail-photo-frame"
            onDoubleClick={onOpenZoom}
            title={onOpenZoom ? '雙擊放大檢視原圖' : undefined}
          >
            {isPreviewLoading ? (
              <div className="cam-detail-placeholder">
                <div className="sort-spinner" aria-hidden="true" />
                <span>{previewLoadingLabel ?? '載入預覽中…'}</span>
              </div>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt={pair.stem}
                draggable={false}
                referrerPolicy="no-referrer"
                onError={onPreviewError}
              />
            ) : (
              <div className="cam-detail-placeholder">
                <span>無法載入預覽，仍可直接分類</span>
              </div>
            )}
          </div>
          <div className="cam-detail-meta-strip">
            <span>{fileSizeLine}</span>
            <span>
              {formatAspectInfo(shootingInfo?.width, shootingInfo?.height)}
            </span>
          </div>
        </div>

        <div className="cam-detail-right">
          <div className="cam-box">
            <div className="cam-box-head">
              <span>HISTOGRAM（Y / R / G / B）</span>
              <span className="cam-box-sub">
                {histogramState.status === 'ready'
                  ? `CLIP ${histogramState.data.clipPercent.toFixed(1)}%`
                  : histogramState.status === 'loading'
                    ? '計算中…'
                    : histogramState.status === 'error'
                      ? '無直方圖'
                      : '準備中'}
              </span>
            </div>

            {histogramState.status === 'loading' ||
            histogramState.status === 'idle' ? (
              <div className="cam-hist-grid" aria-label="直方圖計算中">
                {['Y 亮度', 'R', 'G', 'B'].map((ch) => (
                  <div key={ch} className="cam-hist-cell">
                    <div className="cam-hist-lbl">
                      <span>{ch}</span>
                      <span>…</span>
                    </div>
                    <div className="cam-hist-skeleton" />
                  </div>
                ))}
              </div>
            ) : histogramState.status === 'error' || !histPaths ? (
              <div className="cam-hist-empty">無直方圖</div>
            ) : (
              <div className="cam-hist-grid">
                <div className="cam-hist-cell">
                  <div className="cam-hist-lbl">
                    <span>Y 亮度</span>
                    <span>{histPaths.zone}</span>
                  </div>
                  <svg
                    className="cam-hist-svg"
                    viewBox="0 0 200 56"
                    preserveAspectRatio="none"
                    aria-label="亮度直方圖"
                  >
                    <line x1="50" y1="0" x2="50" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="100" y1="0" x2="100" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="150" y1="0" x2="150" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <path d={histPaths.y} fill="rgba(255,255,255,0.88)" />
                  </svg>
                </div>

                <div className="cam-hist-cell">
                  <div className="cam-hist-lbl is-r">
                    <span>R</span>
                    <span>{histogramState.data.meanR}</span>
                  </div>
                  <svg
                    className="cam-hist-svg"
                    viewBox="0 0 200 56"
                    preserveAspectRatio="none"
                    aria-label="紅通道直方圖"
                  >
                    <line x1="50" y1="0" x2="50" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="100" y1="0" x2="100" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="150" y1="0" x2="150" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <path d={histPaths.r} fill="rgba(255,82,82,0.84)" />
                  </svg>
                </div>

                <div className="cam-hist-cell">
                  <div className="cam-hist-lbl is-g">
                    <span>G</span>
                    <span>{histogramState.data.meanG}</span>
                  </div>
                  <svg
                    className="cam-hist-svg"
                    viewBox="0 0 200 56"
                    preserveAspectRatio="none"
                    aria-label="綠通道直方圖"
                  >
                    <line x1="50" y1="0" x2="50" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="100" y1="0" x2="100" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="150" y1="0" x2="150" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <path d={histPaths.g} fill="rgba(76,217,100,0.82)" />
                  </svg>
                </div>

                <div className="cam-hist-cell">
                  <div className="cam-hist-lbl is-b">
                    <span>B</span>
                    <span>{histogramState.data.meanB}</span>
                  </div>
                  <svg
                    className="cam-hist-svg"
                    viewBox="0 0 200 56"
                    preserveAspectRatio="none"
                    aria-label="藍通道直方圖"
                  >
                    <line x1="50" y1="0" x2="50" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="100" y1="0" x2="100" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <line x1="150" y1="0" x2="150" y2="56" stroke="#222" strokeDasharray="2 2" />
                    <path d={histPaths.b} fill="rgba(90,200,250,0.82)" />
                  </svg>
                </div>
              </div>
            )}
          </div>

          <div className="cam-box cam-box-grow">
            <div className="cam-box-head">
              <span>SHOOTING DATA</span>
              <span className="cam-box-sub">EXIF</span>
            </div>
            <div className="cam-spec-grid">
              <div className="cam-spec-row">
                <span className="cam-spec-k">快門速度</span>
                <span className="cam-spec-v">
                  {shootingInfo?.shutterSpeed ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">光圈</span>
                <span className="cam-spec-v">
                  {shootingInfo?.aperture ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">感光度</span>
                <span className="cam-spec-v">{shootingInfo?.iso ?? '—'}</span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">曝光補償</span>
                <span className="cam-spec-v is-accent">
                  {shootingInfo && shootingInfo.exposureBias !== '—'
                    ? `${shootingInfo.exposureBias} EV`
                    : '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">焦距</span>
                <span className="cam-spec-v">
                  {shootingInfo?.focalLengthDetail ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">曝光模式</span>
                <span className="cam-spec-v">
                  {shootingInfo?.exposureMode ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">測光模式</span>
                <span className="cam-spec-v">
                  {shootingInfo?.meteringMode ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">白平衡</span>
                <span className="cam-spec-v">
                  {shootingInfo?.whiteBalance ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">拍攝時間</span>
                <span className="cam-spec-v">
                  {shootingInfo?.captureTime ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">閃光燈</span>
                <span className="cam-spec-v">
                  {shootingInfo?.flashUsed ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">解析度</span>
                <span className="cam-spec-v">
                  {shootingInfo?.dimensions ?? '—'}
                </span>
              </div>
              <div className="cam-spec-row">
                <span className="cam-spec-k">相機評等</span>
                <span className={`cam-spec-v ${hasStar ? 'is-star' : ''}`}>
                  {hasStar ? `★${rating}` : '無'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="cam-detail-foot">
        <span>◀ 都不留 · ▲ ★都留 · ▶ 留JPG · ▼/Z 復原 · M 選單 · D 切換模式</span>
        <span>DISP 2/3</span>
      </div>
    </section>
  );
}
