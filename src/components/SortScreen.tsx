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
import { ArwPreviewLoader } from '../logic/arwPreview';
import {
  evaluateDiscardGuard,
  formatDiscardWarning,
  INITIAL_DISCARD_GUARD_STATE,
  resetDiscardGuard,
  type DiscardGuardState,
} from '../logic/discardGuard';
import {
  trashEmptyImportFolders,
  type EmptyFolderCleanupResult,
} from '../logic/emptyFolders';
import { DriveFolderCache } from '../logic/folderCache';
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
import type { RootFolderConfig } from '../storage/rootFolder';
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

function getPairKindTag(pair: PhotoPair): {
  label: string;
  isOrphan: boolean;
  variant: 'pair' | 'jpg_only' | 'raw_only';
} {
  if (pair.jpg && pair.raw) {
    return { label: 'JPG + ARW', isOrphan: false, variant: 'pair' };
  }
  if (pair.jpg) {
    return { label: '只有 JPG', isOrphan: true, variant: 'jpg_only' };
  }
  return { label: '只有 RAW', isOrphan: true, variant: 'raw_only' };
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

  const [phase, setPhase] = useState<SortPhase>(initialPhase);
  const [pairedIndex, setPairedIndex] = useState(0);
  const [orphanIndex, setOrphanIndex] = useState(0);
  const [history, setHistory] = useState<DecisionHistoryEntry[]>([]);
  const [showInfo, setShowInfo] = useState(false);
  const [isUiHidden, setIsUiHidden] = useState(false);
  const [headerAwake, setHeaderAwake] = useState(false);
  const [footerAwake, setFooterAwake] = useState(false);
  const [isOriginalOpen, setIsOriginalOpen] = useState(false);
  const [isEnteringReview, setIsEnteringReview] = useState(false);
  const [discardGuard, setDiscardGuard] = useState<DiscardGuardState>(
    INITIAL_DISCARD_GUARD_STATE,
  );
  const [emptyCleanup, setEmptyCleanup] = useState<EmptyCleanupState>({
    status: 'idle',
  });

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
  const headerRef = useRef<HTMLElement | null>(null);
  const actionBarRef = useRef<HTMLElement | null>(null);
  const [chromeHeights, setChromeHeights] = useState({ header: 56, footer: 76 });
  const headerAwakeTimerRef = useRef<number | null>(null);
  const footerAwakeTimerRef = useRef<number | null>(null);

  const wakeHeader = useCallback(() => {
    setHeaderAwake(true);
    if (headerAwakeTimerRef.current !== null) {
      window.clearTimeout(headerAwakeTimerRef.current);
    }
    headerAwakeTimerRef.current = window.setTimeout(() => {
      setHeaderAwake(false);
      headerAwakeTimerRef.current = null;
    }, 2500);
  }, []);

  const wakeFooter = useCallback(() => {
    setFooterAwake(true);
    if (footerAwakeTimerRef.current !== null) {
      window.clearTimeout(footerAwakeTimerRef.current);
    }
    footerAwakeTimerRef.current = window.setTimeout(() => {
      setFooterAwake(false);
      footerAwakeTimerRef.current = null;
    }, 2500);
  }, []);

  useEffect(() => {
    return () => {
      if (headerAwakeTimerRef.current !== null) {
        window.clearTimeout(headerAwakeTimerRef.current);
      }
      if (footerAwakeTimerRef.current !== null) {
        window.clearTimeout(footerAwakeTimerRef.current);
      }
    };
  }, []);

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

  // 追蹤上方列與下方浮動按鈕的實際高度，讓星號徽章、錯誤列、拍攝資訊面板與左滑警告不重疊
  useEffect(() => {
    if (!isActiveSorting) {
      return;
    }

    const updateHeights = () => {
      const headerHeight = headerRef.current?.getBoundingClientRect().height ?? 56;
      const footerHeight = actionBarRef.current?.getBoundingClientRect().height ?? 76;
      setChromeHeights((prev) => {
        const nextHeader = Math.ceil(headerHeight);
        const nextFooter = Math.ceil(footerHeight);
        if (prev.header === nextHeader && prev.footer === nextFooter) {
          return prev;
        }
        return { header: nextHeader, footer: nextFooter };
      });
    };

    updateHeights();

    if (typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(updateHeights);
    if (headerRef.current) {
      observer.observe(headerRef.current);
    }
    if (actionBarRef.current) {
      observer.observe(actionBarRef.current);
    }
    return () => {
      observer.disconnect();
    };
  }, [isActiveSorting]);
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
  const currentPairKind = currentPair ? getPairKindTag(currentPair) : null;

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

  // 同步切換到下一張，並把搬檔／建捷徑工作丟到背景佇列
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

      setIsOriginalOpen(false);
      setDragOffset({ x: 0, y: 0 });
      setIsDragging(false);
      setIsSnappingBack(false);
    },
    [
      actionQueue,
      activeIndex,
      currentPair,
      currentRating,
      discardGuard,
      isActiveSorting,
      orphanPhotos.length,
      pairedPhotos.length,
      phase,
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
    setEmptyCleanup({ status: 'idle' });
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
        if (isActiveSorting) {
          event.preventDefault();
          handleDecide('keep_jpg');
        }
        return;
      }

      if (event.key === 'ArrowLeft') {
        if (isActiveSorting) {
          event.preventDefault();
          handleDecide('discard');
        }
        return;
      }

      if (event.key === 'ArrowUp' || event.key === ' ') {
        if (isActiveSorting) {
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
        if (isActiveSorting && currentJpg) {
          event.preventDefault();
          setIsOriginalOpen(true);
        }
        return;
      }

      if (event.key === 'i' || event.key === 'I') {
        if (isActiveSorting) {
          event.preventDefault();
          setShowInfo((prev) => !prev);
        }
        return;
      }

      if (event.key === 'h' || event.key === 'H') {
        if (isActiveSorting) {
          event.preventDefault();
          setIsUiHidden((prev) => !prev);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    currentJpg,
    handleDecide,
    handleUndo,
    history.length,
    isActiveSorting,
    isOriginalOpen,
  ]);

  // Pointer Events：支援觸控與滑鼠拖曳滑動＋雙擊看原圖
  const handleStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isActiveSorting || isOriginalOpen) {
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

  const keepRightLabel = isRawOnly ? '留下 RAW' : '留 JPG';

  return (
    <div
      className={`sort-screen ${isActiveSorting ? 'is-fullscreen' : ''} ${
        isActiveSorting && isUiHidden ? 'is-ui-hidden' : ''
      }`}
      style={
        isActiveSorting
          ? ({
              '--sort-header-height': `${chromeHeights.header}px`,
              '--sort-footer-height': `${chromeHeights.footer}px`,
            } as React.CSSProperties)
          : undefined
      }
    >
      <header
        ref={headerRef}
        className={`sort-header ${headerAwake ? 'is-awake' : ''}`}
        onPointerDown={(event) => {
          event.stopPropagation();
          if (event.pointerType !== 'mouse') {
            wakeHeader();
          }
        }}
      >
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
              {phase === 'paired' && orphanPhotos.length > 0 && (
                <span className="sort-orphan-note sort-stat-secondary">
                  另有 {orphanPhotos.length} 張落單照片稍後處理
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

          {isActiveSorting && currentPair && (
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
              {currentJpg && (
                <button
                  type="button"
                  className="sort-tool-btn"
                  onClick={() => setIsOriginalOpen(true)}
                  title="下載並放大檢視原圖 (F / 雙擊)"
                >
                  看原圖 (F)
                </button>
              )}
              <button
                type="button"
                className="sort-tool-btn sort-hide-ui-btn"
                onClick={() => setIsUiHidden(true)}
                title="隱藏介面，只看照片 (H)"
              >
                隱藏 (H)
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
        <div
          className="sort-error-banner"
          role="alert"
          onPointerDown={(event) => event.stopPropagation()}
        >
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
      ) : phase === 'completed' ? (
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
      ) : (
        <>
          <main className="sort-stage-container">
            <div
              className="sort-photo-stage"
              onDoubleClick={(event) => event.preventDefault()}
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
                    {keepRightLabel}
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

                {currentPreviewResolution.kind === 'refreshing_drive_thumb' ? (
                  <div className="sort-photo-placeholder">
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
                    className="sort-photo-img"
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
                    className="sort-photo-img"
                  />
                ) : currentPreviewResolution.kind === 'arw_loading' ? (
                  <div className="sort-photo-placeholder">
                    <div className="sort-spinner" aria-hidden="true" />
                    <span>正在讀取 ARW 內嵌預覽…</span>
                  </div>
                ) : (
                  <div className="sort-photo-placeholder">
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
                          className="btn btn-secondary btn-sm"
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
                          className="btn btn-primary btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setIsOriginalOpen(true);
                          }}
                        >
                          看原圖 (F)
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </main>

          {hasCurrentStar && (
            <div
              className="sort-rating-badge"
              aria-label={`相機評等 ${currentRating} 星`}
            >
              ⭐ {currentRating}
            </div>
          )}

          {currentPairKind?.isOrphan && (
            <div
              className={`sort-orphan-badge is-${currentPairKind.variant}`}
              aria-label={`落單照片：${currentPairKind.label}`}
            >
              {currentPairKind.label}
            </div>
          )}

          {discardWarning && (
            <div className="sort-discard-warning" role="alert">
              {discardWarning}
            </div>
          )}

          <div className="sort-filename-pill">
            <span>{currentPair?.stem}</span>
            {currentPairKind && (
              <span
                className={`sort-filename-pair-tag ${
                  currentPairKind.isOrphan ? `is-${currentPairKind.variant}` : ''
                }`}
              >
                {currentPairKind.label}
              </span>
            )}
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

          <footer
            ref={actionBarRef}
            className={`sort-action-bar ${footerAwake ? 'is-awake' : ''}`}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (event.pointerType !== 'mouse') {
                wakeFooter();
              }
            }}
          >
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
                <span>{keepRightLabel} →</span>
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
