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
  ArwPreviewLoader,
  fetchArwEmbeddedPreviewBlob,
} from '../logic/arwPreview';
import {
  evaluateDiscardGuard,
  INITIAL_DISCARD_GUARD_STATE,
  isDiscardGuardActiveForPhoto,
  resetDiscardGuard,
  resolveDiscardDialogKey,
  resolveStandardConfirmKey,
  selectDiscardDialogOption,
  type DiscardDialogOption,
  type DiscardGuardState,
} from '../logic/discardGuard';
import {
  trashEmptyImportFolders,
  type EmptyFolderCleanupResult,
} from '../logic/emptyFolders';
import { DriveFolderCache } from '../logic/folderCache';
import {
  computeHistogramFromBlob,
  type HistogramData,
} from '../logic/histogram';
import { OriginalBlobCache } from '../logic/originalBlobCache';
import {
  dispatchSortKeyEvent,
  getActiveKeyboardLayer,
} from '../logic/overlayStack';
import type { PhotoPair } from '../logic/pairing';
import { extractShootingInfo, toLargeThumbnailUrl } from '../logic/photoMeta';
import { resolvePreviewSource } from '../logic/previewFallback';
import { RatingLoader } from '../logic/ratingLoader';
import type { ImportFolderSummary } from '../logic/scanner';
import {
  getDecisionLabel,
  planPairActions,
  planVideoMoveActions,
  type SortDecision,
} from '../logic/sortActions';
import {
  calculateDecisionPendingDeleteBytes,
  calculateDecisionPendingDeleteCount,
  formatFileSize,
  sumFileSizesBytes,
} from '../logic/storageStats';
import {
  getNextDisplayMode,
  loadDisplaySettings,
  saveDisplaySettings,
  type DisplayMode,
  type DisplaySettings,
} from '../storage/displaySettings';
import type { RootFolderConfig } from '../storage/rootFolder';
import { CameraConfirmDialog } from './CameraConfirmDialog';
import {
  BatteryIcon,
  CardIcon,
  FolderIcon,
  LockIcon,
  PlayIcon,
  QualityFrameIcon,
  StarIcon,
  TrashIcon,
  UndoIcon,
} from './CameraIcons';
import { CameraMenuModal } from './CameraMenuModal';
import {
  DetailViewPanel,
  type HistogramLoadState,
} from './DetailViewPanel';
import { OriginalImageViewer } from './OriginalImageViewer';

interface SortScreenProps {
  driveClient: DriveClient;
  rootFolder: RootFolderConfig;
  importSummary: ImportFolderSummary;
  onBackHome: () => void;
  onEnterReview: (importFolder: DriveFile) => void;
}

type SortPhase = 'paired' | 'orphan_prompt' | 'orphans' | 'completed';

interface DecisionHistoryEntry {
  phase: 'paired' | 'orphans';
  index: number;
  pair: PhotoPair;
  decision: SortDecision;
  jobId: string;
}

type EmptyCleanupState =
  | { status: 'idle' }
  | { status: 'running'; completed: number; total: number; currentFolderPath?: string }
  | { status: 'done'; result: EmptyFolderCleanupResult }
  | { status: 'error'; message: string };

type DecisionFeedbackKind =
  | 'keep_jpg'
  | 'keep_raw'
  | 'keep_both'
  | 'discard'
  | 'undo';

interface DecisionFeedbackState {
  id: number;
  kind: DecisionFeedbackKind;
}

type ExtraConfirmDialogState =
  | { type: 'sync_error'; selectedOption: DiscardDialogOption }
  | { type: 'leave_home'; selectedOption: DiscardDialogOption }
  | null;

const PRELOAD_COUNT = 5;
const RAW_PRELOAD_COUNT = 2;
const SWIPE_DISTANCE_THRESHOLD = 90;
const SWIPE_QUICK_DISTANCE = 50;
const SWIPE_QUICK_VELOCITY = 0.45; // px / ms
const DOUBLE_TAP_WINDOW_MS = 320;
const TAP_MOVE_TOLERANCE_PX = 12;

function getPairKey(pair: PhotoPair): string {
  return pair.jpg?.id ?? pair.raw?.id ?? pair.stem;
}

function getPairQualityInfo(pair: PhotoPair): {
  label: string;
  isOrphan: boolean;
  variant: 'pair' | 'jpg_only' | 'raw_only';
} {
  if (pair.jpg && pair.raw) {
    return { label: 'RAW+J', isOrphan: false, variant: 'pair' };
  }
  if (pair.jpg) {
    return { label: 'JPG', isOrphan: true, variant: 'jpg_only' };
  }
  return { label: 'RAW', isOrphan: true, variant: 'raw_only' };
}

function getPairSizeSummary(pair: PhotoPair, jpg?: DriveFile, raw?: DriveFile): string {
  const bytes =
    (jpg?.size ? Number(jpg.size) || 0 : 0) +
    (raw?.size ? Number(raw.size) || 0 : 0);
  const kind = getPairQualityInfo(pair).label;
  return bytes > 0 ? `${kind} (${formatFileSize(bytes)})` : kind;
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
  onEnterReview,
}: SortScreenProps) {
  const pairedPhotos = importSummary.pairing.pairedPhotos;
  const orphanPhotos = importSummary.pairing.orphanPhotos;
  const videosToMove = importSummary.pairing.videos;

  const initialPhase: SortPhase =
    pairedPhotos.length > 0
      ? 'paired'
      : orphanPhotos.length > 0
        ? 'orphan_prompt'
        : 'completed';

  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(() =>
    loadDisplaySettings(),
  );
  const [displayMode, setDisplayMode] = useState<DisplayMode>(
    () => displaySettings.defaultDisplayMode,
  );
  const prevModeBeforeCleanRef = useRef<DisplayMode>(
    displaySettings.defaultDisplayMode === 'clean'
      ? 'info'
      : displaySettings.defaultDisplayMode,
  );

  const [phase, setPhase] = useState<SortPhase>(initialPhase);
  const [pairedIndex, setPairedIndex] = useState(0);
  const [orphanIndex, setOrphanIndex] = useState(0);
  const [history, setHistory] = useState<DecisionHistoryEntry[]>([]);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isOriginalOpen, setIsOriginalOpen] = useState(false);
  const [isEnteringReview, setIsEnteringReview] = useState(false);
  const [discardGuard, setDiscardGuard] = useState<DiscardGuardState>(
    INITIAL_DISCARD_GUARD_STATE,
  );
  const [extraConfirm, setExtraConfirm] = useState<ExtraConfirmDialogState>(null);
  const [emptyCleanup, setEmptyCleanup] = useState<EmptyCleanupState>({
    status: 'idle',
  });

  // 0.4 秒決定回饋動畫（遞增 id 當 key 重新觸發動畫，連按不卡住）
  const feedbackIdRef = useRef(0);
  const [feedback, setFeedback] = useState<DecisionFeedbackState | null>(null);

  // 縮圖快取覆寫（當 thumbnailLink 過期重取 metadata 後更新）
  const [metadataOverrides, setMetadataOverrides] = useState<
    Record<string, DriveFile>
  >({});
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const [refreshingThumbId, setRefreshingThumbId] = useState<string | null>(null);
  const [thumbRetryVersion, setThumbRetryVersion] = useState(0);
  const refreshedThumbIdsRef = useRef<Set<string>>(new Set());
  const preloadedUrlsRef = useRef<Set<string>>(new Set());

  // 直方圖依 stem 快取
  const histogramCacheRef = useRef<Map<string, HistogramData>>(new Map());
  const [histogramRecord, setHistogramRecord] = useState<{
    stem: string;
    state: HistogramLoadState;
  }>({ stem: '', state: { status: 'idle' } });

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

  // 共用完整 JPG Blob 快取（詳細模式直方圖與 F 放大檢視共用）
  const originalBlobCache = useMemo(
    () => new OriginalBlobCache(driveClient, 12),
    [driveClient],
  );

  const loadOriginalBlob = useCallback(
    (fileId: string, signal?: AbortSignal) =>
      originalBlobCache.getOrFetch(fileId, signal),
    [originalBlobCache],
  );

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

  // ARW 內嵌預覽載入器（供「只有 RAW」且無 Drive thumbnailLink 時使用）
  const arwPreviewLoader = useMemo(() => {
    return new ArwPreviewLoader(driveClient, 2);
  }, [driveClient]);

  const arwPreviewSnapshot = useSyncExternalStore(
    arwPreviewLoader.subscribe,
    arwPreviewLoader.getSnapshot,
    arwPreviewLoader.getSnapshot,
  );

  useEffect(() => {
    arwPreviewLoader.resume();
    return () => {
      arwPreviewLoader.dispose();
    };
  }, [arwPreviewLoader]);

  const allPhotos = useMemo(
    () => [...pairedPhotos, ...orphanPhotos],
    [pairedPhotos, orphanPhotos],
  );

  // 掛載時啟動星號讀取器並在背景低並行數掃描整個佇列（含落單照片），卸載時暫停
  useEffect(() => {
    ratingLoader.resume();
    ratingLoader.startBackgroundScan(allPhotos);
    return () => {
      ratingLoader.pause();
    };
  }, [allPhotos, ratingLoader]);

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

  const isActiveSorting = phase === 'paired' || phase === 'orphans';
  const activeList = phase === 'orphans' ? orphanPhotos : pairedPhotos;
  const activeIndex = phase === 'orphans' ? orphanIndex : pairedIndex;
  const currentPair: PhotoPair | null = isActiveSorting
    ? (activeList[activeIndex] ?? null)
    : null;

  const currentJpg = useMemo(() => {
    if (!currentPair?.jpg) {
      return undefined;
    }
    const override = metadataOverrides[currentPair.jpg.id];
    return override ? { ...currentPair.jpg, ...override } : currentPair.jpg;
  }, [currentPair, metadataOverrides]);

  const currentRaw = useMemo(() => {
    if (!currentPair?.raw) {
      return undefined;
    }
    const override = metadataOverrides[currentPair.raw.id];
    return override ? { ...currentPair.raw, ...override } : currentPair.raw;
  }, [currentPair, metadataOverrides]);

  const isRawOnly = Boolean(currentPair && !currentPair.jpg && currentPair.raw);
  const currentPreviewFile = currentJpg ?? currentRaw;
  const currentQuality = currentPair ? getPairQualityInfo(currentPair) : null;

  const currentDriveThumbnailUrl = useMemo(() => {
    return toLargeThumbnailUrl(currentPreviewFile?.thumbnailLink, 2048);
  }, [currentPreviewFile?.thumbnailLink]);

  const isCurrentThumbFailed = Boolean(
    currentPreviewFile && failedThumbIds[currentPreviewFile.id],
  );
  const isCurrentThumbRefreshing = Boolean(
    currentPreviewFile && refreshingThumbId === currentPreviewFile.id,
  );

  // Drive 縮圖無連結或載入失敗且此組有 RAW（不限只有 RAW）時，退回 ARW 內嵌預覽 JPEG
  const currentArwPreviewEntry = currentRaw
    ? arwPreviewSnapshot.get(currentRaw.id)
    : undefined;

  const currentPreviewResolution = resolvePreviewSource({
    driveThumbUrl: currentDriveThumbnailUrl,
    isDriveThumbFailed: isCurrentThumbFailed,
    isDriveThumbRefreshing: isCurrentThumbRefreshing,
    hasRaw: Boolean(currentRaw),
    arwEntry: currentArwPreviewEntry,
    hasJpg: Boolean(currentJpg),
    allowJpgBlobFallback: false,
  });

  useEffect(() => {
    if (currentPreviewResolution.kind === 'arw_loading' && currentRaw) {
      arwPreviewLoader.request(currentRaw.id, 'high');
    }
  }, [arwPreviewLoader, currentPreviewResolution.kind, currentRaw]);

  const currentFocal35 = currentPair
    ? ratingSnapshot.focal35.get(currentPair.stem)
    : undefined;

  const currentShootingInfo = useMemo(() => {
    if (!currentPair) {
      return null;
    }
    return extractShootingInfo(currentJpg, currentRaw, currentFocal35);
  }, [currentPair, currentJpg, currentRaw, currentFocal35]);

  const currentPairKey = currentPair ? getPairKey(currentPair) : null;
  const currentRating = currentPair
    ? ratingSnapshot.ratings.get(currentPair.stem)
    : undefined;
  const hasCurrentStar = typeof currentRating === 'number' && currentRating > 0;
  const isDiscardConfirmOpen = isDiscardGuardActiveForPhoto(
    discardGuard,
    currentPairKey,
  );
  const isConfirmOpen = isDiscardConfirmOpen || extraConfirm !== null;

  // 詳細模式才計算真實直方圖，算好依 stem 快取
  useEffect(() => {
    if (!isActiveSorting || displayMode !== 'detail' || !currentPair) {
      return;
    }

    const stem = currentPair.stem;
    const cached = histogramCacheRef.current.get(stem);
    if (cached) {
      setHistogramRecord({ stem, state: { status: 'ready', data: cached } });
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setHistogramRecord({ stem, state: { status: 'loading' } });

    const run = async () => {
      try {
        let blob: Blob | null = null;
        if (currentJpg) {
          blob = await originalBlobCache.getOrFetch(
            currentJpg.id,
            controller.signal,
          );
        } else if (currentRaw) {
          if (currentArwPreviewEntry?.status === 'ready') {
            const resp = await fetch(currentArwPreviewEntry.url);
            blob = await resp.blob();
          } else {
            blob = await fetchArwEmbeddedPreviewBlob(driveClient, currentRaw.id);
          }
        }

        if (cancelled) {
          return;
        }
        if (!blob) {
          setHistogramRecord({ stem, state: { status: 'error' } });
          return;
        }

        const data = await computeHistogramFromBlob(blob, 512);
        if (cancelled) {
          return;
        }
        histogramCacheRef.current.set(stem, data);
        setHistogramRecord({ stem, state: { status: 'ready', data } });
      } catch {
        if (!cancelled) {
          setHistogramRecord({ stem, state: { status: 'error' } });
        }
      }
    };

    void run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    currentArwPreviewEntry,
    currentJpg,
    currentPair,
    currentRaw,
    displayMode,
    driveClient,
    isActiveSorting,
    originalBlobCache,
  ]);

  const currentHistogramState: HistogramLoadState = useMemo(() => {
    if (!currentPair) {
      return { status: 'idle' };
    }
    const cached = histogramCacheRef.current.get(currentPair.stem);
    if (cached) {
      return { status: 'ready', data: cached };
    }
    if (histogramRecord.stem === currentPair.stem) {
      return histogramRecord.state;
    }
    return { status: 'loading' };
  }, [currentPair, histogramRecord]);

  // 統計本次已做的三種決定張數，以及預計省下空間與待刪除總檔案數
  const initialPendingDeleteBytes = useMemo(
    () => sumFileSizesBytes(importSummary.pairing.pendingDeleteFiles),
    [importSummary.pairing.pendingDeleteFiles],
  );
  const initialPendingDeleteCount = importSummary.pairing.pendingDeleteFiles.length;

  const decisionStats = useMemo(() => {
    let keepJpg = 0;
    let keepBoth = 0;
    let discard = 0;
    let sessionPendingDeleteBytes = 0;
    let sessionPendingDeleteCount = 0;

    for (const entry of history) {
      if (entry.decision === 'keep_jpg') {
        keepJpg += 1;
      } else if (entry.decision === 'keep_both') {
        keepBoth += 1;
      } else {
        discard += 1;
      }
      sessionPendingDeleteBytes += calculateDecisionPendingDeleteBytes(
        entry.pair,
        entry.decision,
      );
      sessionPendingDeleteCount += calculateDecisionPendingDeleteCount(
        entry.pair,
        entry.decision,
      );
    }

    return {
      keepJpg,
      keepBoth,
      discard,
      totalPendingDeleteBytes: initialPendingDeleteBytes + sessionPendingDeleteBytes,
      totalPendingDeleteCount: initialPendingDeleteCount + sessionPendingDeleteCount,
    };
  }, [history, initialPendingDeleteBytes, initialPendingDeleteCount]);

  // 預載接下來 5 張的 =s2048 縮圖（或接下來 2 張只有 RAW 的內嵌預覽），並同步高優先權讀取相機星號
  useEffect(() => {
    if (!isActiveSorting) {
      return;
    }

    const ratingWindow = activeList.slice(
      activeIndex,
      activeIndex + 1 + PRELOAD_COUNT,
    );
    ratingLoader.prioritize(ratingWindow);

    const upcoming = activeList.slice(
      activeIndex + 1,
      activeIndex + 1 + PRELOAD_COUNT,
    );

    let rawEmbeddedPreloaded = 0;
    for (const pair of upcoming) {
      const target = pair.jpg ?? pair.raw;
      if (!target) {
        continue;
      }
      const latestLink =
        metadataOverrides[target.id]?.thumbnailLink ?? target.thumbnailLink;
      const url = toLargeThumbnailUrl(latestLink, 2048);

      if (url) {
        if (!preloadedUrlsRef.current.has(url)) {
          preloadedUrlsRef.current.add(url);
          const img = new Image();
          img.referrerPolicy = 'no-referrer';
          img.decoding = 'async';
          img.src = url;
        }
      } else if (pair.raw && rawEmbeddedPreloaded < RAW_PRELOAD_COUNT) {
        arwPreviewLoader.request(pair.raw.id, 'normal');
        rawEmbeddedPreloaded += 1;
      }
    }
  }, [
    activeIndex,
    activeList,
    arwPreviewLoader,
    isActiveSorting,
    metadataOverrides,
    ratingLoader,
  ]);

  // 分類完成且沒有任何待刪除檔案時，等待背景同步完自動清掉已清空的原始上傳子資料夾
  const runEmptyFolderCleanup = useCallback(async () => {
    setEmptyCleanup({ status: 'running', completed: 0, total: 0 });
    try {
      const result = await trashEmptyImportFolders(
        driveClient,
        importSummary.folder.id,
        (progress) => {
          setEmptyCleanup({
            status: 'running',
            completed: progress.completed,
            total: progress.total,
            currentFolderPath: progress.currentFolderPath,
          });
        },
      );
      setEmptyCleanup({ status: 'done', result });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : '清理空資料夾時發生錯誤。';
      setEmptyCleanup({ status: 'error', message });
    }
  }, [driveClient, importSummary.folder.id]);

  useEffect(() => {
    if (
      phase === 'completed' &&
      decisionStats.totalPendingDeleteCount === 0 &&
      !queueSnapshot.hasUnfinishedWork &&
      emptyCleanup.status === 'idle'
    ) {
      void runEmptyFolderCleanup();
    }
  }, [
    decisionStats.totalPendingDeleteCount,
    emptyCleanup.status,
    phase,
    queueSnapshot.hasUnfinishedWork,
    runEmptyFolderCleanup,
  ]);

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
        if (!fresh.thumbnailLink) {
          setFailedThumbIds((prev) => ({ ...prev, [fileId]: true }));
        } else {
          setThumbRetryVersion((v) => v + 1);
        }
      } catch {
        setFailedThumbIds((prev) => ({ ...prev, [fileId]: true }));
      } finally {
        setRefreshingThumbId((current) => (current === fileId ? null : current));
      }
    },
    [driveClient],
  );

  const triggerFeedback = useCallback((kind: DecisionFeedbackKind) => {
    feedbackIdRef.current += 1;
    setFeedback({ id: feedbackIdRef.current, kind });
  }, []);

  const cycleDisplayMode = useCallback(() => {
    setDisplayMode((prev) => {
      const next = getNextDisplayMode(prev);
      if (next !== 'clean') {
        prevModeBeforeCleanRef.current = next;
      }
      return next;
    });
  }, []);

  const toggleCleanMode = useCallback(() => {
    setDisplayMode((prev) => {
      if (prev === 'clean') {
        return prevModeBeforeCleanRef.current === 'clean'
          ? 'info'
          : prevModeBeforeCleanRef.current;
      }
      prevModeBeforeCleanRef.current = prev;
      return 'clean';
    });
  }, []);

  const handleUpdateDisplaySettings = useCallback((next: DisplaySettings) => {
    setDisplaySettings(next);
    saveDisplaySettings(next);
  }, []);

  // 實際執行分類決定並推入背景佇列（供直接決定與確認框確認共用）
  const commitDecision = useCallback(
    (decision: SortDecision) => {
      if (!currentPair || !isActiveSorting) {
        return;
      }

      const ops = planPairActions(currentPair, decision);
      const jobId = actionQueue.enqueue({
        label: `${currentPair.stem}（${getDecisionLabel(decision)}）`,
        resourceKey: getPairKey(currentPair),
        kind: 'decision',
        ops,
      });

      const currentPhase = phase;
      const currentIdx = activeIndex;

      setHistory((prev) => [
        ...prev,
        {
          phase: currentPhase,
          index: currentIdx,
          pair: currentPair,
          decision,
          jobId,
        },
      ]);

      if (currentPhase === 'paired') {
        const nextIdx = currentIdx + 1;
        setPairedIndex(nextIdx);
        if (nextIdx >= pairedPhotos.length) {
          setPhase(orphanPhotos.length > 0 ? 'orphan_prompt' : 'completed');
        }
      } else {
        const nextIdx = currentIdx + 1;
        setOrphanIndex(nextIdx);
        if (nextIdx >= orphanPhotos.length) {
          setPhase('completed');
        }
      }

      const fbKind: DecisionFeedbackKind =
        decision === 'keep_both'
          ? 'keep_both'
          : decision === 'discard'
            ? 'discard'
            : isRawOnly
              ? 'keep_raw'
              : 'keep_jpg';
      triggerFeedback(fbKind);

      setDiscardGuard(resetDiscardGuard());
      setIsOriginalOpen(false);
      setDragOffset({ x: 0, y: 0 });
      setIsDragging(false);
      setIsSnappingBack(false);
    },
    [
      actionQueue,
      activeIndex,
      currentPair,
      isActiveSorting,
      isRawOnly,
      orphanPhotos.length,
      pairedPhotos.length,
      phase,
      triggerFeedback,
    ],
  );

  // 同步切換到下一張，並把搬檔／建捷徑工作丟到背景佇列（含星號左滑保護）
  const handleDecide = useCallback(
    (decision: SortDecision) => {
      if (!currentPair || !isActiveSorting) {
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

      commitDecision(decision);
    },
    [
      commitDecision,
      currentPair,
      currentRating,
      discardGuard,
      isActiveSorting,
    ],
  );

  // 復原上一張：取消排隊中動作或反向搬回／捷徑丟垃圾桶，並回到該張照片
  const handleUndo = useCallback(() => {
    if (history.length === 0) {
      return;
    }

    const last = history[history.length - 1];
    actionQueue.undoJob(last.jobId, `復原 ${last.pair.stem}`);

    setHistory((prev) => prev.slice(0, -1));
    if (last.phase === 'paired') {
      setPairedIndex(last.index);
      setPhase('paired');
    } else {
      setOrphanIndex(last.index);
      setPhase('orphans');
    }
    triggerFeedback('undo');
    setEmptyCleanup({ status: 'idle' });
    setDiscardGuard(resetDiscardGuard());
    setIsOriginalOpen(false);
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    setIsSnappingBack(false);
  }, [actionQueue, history, triggerFeedback]);

  const handleBackHomeClick = useCallback(() => {
    if (queueSnapshot.hasUnfinishedWork) {
      if (isActiveSorting) {
        setIsMenuOpen(false);
        setExtraConfirm({ type: 'leave_home', selectedOption: 'cancel' });
        return;
      }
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
  }, [isActiveSorting, onBackHome, queueSnapshot]);

  const handleEnterReviewClick = useCallback(async () => {
    if (queueSnapshot.failedJobs.length > 0) {
      const confirmed = window.confirm(
        `目前還有 ${queueSnapshot.failedJobs.length} 個背景動作失敗。建議先點擊「全部重試」再進入複查，確定仍要現在進入嗎？`,
      );
      if (!confirmed) {
        return;
      }
    }

    setIsEnteringReview(true);
    try {
      await actionQueue.waitUntilIdle();
      onEnterReview(importSummary.folder);
    } finally {
      setIsEnteringReview(false);
    }
  }, [
    actionQueue,
    importSummary.folder,
    onEnterReview,
    queueSnapshot.failedJobs.length,
  ]);

  const handleStartOrphans = useCallback(() => {
    setOrphanIndex(0);
    setPhase('orphans');
    setDiscardGuard(resetDiscardGuard());
  }, []);

  const handleSyncIconClick = useCallback(() => {
    if (queueSnapshot.failedJobs.length > 0) {
      setIsMenuOpen(false);
      setExtraConfirm({ type: 'sync_error', selectedOption: 'confirm' });
    }
  }, [queueSnapshot.failedJobs.length]);

  // 鍵盤事件：透過覆蓋層堆疊保證 放大檢視 > 確認框 > 選單 > 分類畫面 獨佔順序
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.repeat) {
        return;
      }
      if (isEditableElement(event.target)) {
        return;
      }

      const flags = {
        isZoomOpen: isOriginalOpen,
        isConfirmOpen,
        isMenuOpen,
      };
      const activeLayer = getActiveKeyboardLayer(flags);

      // 1. 放大檢視由 OriginalImageViewer 獨佔
      if (activeLayer === 'zoom') {
        return;
      }

      // 2. 確認框獨佔鍵盤，其他分類鍵絕不可作用
      if (activeLayer === 'confirm') {
        if (isDiscardConfirmOpen) {
          const action = resolveDiscardDialogKey(
            event.key,
            discardGuard.selectedOption,
          );
          if (action.type === 'confirm') {
            event.preventDefault();
            commitDecision('discard');
          } else if (action.type === 'cancel') {
            event.preventDefault();
            setDiscardGuard(resetDiscardGuard());
          } else if (action.type === 'select') {
            event.preventDefault();
            setDiscardGuard((prev) =>
              selectDiscardDialogOption(prev, action.option),
            );
          } else if (
            event.key === ' ' ||
            event.key === 'z' ||
            event.key === 'Z' ||
            event.key === 'd' ||
            event.key === 'D' ||
            event.key === 'i' ||
            event.key === 'I' ||
            event.key === 'h' ||
            event.key === 'H' ||
            event.key === 'f' ||
            event.key === 'F' ||
            event.key === 'm' ||
            event.key === 'M'
          ) {
            event.preventDefault();
          }
          return;
        }

        if (extraConfirm) {
          const action = resolveStandardConfirmKey(
            event.key,
            extraConfirm.selectedOption,
          );
          if (action.type === 'confirm') {
            event.preventDefault();
            if (extraConfirm.type === 'sync_error') {
              actionQueue.retryAllFailed();
            } else {
              onBackHome();
            }
            setExtraConfirm(null);
          } else if (action.type === 'cancel') {
            event.preventDefault();
            setExtraConfirm(null);
          } else if (action.type === 'select') {
            event.preventDefault();
            setExtraConfirm({ ...extraConfirm, selectedOption: action.option });
          } else {
            event.preventDefault();
          }
        }
        return;
      }

      // 3. 選單由 CameraMenuModal 獨佔
      if (activeLayer === 'menu') {
        return;
      }

      // 4. 分類畫面本身
      const { sortCommand } = dispatchSortKeyEvent(event.key, flags);
      if (!sortCommand) {
        return;
      }

      if (sortCommand === 'undo') {
        if (history.length > 0) {
          event.preventDefault();
          handleUndo();
        }
        return;
      }

      if (!isActiveSorting) {
        return;
      }

      switch (sortCommand) {
        case 'keep_jpg':
          event.preventDefault();
          handleDecide('keep_jpg');
          break;
        case 'discard':
          event.preventDefault();
          handleDecide('discard');
          break;
        case 'keep_both':
          event.preventDefault();
          handleDecide('keep_both');
          break;
        case 'zoom':
          if (currentJpg) {
            event.preventDefault();
            setIsOriginalOpen(true);
          }
          break;
        case 'cycle_display':
          event.preventDefault();
          cycleDisplayMode();
          break;
        case 'toggle_clean':
          event.preventDefault();
          toggleCleanMode();
          break;
        case 'open_menu':
          event.preventDefault();
          setIsMenuOpen(true);
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    actionQueue,
    commitDecision,
    currentJpg,
    cycleDisplayMode,
    discardGuard.selectedOption,
    extraConfirm,
    handleDecide,
    handleUndo,
    history.length,
    isActiveSorting,
    isConfirmOpen,
    isDiscardConfirmOpen,
    isMenuOpen,
    isOriginalOpen,
    onBackHome,
    toggleCleanMode,
  ]);

  // Pointer Events：支援觸控與滑鼠拖曳滑動＋雙擊看原圖
  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (
      !isActiveSorting ||
      isOriginalOpen ||
      isMenuOpen ||
      isConfirmOpen ||
      displayMode === 'detail'
    ) {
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

  const totalAllPhotos = pairedPhotos.length + orphanPhotos.length;
  const completedAllCount = history.length;
  const remainingAllCount = Math.max(0, totalAllPhotos - completedAllCount);
  const progressPercent =
    totalAllPhotos > 0
      ? Math.min(100, Math.round((completedAllCount / totalAllPhotos) * 100))
      : 100;

  const progressText = (() => {
    if (phase === 'paired') {
      return `第 ${pairedIndex + 1} / ${pairedPhotos.length} 張`;
    }
    if (phase === 'orphan_prompt') {
      return `成對 ${pairedPhotos.length} / ${pairedPhotos.length} 張（剩 ${orphanPhotos.length} 張落單）`;
    }
    if (phase === 'orphans') {
      return `落單 第 ${orphanIndex + 1} / ${orphanPhotos.length} 張`;
    }
    if (totalAllPhotos === 0) {
      return '0 / 0 張';
    }
    return `已完成 ${completedAllCount} / ${totalAllPhotos} 張`;
  })();

  const cameraSeqText =
    phase === 'orphans'
      ? `落單 ${orphanIndex + 1}/${orphanPhotos.length}`
      : `${pairedIndex + 1}/${pairedPhotos.length}`;

  const keepRightLabel = isRawOnly ? '留 RAW' : '留 JPG';
  const keepRightStampLabel = isRawOnly ? '留下 RAW' : '留 JPG';

  const syncStatus: 'idle' | 'syncing' | 'error' =
    queueSnapshot.failedJobs.length > 0
      ? 'error'
      : queueSnapshot.pendingCount > 0
        ? 'syncing'
        : 'idle';

  const batteryLevel: 1 | 2 | 3 =
    syncStatus === 'error' || queueSnapshot.pendingCount >= 3
      ? 1
      : queueSnapshot.pendingCount > 0
        ? 2
        : 3;

  const syncLabelText =
    syncStatus === 'error'
      ? '同步失敗'
      : syncStatus === 'syncing'
        ? '搬檔中'
        : '已同步';
  const queueNumText =
    syncStatus === 'error'
      ? `${queueSnapshot.failedJobs.length}!`
      : String(queueSnapshot.pendingCount);

  // 非分類中狀態（落單提示／完成畫面）：保持原本外觀，留給任務 010
  if (!isActiveSorting) {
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
                <span className="sort-progress-count">{progressText}</span>
                <span className="sort-stat-chip sort-stat-keep">
                  留 JPG {decisionStats.keepJpg}
                </span>
                <span className="sort-stat-chip sort-stat-star">
                  ★ 都留 {decisionStats.keepBoth}
                </span>
                <span className="sort-stat-chip sort-stat-discard">
                  都不留 {decisionStats.discard}
                </span>
                <span className="sort-stat-chip sort-stat-savings sort-stat-secondary">
                  預計省下 {formatFileSize(decisionStats.totalPendingDeleteBytes)}
                </span>
                <span className="sort-stat-chip sort-stat-rating sort-stat-secondary">
                  相機星號：{ratingSnapshot.ratedCount} 張
                </span>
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
              <strong>背景同步失敗（已自動重試 3 次仍無法完成）：</strong>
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

        {phase === 'orphan_prompt' ? (
          <main className="sort-complete-wrap">
            <section className="sort-complete-card">
              <h2>上傳完成了嗎？</h2>
              <p className="sort-orphan-prompt-lead">
                剩下 <strong>{orphanPhotos.length}</strong> 張只有 JPG 或只有 RAW
              </p>
              <p className="sort-complete-subtitle">
                {pairedPhotos.length > 0
                  ? '成對照片已全部分完。如果還在邊上傳邊分類，RAW 或 JPG 可能尚未傳完，可先回首頁稍後再處理。'
                  : '這個資料夾目前沒有成對照片，如果檔案都已經上傳完成，可以直接繼續分類這些落單照片。'}
              </p>

              {queueSnapshot.pendingCount > 0 && (
                <p className="sort-complete-sync-note">
                  還有 {queueSnapshot.pendingCount} 個動作在背景處理中，不影響繼續分類。
                </p>
              )}

              <div className="sort-complete-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleStartOrphans}
                >
                  已完成，繼續處理落單照片
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleBackHomeClick}
                >
                  還沒，回首頁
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
              </div>
            </section>
          </main>
        ) : (
          <main className="sort-complete-wrap">
            <section className="sort-complete-card">
              <h2>
                {totalAllPhotos === 0
                  ? '沒有待分類的照片'
                  : '這個資料夾的照片已全部分類完成！'}
              </h2>
              <p className="sort-complete-subtitle">
                資料夾：{importSummary.folder.name}
              </p>

              <dl className="sort-complete-stats">
                <div className="sort-complete-stat">
                  <dt>本次處理照片</dt>
                  <dd>{completedAllCount} 張</dd>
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
                <div className="sort-complete-stat sort-complete-stat-wide">
                  <dt>待刪除／預計省下空間</dt>
                  <dd>
                    {decisionStats.totalPendingDeleteCount} 個檔案（
                    {formatFileSize(decisionStats.totalPendingDeleteBytes)}）
                  </dd>
                </div>
              </dl>

              {queueSnapshot.pendingCount > 0 && (
                <p className="sort-complete-sync-note">
                  還有 {queueSnapshot.pendingCount} 個動作在背景處理中，請稍候再關閉分頁。
                </p>
              )}

              {decisionStats.totalPendingDeleteCount === 0 && (
                <div className="sort-cleanup-box">
                  {emptyCleanup.status === 'running' && (
                    <p className="sort-complete-sync-note">
                      正在清理已清空的原始子資料夾…
                      {emptyCleanup.total > 0
                        ? `（${emptyCleanup.completed} / ${emptyCleanup.total}${
                            emptyCleanup.currentFolderPath
                              ? `：${emptyCleanup.currentFolderPath}`
                              : ''
                          }）`
                        : ''}
                    </p>
                  )}
                  {emptyCleanup.status === 'done' && (
                    <div className="sort-complete-note">
                      {emptyCleanup.result.trashedFolders.length > 0
                        ? `已將 ${emptyCleanup.result.trashedFolders.length} 個空的原始子資料夾移入 Drive 垃圾桶。`
                        : '沒有需要清理的空原始子資料夾。'}
                      {emptyCleanup.result.failedFolders.length > 0 && (
                        <div className="sort-cleanup-error-inline">
                          另有 {emptyCleanup.result.failedFolders.length} 個空資料夾未能移入垃圾桶。
                          <button
                            type="button"
                            className="sort-retry-inline-btn"
                            onClick={() => void runEmptyFolderCleanup()}
                          >
                            重試清理
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {emptyCleanup.status === 'error' && (
                    <div className="sort-cleanup-error-box" role="alert">
                      <span>清理空資料夾失敗：{emptyCleanup.message}</span>
                      <button
                        type="button"
                        className="sort-retry-inline-btn"
                        onClick={() => void runEmptyFolderCleanup()}
                      >
                        重試
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="sort-complete-actions">
                {decisionStats.totalPendingDeleteCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isEnteringReview}
                    onClick={() => void handleEnterReviewClick()}
                  >
                    {isEnteringReview ? '等待背景同步完成…' : '進入待刪除複查'}
                  </button>
                )}
                <button
                  type="button"
                  className={
                    decisionStats.totalPendingDeleteCount > 0
                      ? 'btn btn-secondary'
                      : 'btn btn-primary'
                  }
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
                {decisionStats.totalPendingDeleteCount === 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={isEnteringReview}
                    onClick={() => void handleEnterReviewClick()}
                  >
                    查看待刪除複查
                  </button>
                )}
              </div>
            </section>
          </main>
        )}
      </div>
    );
  }

  // 分類進行中：相機播放畫面風格（設計稿 A3）
  const detailPreviewUrl =
    currentPreviewResolution.kind === 'drive_thumb' ||
    currentPreviewResolution.kind === 'arw_ready'
      ? currentPreviewResolution.url
      : null;

  const isDetailPreviewLoading =
    currentPreviewResolution.kind === 'refreshing_drive_thumb' ||
    currentPreviewResolution.kind === 'arw_loading';

  const detailPreviewLoadingLabel =
    currentPreviewResolution.kind === 'refreshing_drive_thumb'
      ? '縮圖連結已過期，正在重新取得預覽…'
      : '正在讀取 ARW 內嵌預覽…';

  return (
    <div
      className={`cam-sort-app ${!displaySettings.osdVignette ? 'no-vignette' : ''} ${
        !displaySettings.osdStroke ? 'no-stroke' : ''
      }`}
      data-mode={displayMode}
    >
      <div className="cam-viewport">
        {/* 滿版照片舞台（資訊與無資訊模式） */}
        {displayMode !== 'detail' && (
          <main
            className="cam-stage"
            onDoubleClick={(event) => event.preventDefault()}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerCancel}
          >
            <div
              className={`cam-photo-card ${isSnappingBack ? 'is-snapping' : ''}`}
              style={{
                transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) rotate(${dragOffset.x * 0.03}deg)`,
              }}
            >
              {swipeHint === 'keep_jpg' && (
                <div
                  className={`cam-swipe-stamp is-keep ${swipeRatio >= 1 ? 'is-ready' : ''}`}
                  style={{ opacity: Math.max(0.25, swipeRatio) }}
                >
                  {keepRightStampLabel}
                </div>
              )}
              {swipeHint === 'discard' && (
                <div
                  className={`cam-swipe-stamp is-discard ${swipeRatio >= 1 ? 'is-ready' : ''}`}
                  style={{ opacity: Math.max(0.25, swipeRatio) }}
                >
                  都不留
                </div>
              )}

              {currentPreviewResolution.kind === 'refreshing_drive_thumb' ? (
                <div className="cam-photo-placeholder">
                  <div className="sort-spinner" aria-hidden="true" />
                  <span>縮圖連結已過期，正在重新取得預覽…</span>
                </div>
              ) : currentPreviewResolution.kind === 'drive_thumb' ? (
                <img
                  key={`${currentPreviewFile?.id}:${currentPreviewResolution.url}:${thumbRetryVersion}`}
                  src={currentPreviewResolution.url}
                  alt={currentPreviewFile?.name ?? currentPair?.stem ?? ''}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="cam-photo-img"
                  onError={() => {
                    if (currentPreviewFile) {
                      void refreshThumbnailMetadata(currentPreviewFile.id);
                    }
                  }}
                />
              ) : currentPreviewResolution.kind === 'arw_ready' ? (
                <img
                  key={`arw-embedded:${currentRaw?.id}`}
                  src={currentPreviewResolution.url}
                  alt={currentRaw?.name ?? currentPair?.stem ?? ''}
                  draggable={false}
                  className="cam-photo-img"
                />
              ) : currentPreviewResolution.kind === 'arw_loading' ? (
                <div className="cam-photo-placeholder">
                  <div className="sort-spinner" aria-hidden="true" />
                  <span>正在讀取 ARW 內嵌預覽…</span>
                </div>
              ) : (
                <div className="cam-photo-placeholder">
                  <div className="sort-placeholder-title">無法預覽</div>
                  <div className="sort-placeholder-sub">
                    無法載入縮圖預覽（{currentPreviewFile?.name ?? currentPair?.stem}），仍可直接分類。
                  </div>
                  <div
                    className="sort-placeholder-actions"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {currentPreviewFile && (
                      <button
                        type="button"
                        className="cam-osd-key"
                        onClick={(e) => {
                          e.stopPropagation();
                          void refreshThumbnailMetadata(currentPreviewFile.id, true);
                        }}
                      >
                        重新載入縮圖
                      </button>
                    )}
                    {currentJpg && (
                      <button
                        type="button"
                        className="cam-osd-key is-menu"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsOriginalOpen(true);
                        }}
                      >
                        看原圖 [F]
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </main>
        )}

        {/* 模式 1：資訊模式（四角 OSD） */}
        {displayMode === 'info' && currentPair && (
          <div className="cam-osd">
            <div className="cam-osd-row">
              <div
                className="cam-osd-tl"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={cycleDisplayMode}
                title="點擊切換顯示模式（資訊 → 詳細 → 無資訊）"
              >
                <div className="cam-tl-primary">
                  <PlayIcon className="cam-ic" />
                  <FolderIcon className="cam-ic cam-ic-sm" />
                  <span>{cameraSeqText}</span>
                  <span className="cam-folder-name">
                    {importSummary.folder.name}
                  </span>
                </div>
                <div className="cam-tl-secondary">
                  <span>
                    留JPG <b>{decisionStats.keepJpg}</b>
                  </span>
                  <span className="c-star">
                    ★都留 <b>{decisionStats.keepBoth}</b>
                  </span>
                  <span className="c-del">
                    不留 <b>{decisionStats.discard}</b>
                  </span>
                  <span className="c-save">
                    省 <b>{formatFileSize(decisionStats.totalPendingDeleteBytes)}</b>
                  </span>
                  {ratingSnapshot.ratedCount > 0 && (
                    <span className="c-star">
                      相機星號 <b>{ratingSnapshot.ratedCount}</b>
                    </span>
                  )}
                </div>
              </div>

              <div
                className="cam-osd-tr"
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  className={`cam-hw-item ${
                    syncStatus === 'syncing'
                      ? 'is-syncing'
                      : syncStatus === 'error'
                        ? 'is-error'
                        : ''
                  }`}
                  onClick={handleSyncIconClick}
                  title="背景同步狀態"
                >
                  <CardIcon className="cam-ic" />
                  <span className="cam-sub-lbl">{syncLabelText}</span>
                </button>
                <div className="cam-hw-item" title="背景佇列待處理動作數">
                  <BatteryIcon level={batteryLevel} className="cam-ic cam-ic-batt" />
                  <span>{queueNumText}</span>
                </div>
                <button
                  type="button"
                  className="cam-osd-key"
                  onClick={cycleDisplayMode}
                  title="循環顯示模式 (D / I)"
                >
                  DISP
                </button>
                <button
                  type="button"
                  className="cam-osd-key is-menu"
                  onClick={() => setIsMenuOpen(true)}
                  title="開啟相機分頁選單 (M)"
                >
                  MENU [M]
                </button>
              </div>
            </div>

            <div className="cam-osd-bottom">
              <div className="cam-osd-bottom-upper">
                <div
                  className="cam-osd-bl"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={cycleDisplayMode}
                  title="點擊切換顯示模式"
                >
                  <span className="cam-file-title">{currentPair.stem}</span>
                  {currentQuality && (
                    <span
                      className={`cam-quality-badge ${
                        currentQuality.variant === 'jpg_only'
                          ? 'is-jpg'
                          : currentQuality.variant === 'raw_only'
                            ? 'is-raw'
                            : ''
                      }`}
                    >
                      {currentQuality.label}
                    </span>
                  )}
                  {hasCurrentStar && (
                    <span
                      className="cam-rating-osd"
                      aria-label={`相機評等 ${currentRating} 星`}
                    >
                      <StarIcon className="cam-ic cam-ic-sm" />
                      {currentRating}
                    </span>
                  )}
                </div>

                <div
                  className="cam-key-guide"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className="cam-k-act is-del"
                    disabled={isDragging}
                    onClick={() => handleDecide('discard')}
                    title="都不留 (← / 左滑)"
                  >
                    <span className="cam-arr">◀</span> 都不留
                  </button>
                  <button
                    type="button"
                    className="cam-k-act is-star"
                    disabled={isDragging}
                    onClick={() => handleDecide('keep_both')}
                    title="★ 都留 (↑ / 空白鍵)"
                  >
                    <span className="cam-arr">▲</span> ★都留
                  </button>
                  <button
                    type="button"
                    className="cam-k-act"
                    disabled={isDragging}
                    onClick={() => handleDecide('keep_jpg')}
                    title={`${keepRightLabel} (→ / 右滑)`}
                  >
                    <span className="cam-arr">▶</span> {keepRightLabel}
                  </button>
                  <button
                    type="button"
                    className="cam-k-act"
                    disabled={history.length === 0}
                    onClick={handleUndo}
                    title="復原上一張 (▼ / Z)"
                  >
                    <span className="cam-arr">▼/Z</span> 復原
                  </button>
                </div>
              </div>

              <div
                className="cam-exif-row"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={cycleDisplayMode}
                title="點擊切換顯示模式"
              >
                <div className="cam-exif-main">
                  <span>{currentShootingInfo?.shutterSpeed ?? '—'}</span>
                  <span>{currentShootingInfo?.aperture ?? '—'}</span>
                  <span>{currentShootingInfo?.iso ?? '—'}</span>
                  <span className="cam-ev">
                    {currentShootingInfo?.exposureBias ?? '—'}
                  </span>
                  <span>{currentShootingInfo?.focalLength ?? '—'}</span>
                  <span className="cam-dt">
                    {currentShootingInfo?.captureTime ?? '—'}
                  </span>
                </div>
                <div className="cam-exif-hint">
                  M 選單 · F 放大 · D 顯示切換 · H 只看照片
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 模式 2：詳細模式（照片縮到左側＋右側真實直方圖與完整 EXIF） */}
        {displayMode === 'detail' && currentPair && currentQuality && (
          <DetailViewPanel
            folderName={importSummary.folder.name}
            sequenceText={cameraSeqText}
            pair={currentPair}
            jpgFile={currentJpg}
            rawFile={currentRaw}
            qualityLabel={currentQuality.label}
            qualityVariant={currentQuality.variant}
            rating={currentRating}
            shootingInfo={currentShootingInfo}
            previewUrl={detailPreviewUrl}
            isPreviewLoading={isDetailPreviewLoading}
            previewLoadingLabel={detailPreviewLoadingLabel}
            histogramState={currentHistogramState}
            syncStatus={syncStatus}
            pendingQueueCount={queueSnapshot.pendingCount}
            failedQueueCount={queueSnapshot.failedJobs.length}
            batteryLevel={batteryLevel}
            onPreviewError={() => {
              if (currentPreviewFile) {
                void refreshThumbnailMetadata(currentPreviewFile.id);
              }
            }}
            onCycleDisplay={cycleDisplayMode}
            onOpenMenu={() => setIsMenuOpen(true)}
            onSyncClick={handleSyncIconClick}
            onOpenZoom={currentJpg ? () => setIsOriginalOpen(true) : undefined}
          />
        )}

        {/* 模式 3：無資訊模式仍保留微弱 DISP 按鈕與必要星號徽章 */}
        {displayMode === 'clean' && (
          <>
            {hasCurrentStar && (
              <div
                className="cam-clean-star"
                aria-label={`相機評等 ${currentRating} 星`}
              >
                <StarIcon className="cam-ic cam-ic-sm" />
                <span>{currentRating}</span>
              </div>
            )}
            <button
              type="button"
              className="cam-clean-disp"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={cycleDisplayMode}
              title="切換回資訊顯示 (D / H)"
            >
              DISP [D]
            </button>
          </>
        )}

        {/* 所有模式皆可見：背景同步失敗橫幅 */}
        {queueSnapshot.failedJobs.length > 0 && (
          <div
            className="cam-error-banner"
            role="alert"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="cam-error-banner-body">
              <div className="cam-error-banner-title">
                <CardIcon className="cam-ic cam-ic-sm" />
                <strong>
                  背景同步失敗（{queueSnapshot.failedJobs.length} 項重試後仍失敗）
                </strong>
              </div>
              <ul className="cam-error-banner-list">
                {queueSnapshot.failedJobs.slice(0, 3).map((job) => (
                  <li key={job.id}>
                    <span>
                      {job.label} — {job.error}
                    </span>
                    <button
                      type="button"
                      className="cam-error-inline-btn"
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
              className="cam-error-retry-all"
              onClick={() => actionQueue.retryAllFailed()}
            >
              全部重試
            </button>
          </div>
        )}

        {/* 0.4 秒決定回饋動畫（key 遞增重新觸發，pointer-events: none，絕不阻擋連按） */}
        {feedback && (
          <div
            key={feedback.id}
            className={`cam-quick-fb is-burst is-${feedback.kind}`}
            aria-live="polite"
          >
            <div className="cam-fb-glyph">
              {feedback.kind === 'keep_both' && (
                <>
                  <LockIcon className="cam-fb-svg is-accent" />
                  <StarIcon className="cam-fb-svg is-star" />
                </>
              )}
              {feedback.kind === 'keep_jpg' && (
                <QualityFrameIcon label="JPG" className="cam-fb-svg-wide" />
              )}
              {feedback.kind === 'keep_raw' && (
                <QualityFrameIcon label="RAW" className="cam-fb-svg-wide" />
              )}
              {feedback.kind === 'discard' && (
                <TrashIcon className="cam-fb-svg" />
              )}
              {feedback.kind === 'undo' && <UndoIcon className="cam-fb-svg" />}
            </div>
            <div className="cam-fb-caption">
              {feedback.kind === 'keep_both'
                ? '★ 都留'
                : feedback.kind === 'keep_jpg'
                  ? '留 JPG'
                  : feedback.kind === 'keep_raw'
                    ? '留下 RAW'
                    : feedback.kind === 'discard'
                      ? '都不留'
                      : '已復原'}
            </div>
          </div>
        )}

        {/* 層級 3：相機分頁選單（按 M 或 MENU 開啟） */}
        {isMenuOpen && (
          <CameraMenuModal
            rootFolderName={rootFolder.name}
            importFolderName={importSummary.folder.name}
            remainingCount={remainingAllCount}
            completedCount={completedAllCount}
            totalCount={totalAllPhotos}
            pendingDeleteCount={decisionStats.totalPendingDeleteCount}
            pendingDeleteBytes={decisionStats.totalPendingDeleteBytes}
            pendingQueueCount={queueSnapshot.pendingCount}
            failedQueueCount={queueSnapshot.failedJobs.length}
            isEnteringReview={isEnteringReview}
            displayMode={displayMode}
            displaySettings={displaySettings}
            canZoomOriginal={Boolean(currentJpg)}
            onClose={() => setIsMenuOpen(false)}
            onBackHome={handleBackHomeClick}
            onEnterReview={() => void handleEnterReviewClick()}
            onCycleDisplayMode={cycleDisplayMode}
            onUpdateDisplaySettings={handleUpdateDisplaySettings}
            onOpenZoom={() => {
              if (currentJpg) {
                setIsOriginalOpen(true);
              }
            }}
            onOpenSyncError={handleSyncIconClick}
          />
        )}

        {/* 層級 2：相機選單樣式確認框（星號左滑保護 / 同步錯誤 / 背景處理中離開） */}
        {isDiscardConfirmOpen && currentPair && discardGuard.rating !== null && (
          <CameraConfirmDialog
            title={
              <>
                <LockIcon className="cam-ic cam-ic-sm cam-ic-accent" />
                <span>相機評等保護</span>
              </>
            }
            badge={`★${discardGuard.rating}`}
            badgeVariant="star"
            body={
              <>
                這張在相機上打過 <strong>{discardGuard.rating} 星</strong>
                ，確定要移至待刪除嗎？
              </>
            }
            meta={`${currentPair.stem} · ${getPairSizeSummary(currentPair, currentJpg, currentRaw)} → 待刪除/`}
            cancelLabel="取消"
            confirmLabel="確定刪除"
            hintText="◀ 再按一次直接刪除 · ▶/▲▼ 切換選項 · ENTER 確定 · ESC 取消"
            selectedOption={discardGuard.selectedOption}
            onSelectOption={(opt) =>
              setDiscardGuard((prev) => selectDiscardDialogOption(prev, opt))
            }
            onCancel={() => setDiscardGuard(resetDiscardGuard())}
            onConfirm={() => commitDecision('discard')}
          />
        )}

        {!isDiscardConfirmOpen && extraConfirm?.type === 'sync_error' && (
          <CameraConfirmDialog
            title={
              <>
                <CardIcon className="cam-ic cam-ic-sm cam-ic-danger" />
                <span>Drive 背景同步錯誤</span>
              </>
            }
            badge={`ERR ${queueSnapshot.failedJobs.length}`}
            badgeVariant="danger"
            body={
              <>
                有 <strong>{queueSnapshot.failedJobs.length} 項</strong>{' '}
                搬檔重試後仍失敗，是否立即全部重試？
              </>
            }
            meta={queueSnapshot.failedJobs
              .slice(0, 2)
              .map((j) => j.label)
              .join(' · ')}
            cancelLabel="稍後處理"
            confirmLabel="確定重試"
            hintText="◀ ▶ / ▲ ▼ 選擇項目 · ENTER 確定 · ESC 取消"
            selectedOption={extraConfirm.selectedOption}
            onSelectOption={(opt) =>
              setExtraConfirm({ type: 'sync_error', selectedOption: opt })
            }
            onCancel={() => setExtraConfirm(null)}
            onConfirm={() => {
              actionQueue.retryAllFailed();
              setExtraConfirm(null);
            }}
          />
        )}

        {!isDiscardConfirmOpen && extraConfirm?.type === 'leave_home' && (
          <CameraConfirmDialog
            title={
              <>
                <CardIcon className="cam-ic cam-ic-sm cam-ic-accent" />
                <span>背景搬檔尚未完成</span>
              </>
            }
            badge={`待辦 ${queueSnapshot.pendingCount}`}
            badgeVariant="accent"
            body={
              <>
                背景還有 <strong>{queueSnapshot.pendingCount} 個動作</strong>{' '}
                在處理中
                {queueSnapshot.failedJobs.length > 0
                  ? `（另有 ${queueSnapshot.failedJobs.length} 項失敗）`
                  : ''}
                ，確定現在要返回首頁嗎？
              </>
            }
            meta="建議等候右上角記憶卡顯示「已同步」再離開。"
            cancelLabel="繼續等待"
            confirmLabel="仍要返回"
            hintText="◀ ▶ / ▲ ▼ 選擇項目 · ENTER 確定 · ESC 取消"
            selectedOption={extraConfirm.selectedOption}
            onSelectOption={(opt) =>
              setExtraConfirm({ type: 'leave_home', selectedOption: opt })
            }
            onCancel={() => setExtraConfirm(null)}
            onConfirm={() => {
              setExtraConfirm(null);
              onBackHome();
            }}
          />
        )}

        {/* 層級 1：放大檢視（按 F 或雙擊開啟） */}
        {isOriginalOpen && currentJpg && (
          <OriginalImageViewer
            driveClient={driveClient}
            file={currentJpg}
            shootingInfo={currentShootingInfo}
            loadOriginalBlob={loadOriginalBlob}
            onClose={() => setIsOriginalOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
