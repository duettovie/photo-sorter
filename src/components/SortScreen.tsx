import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { DriveClient, DriveFile } from '../drive';
import { ActionQueue } from '../logic/actionQueue';
import {
  evaluateDiscardGuard,
  formatDiscardWarning,
  INITIAL_DISCARD_GUARD_STATE,
  resetDiscardGuard,
  type DiscardGuardState,
} from '../logic/discardGuard';
import { DriveFolderCache } from '../logic/folderCache';
import type { PhotoPair } from '../logic/pairing';
import { extractShootingInfo, toLargeThumbnailUrl } from '../logic/photoMeta';
import { RatingLoader } from '../logic/ratingLoader';
import type { ImportFolderSummary } from '../logic/scanner';
import {
  getDecisionLabel,
  planPairActions,
  planVideoMoveActions,
  type SortDecision,
} from '../logic/sortActions';
import type { RootFolderConfig } from '../storage/rootFolder';
import { OriginalImageViewer } from './OriginalImageViewer';

interface SortScreenProps {
  driveClient: DriveClient;
  rootFolder: RootFolderConfig;
  importSummary: ImportFolderSummary;
  onBackHome: () => void;
}

interface DecisionHistoryEntry {
  pair: PhotoPair;
  decision: SortDecision;
  jobId: string;
}

const PRELOAD_COUNT = 5;
const SWIPE_DISTANCE_THRESHOLD = 90;
const SWIPE_QUICK_DISTANCE = 50;
const SWIPE_QUICK_VELOCITY = 0.45; // px / ms
const DOUBLE_TAP_WINDOW_MS = 320;
const TAP_MOVE_TOLERANCE_PX = 12;

function getPairKey(pair: PhotoPair): string {
  return pair.jpg?.id ?? pair.raw?.id ?? pair.stem;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export function SortScreen({
  driveClient,
  rootFolder,
  importSummary,
  onBackHome,
}: SortScreenProps) {
  const pairedPhotos = importSummary.pairing.pairedPhotos;
  const orphanCount = importSummary.pairing.orphanPhotos.length;
  const videosToMove = importSummary.pairing.videos;

  const [currentIndex, setCurrentIndex] = useState(0);
  const [history, setHistory] = useState<DecisionHistoryEntry[]>([]);
  const [showInfo, setShowInfo] = useState(false);
  const [isOriginalOpen, setIsOriginalOpen] = useState(false);
  const [discardGuard, setDiscardGuard] = useState<DiscardGuardState>(
    INITIAL_DISCARD_GUARD_STATE,
  );

  // 縮圖快取覆寫（當 thumbnailLink 過期重取 metadata 後更新）
  const [metadataOverrides, setMetadataOverrides] = useState<
    Record<string, DriveFile>
  >({});
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const [refreshingThumbId, setRefreshingThumbId] = useState<string | null>(null);
  const [thumbRetryVersion, setThumbRetryVersion] = useState(0);
  const refreshedThumbIdsRef = useRef<Set<string>>(new Set());
  const preloadedUrlsRef = useRef<Set<string>>(new Set());

  // 拖曳／觸控滑動狀態
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isSnappingBack, setIsSnappingBack] = useState(false);

  const pointerStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    moved: boolean;
  } | null>(null);
  const lastTapTimeRef = useRef<number>(0);

  // 針對這次進入匯入資料夾建立獨立的資料夾快取與背景工作佇列
  const actionQueue = useMemo(() => {
    const folderCache = new DriveFolderCache(
      driveClient,
      rootFolder.id,
      importSummary.folder.id,
    );
    return new ActionQueue({
      driveClient,
      folderResolver: folderCache,
      concurrency: 2,
    });
  }, [driveClient, rootFolder.id, importSummary.folder.id]);

  const queueSnapshot = useSyncExternalStore(
    actionQueue.subscribe,
    actionQueue.getSnapshot,
    actionQueue.getSnapshot,
  );

  // 相機星號讀取器：前景視窗最多 3 並行，背景全佇列掃描最多 2 並行
  const ratingLoader = useMemo(() => {
    return new RatingLoader({
      driveClient,
      priorityConcurrency: 3,
      backgroundConcurrency: 2,
    });
  }, [driveClient]);

  const ratingSnapshot = useSyncExternalStore(
    ratingLoader.subscribe,
    ratingLoader.getSnapshot,
    ratingLoader.getSnapshot,
  );

  // 掛載時啟動讀取器並在背景低並行數掃描整個佇列，卸載時暫停
  useEffect(() => {
    ratingLoader.resume();
    ratingLoader.startBackgroundScan(pairedPhotos);
    return () => {
      ratingLoader.pause();
    };
  }, [pairedPhotos, ratingLoader]);

  // 進入畫面時立刻在背景搬移未分類影片及其附屬檔至「影片/」，不擋住照片分類
  const videosEnqueuedForQueueRef = useRef<ActionQueue | null>(null);
  useEffect(() => {
    if (videosEnqueuedForQueueRef.current === actionQueue) {
      return;
    }
    videosEnqueuedForQueueRef.current = actionQueue;

    if (videosToMove.length === 0) {
      return;
    }

    const videoOps = planVideoMoveActions(videosToMove);
    for (const op of videoOps) {
      if (op.type !== 'move') {
        continue;
      }
      actionQueue.enqueue({
        label: `搬移影片 ${op.fileName}`,
        resourceKey: `video:${op.fileId}`,
        kind: 'video',
        ops: [op],
      });
    }
  }, [actionQueue, videosToMove]);

  // 背景還有未完成或失敗動作時，關閉分頁前跳出 beforeunload 警告
  useEffect(() => {
    if (!queueSnapshot.hasUnfinishedWork) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [queueSnapshot.hasUnfinishedWork]);

  const totalPaired = pairedPhotos.length;
  const isCompleted = currentIndex >= totalPaired;
  const currentPair: PhotoPair | null = isCompleted
    ? null
    : pairedPhotos[currentIndex];

  const currentJpg = useMemo(() => {
    if (!currentPair?.jpg) {
      return undefined;
    }
    const override = metadataOverrides[currentPair.jpg.id];
    return override ? { ...currentPair.jpg, ...override } : currentPair.jpg;
  }, [currentPair, metadataOverrides]);

  const currentRaw = currentPair?.raw;

  const currentThumbnailUrl = useMemo(() => {
    return toLargeThumbnailUrl(currentJpg?.thumbnailLink, 2048);
  }, [currentJpg?.thumbnailLink]);

  const currentShootingInfo = useMemo(() => {
    if (!currentPair) {
      return null;
    }
    return extractShootingInfo(currentJpg, currentRaw);
  }, [currentPair, currentJpg, currentRaw]);

  const currentPairKey = currentPair ? getPairKey(currentPair) : null;
  const currentRating = currentPair
    ? ratingSnapshot.ratings.get(currentPair.stem)
    : undefined;
  const hasCurrentStar = typeof currentRating === 'number' && currentRating > 0;
  const discardWarning =
    currentPairKey &&
    discardGuard.pendingPhotoKey === currentPairKey &&
    discardGuard.rating !== null
      ? formatDiscardWarning(discardGuard.rating)
      : null;

  // 統計本次已做的三種決定張數
  const decisionStats = useMemo(() => {
    let keepJpg = 0;
    let keepBoth = 0;
    let discard = 0;
    for (const entry of history) {
      if (entry.decision === 'keep_jpg') {
        keepJpg += 1;
      } else if (entry.decision === 'keep_both') {
        keepBoth += 1;
      } else {
        discard += 1;
      }
    }
    return { keepJpg, keepBoth, discard };
  }, [history]);

  // 預載接下來 5 張的 =s2048 縮圖，並同步高優先權讀取目前這張＋接下來 5 張的相機星號
  useEffect(() => {
    if (isCompleted) {
      return;
    }

    const ratingWindow = pairedPhotos.slice(
      currentIndex,
      currentIndex + 1 + PRELOAD_COUNT,
    );
    ratingLoader.prioritize(ratingWindow);

    const upcoming = pairedPhotos.slice(
      currentIndex + 1,
      currentIndex + 1 + PRELOAD_COUNT,
    );

    for (const pair of upcoming) {
      const jpg = pair.jpg;
      if (!jpg) {
        continue;
      }
      const latestLink = metadataOverrides[jpg.id]?.thumbnailLink ?? jpg.thumbnailLink;
      const url = toLargeThumbnailUrl(latestLink, 2048);
      if (!url || preloadedUrlsRef.current.has(url)) {
        continue;
      }
      preloadedUrlsRef.current.add(url);
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
    }
  }, [currentIndex, isCompleted, metadataOverrides, pairedPhotos, ratingLoader]);

  // 當縮圖載入失敗（例如 thumbnailLink 過期）時，重新向 Drive 取得該檔案的 metadata
  const refreshThumbnailMetadata = useCallback(
    async (fileId: string, force = false) => {
      if (!force && refreshedThumbIdsRef.current.has(fileId)) {
        setFailedThumbIds((prev) => ({ ...prev, [fileId]: true }));
        return;
      }

      refreshedThumbIdsRef.current.add(fileId);
      setRefreshingThumbId(fileId);
      setFailedThumbIds((prev) => {
        const next = { ...prev };
        delete next[fileId];
        return next;
      });

      try {
        const fresh = await driveClient.getFileMetadata(fileId);
        setMetadataOverrides((prev) => ({ ...prev, [fileId]: fresh }));
        setThumbRetryVersion((v) => v + 1);
      } catch {
        setFailedThumbIds((prev) => ({ ...prev, [fileId]: true }));
      } finally {
        setRefreshingThumbId((current) => (current === fileId ? null : current));
      }
    },
    [driveClient],
  );

  // 同步切換到下一張，並把搬檔／建捷徑工作丟到背景佇列
  const handleDecide = useCallback(
    (decision: SortDecision) => {
      if (!currentPair) {
        return;
      }

      const guard = evaluateDiscardGuard({
        state: discardGuard,
        decision,
        photoKey: getPairKey(currentPair),
        rating: currentRating,
      });
      setDiscardGuard(guard.nextState);

      if (!guard.shouldExecute) {
        setIsSnappingBack(true);
        setDragOffset({ x: 0, y: 0 });
        setIsDragging(false);
        return;
      }

      const ops = planPairActions(currentPair, decision);
      const jobId = actionQueue.enqueue({
        label: `${currentPair.stem}（${getDecisionLabel(decision)}）`,
        resourceKey: getPairKey(currentPair),
        kind: 'decision',
        ops,
      });

      setHistory((prev) => [...prev, { pair: currentPair, decision, jobId }]);
      setCurrentIndex((prev) => prev + 1);
      setIsOriginalOpen(false);
      setDragOffset({ x: 0, y: 0 });
      setIsDragging(false);
      setIsSnappingBack(false);
    },
    [actionQueue, currentPair, currentRating, discardGuard],
  );

  // 復原上一張：取消排隊中動作或反向搬回／捷徑丟垃圾桶，並把照片放回佇列最前面
  const handleUndo = useCallback(() => {
    if (history.length === 0) {
      return;
    }

    const last = history[history.length - 1];
    actionQueue.undoJob(last.jobId, `復原 ${last.pair.stem}`);

    setHistory((prev) => prev.slice(0, -1));
    setCurrentIndex((prev) => Math.max(0, prev - 1));
    setDiscardGuard(resetDiscardGuard());
    setIsOriginalOpen(false);
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    setIsSnappingBack(false);
  }, [actionQueue, history]);

  const handleBackHomeClick = useCallback(() => {
    if (queueSnapshot.hasUnfinishedWork) {
      const confirmed = window.confirm(
        `背景還有 ${queueSnapshot.pendingCount} 個動作在處理中${
          queueSnapshot.failedJobs.length > 0
            ? `（另有 ${queueSnapshot.failedJobs.length} 個失敗動作待重試）`
            : ''
        }。建議等同步完成後再離開，確定現在要回首頁嗎？`,
      );
      if (!confirmed) {
        return;
      }
    }
    onBackHome();
  }, [onBackHome, queueSnapshot]);

  // 鍵盤操作（規格 6.1）
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isOriginalOpen) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      // 按住不放時瀏覽器會自動重複送出按鍵，忽略重複，避免一次滑掉好幾張
      if (event.repeat) {
        return;
      }
      if (isEditableElement(event.target)) {
        return;
      }

      if (event.key === 'ArrowRight') {
        if (!isCompleted) {
          event.preventDefault();
          handleDecide('keep_jpg');
        }
        return;
      }

      if (event.key === 'ArrowLeft') {
        if (!isCompleted) {
          event.preventDefault();
          handleDecide('discard');
        }
        return;
      }

      if (event.key === 'ArrowUp' || event.key === ' ') {
        if (!isCompleted) {
          event.preventDefault();
          handleDecide('keep_both');
        }
        return;
      }

      if (event.key === 'z' || event.key === 'Z' || event.key === 'ArrowDown') {
        if (history.length > 0) {
          event.preventDefault();
          handleUndo();
        }
        return;
      }

      if (event.key === 'f' || event.key === 'F') {
        if (currentJpg) {
          event.preventDefault();
          setIsOriginalOpen(true);
        }
        return;
      }

      if (event.key === 'i' || event.key === 'I') {
        event.preventDefault();
        setShowInfo((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [currentJpg, handleDecide, handleUndo, history.length, isCompleted, isOriginalOpen]);

  // Pointer Events：支援觸控與滑鼠拖曳滑動＋雙擊看原圖
  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isCompleted || isOriginalOpen) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    pointerStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      moved: false,
    };
    setIsSnappingBack(false);
    setIsDragging(true);
  };

  const handleStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerStateRef.current;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }

    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (Math.hypot(dx, dy) > TAP_MOVE_TOLERANCE_PX) {
      state.moved = true;
    }

    setDragOffset({ x: dx, y: dy * 0.22 });
  };

  const handleStagePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerStateRef.current;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pointerStateRef.current = null;
    setIsDragging(false);

    const dx = event.clientX - state.startX;
    const elapsed = Math.max(1, performance.now() - state.startTime);
    const velocity = Math.abs(dx) / elapsed;

    // 判斷是否為雙擊（幾乎無位移且兩次點擊間隔短）
    if (!state.moved && Math.abs(dx) <= TAP_MOVE_TOLERANCE_PX) {
      const now = performance.now();
      if (now - lastTapTimeRef.current <= DOUBLE_TAP_WINDOW_MS) {
        lastTapTimeRef.current = 0;
        if (currentJpg) {
          setIsOriginalOpen(true);
        }
      } else {
        lastTapTimeRef.current = now;
      }
      setDragOffset({ x: 0, y: 0 });
      return;
    }

    const passedThreshold =
      Math.abs(dx) >= SWIPE_DISTANCE_THRESHOLD ||
      (Math.abs(dx) >= SWIPE_QUICK_DISTANCE && velocity >= SWIPE_QUICK_VELOCITY);

    if (passedThreshold) {
      handleDecide(dx > 0 ? 'keep_jpg' : 'discard');
      return;
    }

    // 沒超過門檻就彈回原位
    setIsSnappingBack(true);
    setDragOffset({ x: 0, y: 0 });
  };

  const handleStagePointerCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerStateRef.current;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pointerStateRef.current = null;
    setIsDragging(false);
    setIsSnappingBack(true);
    setDragOffset({ x: 0, y: 0 });
  };

  const swipeRatio = Math.min(1, Math.abs(dragOffset.x) / SWIPE_DISTANCE_THRESHOLD);
  const swipeHint: 'keep_jpg' | 'discard' | null =
    dragOffset.x > 20 ? 'keep_jpg' : dragOffset.x < -20 ? 'discard' : null;
  const progressPercent =
    totalPaired > 0 ? Math.min(100, Math.round((currentIndex / totalPaired) * 100)) : 100;

  const isCurrentThumbFailed = Boolean(currentJpg && failedThumbIds[currentJpg.id]);
  const isCurrentThumbRefreshing = Boolean(
    currentJpg && refreshingThumbId === currentJpg.id,
  );

  return (
    <div className="sort-screen">
      <header className="sort-header">
        <div className="sort-header-left">
          <button
            type="button"
            className="sort-tool-btn"
            onClick={handleBackHomeClick}
          >
            ← 回首頁
          </button>
          <div className="sort-folder-meta">
            <h1 className="sort-folder-title">{importSummary.folder.name}</h1>
            <div className="sort-progress-line">
              <span className="sort-progress-count">
                {totalPaired === 0
                  ? '0 / 0 張'
                  : isCompleted
                    ? `已完成 ${totalPaired} / ${totalPaired} 張`
                    : `第 ${currentIndex + 1} / ${totalPaired} 張`}
              </span>
              <span className="sort-stat-chip sort-stat-keep">
                留 JPG {decisionStats.keepJpg}
              </span>
              <span className="sort-stat-chip sort-stat-star">
                ★ 都留 {decisionStats.keepBoth}
              </span>
              <span className="sort-stat-chip sort-stat-discard">
                都不留 {decisionStats.discard}
              </span>
              <span className="sort-stat-chip sort-stat-rating">
                相機星號：{ratingSnapshot.ratedCount} 張
              </span>
              {orphanCount > 0 && (
                <span className="sort-orphan-note">
                  另有 {orphanCount} 張落單照片稍後處理
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="sort-header-right">
          {queueSnapshot.pendingCount > 0 ? (
            <span className="sort-queue-badge is-busy" role="status">
              <span className="sort-queue-dot" aria-hidden="true" />
              還有 {queueSnapshot.pendingCount} 個動作在背景處理中
            </span>
          ) : queueSnapshot.failedJobs.length > 0 ? (
            <span className="sort-queue-badge is-error" role="status">
              有 {queueSnapshot.failedJobs.length} 個背景動作失敗
            </span>
          ) : (
            <span className="sort-queue-badge is-idle">背景已同步</span>
          )}

          {!isCompleted && currentJpg && (
            <>
              <button
                type="button"
                className={`sort-tool-btn ${showInfo ? 'is-active' : ''}`}
                onClick={() => setShowInfo((prev) => !prev)}
                aria-pressed={showInfo}
                title="開關拍攝資訊 (I)"
              >
                i
              </button>
              <button
                type="button"
                className="sort-tool-btn"
                onClick={() => setIsOriginalOpen(true)}
                title="下載並放大檢視原圖 (F / 雙擊)"
              >
                看原圖 (F)
              </button>
            </>
          )}
        </div>
      </header>

      <div className="sort-progress-bar" aria-hidden="true">
        <div
          className="sort-progress-bar-fill"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {queueSnapshot.failedJobs.length > 0 && (
        <div className="sort-error-banner" role="alert">
          <div className="sort-error-list">
            <strong>
              背景同步失敗（已自動重試 3 次仍無法完成）：
            </strong>
            <ul>
              {queueSnapshot.failedJobs.map((job) => (
                <li key={job.id}>
                  <span>
                    {job.label} — {job.error}
                  </span>
                  <button
                    type="button"
                    className="sort-retry-inline-btn"
                    onClick={() => actionQueue.retryJob(job.id)}
                  >
                    重試
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => actionQueue.retryAllFailed()}
          >
            全部重試
          </button>
        </div>
      )}

      {isCompleted ? (
        <main className="sort-complete-wrap">
          <section className="sort-complete-card">
            <h2>
              {totalPaired === 0
                ? '沒有待分類的成對照片'
                : '成對照片已全部分類完成！'}
            </h2>
            <p className="sort-complete-subtitle">
              資料夾：{importSummary.folder.name}
            </p>

            <dl className="sort-complete-stats">
              <div className="sort-complete-stat">
                <dt>本次處理成對照片</dt>
                <dd>{totalPaired} 張</dd>
              </div>
              <div className="sort-complete-stat stat-keep">
                <dt>留 JPG</dt>
                <dd>{decisionStats.keepJpg} 張</dd>
              </div>
              <div className="sort-complete-stat stat-star">
                <dt>★ 都留</dt>
                <dd>{decisionStats.keepBoth} 張</dd>
              </div>
              <div className="sort-complete-stat stat-discard">
                <dt>都不留</dt>
                <dd>{decisionStats.discard} 張</dd>
              </div>
            </dl>

            {orphanCount > 0 && (
              <p className="sort-complete-note">
                另有 {orphanCount} 張落單照片稍後處理（將於任務 004 支援）。
              </p>
            )}

            {queueSnapshot.pendingCount > 0 && (
              <p className="sort-complete-sync-note">
                還有 {queueSnapshot.pendingCount} 個動作在背景處理中，請稍候再關閉分頁。
              </p>
            )}

            <div className="sort-complete-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleBackHomeClick}
              >
                回首頁
              </button>
              {history.length > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleUndo}
                >
                  復原上一張 (Z)
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                disabled
                title="此功能將於任務 004 實作"
              >
                進入待刪除複查（任務 004）
              </button>
            </div>
          </section>
        </main>
      ) : (
        <>
          <main className="sort-stage-container">
            <div
              className="sort-photo-stage"
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerCancel}
            >
              <div
                className={`sort-photo-card ${isSnappingBack ? 'is-snapping' : ''}`}
                style={{
                  transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) rotate(${dragOffset.x * 0.03}deg)`,
                }}
              >
                {swipeHint === 'keep_jpg' && (
                  <div
                    className={`sort-swipe-stamp stamp-keep ${swipeRatio >= 1 ? 'is-ready' : ''}`}
                    style={{ opacity: Math.max(0.25, swipeRatio) }}
                  >
                    留 JPG
                  </div>
                )}
                {swipeHint === 'discard' && (
                  <div
                    className={`sort-swipe-stamp stamp-discard ${swipeRatio >= 1 ? 'is-ready' : ''}`}
                    style={{ opacity: Math.max(0.25, swipeRatio) }}
                  >
                    都不留
                  </div>
                )}

                {isCurrentThumbRefreshing ? (
                  <div className="sort-photo-placeholder">
                    <div className="sort-spinner" aria-hidden="true" />
                    <span>縮圖連結已過期，正在重新取得預覽…</span>
                  </div>
                ) : currentThumbnailUrl && !isCurrentThumbFailed ? (
                  <img
                    key={`${currentJpg?.id}:${currentThumbnailUrl}:${thumbRetryVersion}`}
                    src={currentThumbnailUrl}
                    alt={currentJpg?.name ?? currentPair?.stem ?? ''}
                    draggable={false}
                    className="sort-photo-img"
                    onError={() => {
                      if (currentJpg) {
                        void refreshThumbnailMetadata(currentJpg.id);
                      }
                    }}
                  />
                ) : (
                  <div className="sort-photo-placeholder">
                    <div>無法載入縮圖預覽（{currentJpg?.name ?? currentPair?.stem}）</div>
                    <div className="sort-placeholder-actions">
                      {currentJpg && (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              void refreshThumbnailMetadata(currentJpg.id, true);
                            }}
                          >
                            重新載入縮圖
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsOriginalOpen(true);
                            }}
                          >
                            看原圖 (F)
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {hasCurrentStar && (
                <div
                  className="sort-rating-badge"
                  aria-label={`相機評等 ${currentRating} 星`}
                >
                  ⭐ {currentRating}
                </div>
              )}

              {discardWarning && (
                <div className="sort-discard-warning" role="alert">
                  {discardWarning}
                </div>
              )}

              <div className="sort-filename-pill">
                <span>{currentPair?.stem}</span>
                <span className="sort-filename-pair-tag">JPG + ARW</span>
              </div>

              {showInfo && currentShootingInfo && (
                <aside
                  className="sort-info-panel"
                  aria-label="拍攝資訊"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div className="sort-info-header">
                    <strong>拍攝資訊</strong>
                    <button
                      type="button"
                      className="sort-info-close"
                      onClick={() => setShowInfo(false)}
                      aria-label="關閉拍攝資訊"
                    >
                      ✕
                    </button>
                  </div>
                  <dl className="sort-info-list">
                    <div>
                      <dt>快門</dt>
                      <dd>{currentShootingInfo.shutterSpeed}</dd>
                    </div>
                    <div>
                      <dt>光圈</dt>
                      <dd>{currentShootingInfo.aperture}</dd>
                    </div>
                    <div>
                      <dt>ISO</dt>
                      <dd>{currentShootingInfo.iso}</dd>
                    </div>
                    <div>
                      <dt>焦距</dt>
                      <dd>{currentShootingInfo.focalLength}</dd>
                    </div>
                    <div>
                      <dt>拍攝時間</dt>
                      <dd>{currentShootingInfo.captureTime}</dd>
                    </div>
                    <div>
                      <dt>解析度</dt>
                      <dd>{currentShootingInfo.dimensions}</dd>
                    </div>
                    {currentShootingInfo.camera !== '—' && (
                      <div>
                        <dt>相機</dt>
                        <dd>{currentShootingInfo.camera}</dd>
                      </div>
                    )}
                  </dl>
                </aside>
              )}
            </div>
          </main>

          <footer className="sort-action-bar">
            <button
              type="button"
              className="sort-btn sort-btn-undo"
              onClick={handleUndo}
              disabled={history.length === 0}
              title="復原上一張 (Z / ↓)"
            >
              <span>↶ 復原</span>
              <kbd>Z / ↓</kbd>
            </button>

            <div className="sort-decision-group">
              <button
                type="button"
                className={`sort-btn sort-btn-discard ${discardWarning ? 'is-confirming' : ''}`}
                onClick={() => handleDecide('discard')}
                disabled={isDragging}
              >
                <span>{discardWarning ? '← 再按一次確認刪除' : '← 都不留'}</span>
                <kbd>← / 左滑</kbd>
              </button>

              <button
                type="button"
                className="sort-btn sort-btn-star"
                onClick={() => handleDecide('keep_both')}
                disabled={isDragging}
              >
                <span>★ 都留</span>
                <kbd>↑ / 空白鍵</kbd>
              </button>

              <button
                type="button"
                className="sort-btn sort-btn-keep"
                onClick={() => handleDecide('keep_jpg')}
                disabled={isDragging}
              >
                <span>留 JPG →</span>
                <kbd>→ / 右滑</kbd>
              </button>
            </div>
          </footer>
        </>
      )}

      {isOriginalOpen && currentJpg && (
        <OriginalImageViewer
          driveClient={driveClient}
          file={currentJpg}
          onClose={() => setIsOriginalOpen(false)}
        />
      )}
    </div>
  );
}
