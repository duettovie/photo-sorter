import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { DriveClient, DriveFile, DriveFileWithPath } from '../drive';
import { ActionQueue } from '../logic/actionQueue';
import { ArwPreviewLoader, type ArwPreviewEntry } from '../logic/arwPreview';
import {
  trashEmptyImportFolders,
  type EmptyFolderCleanupResult,
} from '../logic/emptyFolders';
import { DriveFolderCache, TARGET_FOLDER_NAMES } from '../logic/folderCache';
import {
  applyRescueToGroups,
  findMatchingJpgForStem,
  getPendingGroupKindLabel,
  getPendingGroupSizeBytes,
  groupPendingDeleteFiles,
  planRescueActions,
  summarizePendingGroups,
  type PendingDeleteGroup,
  type RescueDecision,
} from '../logic/pendingReview';
import { toLargeThumbnailUrl } from '../logic/photoMeta';
import {
  resolvePreviewSource,
  type JpgBlobPreviewState,
} from '../logic/previewFallback';
import { formatFileSize } from '../logic/storageStats';
import type { RootFolderConfig } from '../storage/rootFolder';

interface ReviewScreenProps {
  driveClient: DriveClient;
  rootFolder: RootFolderConfig;
  importFolder: DriveFile;
  onBackHome: () => void;
}

interface TrashProgress {
  completed: number;
  total: number;
  currentFileName?: string;
}

interface TrashFailure {
  file: DriveFileWithPath;
  error: string;
}

type CleanupPhase =
  | { status: 'idle' }
  | { status: 'running'; completed: number; total: number; currentFolderPath?: string }
  | { status: 'done'; result: EmptyFolderCleanupResult }
  | { status: 'error'; message: string };

interface ReviewTileProps {
  group: PendingDeleteGroup;
  metadataOverrides: Record<string, DriveFile>;
  failedThumbIds: Record<string, boolean>;
  thumbRetryVersion: number;
  arwPreviewEntry?: ArwPreviewEntry;
  onRequestRefreshThumb: (fileId: string) => void;
  onRequestArwPreview: (fileId: string) => void;
  onSelect: (group: PendingDeleteGroup) => void;
}

function ReviewTile({
  group,
  metadataOverrides,
  failedThumbIds,
  thumbRetryVersion,
  arwPreviewEntry,
  onRequestRefreshThumb,
  onRequestArwPreview,
  onSelect,
}: ReviewTileProps) {
  const tileRef = useRef<HTMLButtonElement | null>(null);
  const [isVisible, setIsVisible] = useState(
    () => typeof IntersectionObserver === 'undefined',
  );

  const previewFile = group.jpg ?? group.raw;
  const resolvedPreviewFile = previewFile
    ? metadataOverrides[previewFile.id]
      ? { ...previewFile, ...metadataOverrides[previewFile.id] }
      : previewFile
    : undefined;

  const driveThumbUrl = toLargeThumbnailUrl(
    resolvedPreviewFile?.thumbnailLink,
    600,
  );
  const isThumbFailed = Boolean(
    resolvedPreviewFile && failedThumbIds[resolvedPreviewFile.id],
  );

  const previewResolution = resolvePreviewSource({
    driveThumbUrl,
    isDriveThumbFailed: isThumbFailed,
    hasRaw: Boolean(group.raw),
    arwEntry: arwPreviewEntry,
    hasJpg: Boolean(group.jpg),
    allowJpgBlobFallback: false,
  });

  const needsArwEmbedded = previewResolution.kind === 'arw_loading';

  // 捲動進入可視範圍附近才觸發 2.5MB 的 ARW 內嵌預覽 Range 請求，節省流量與記憶體
  useEffect(() => {
    if (!needsArwEmbedded || isVisible) {
      return;
    }
    const element = tileRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '300px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [isVisible, needsArwEmbedded]);

  useEffect(() => {
    if (needsArwEmbedded && isVisible && group.raw) {
      onRequestArwPreview(group.raw.id);
    }
  }, [group.raw, isVisible, needsArwEmbedded, onRequestArwPreview]);

  const kindLabel = getPendingGroupKindLabel(group.kind);
  const sizeText = formatFileSize(getPendingGroupSizeBytes(group));

  return (
    <button
      ref={tileRef}
      type="button"
      className="review-tile"
      onClick={() => onSelect(group)}
    >
      <div className="review-tile-media">
        {previewResolution.kind === 'drive_thumb' ? (
          <img
            key={`${resolvedPreviewFile?.id}:${previewResolution.url}:${thumbRetryVersion}`}
            src={previewResolution.url}
            alt={group.stem}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="review-tile-img"
            onError={() => {
              if (resolvedPreviewFile) {
                onRequestRefreshThumb(resolvedPreviewFile.id);
              }
            }}
          />
        ) : previewResolution.kind === 'arw_ready' ? (
          <img
            src={previewResolution.url}
            alt={group.stem}
            decoding="async"
            className="review-tile-img"
          />
        ) : previewResolution.kind === 'arw_loading' ? (
          <div className="review-tile-fallback">
            <div className="review-mini-spinner" aria-hidden="true" />
            <span>讀取 RAW 預覽…</span>
          </div>
        ) : (
          <div className="review-tile-fallback">無法預覽</div>
        )}

        <span className={`review-kind-badge is-${group.kind}`}>
          {kindLabel}
        </span>
      </div>

      <div className="review-tile-meta">
        <span className="review-tile-stem" title={group.stem}>
          {group.stem}
        </span>
        <span className="review-tile-size">{sizeText}</span>
      </div>
    </button>
  );
}

export function ReviewScreen({
  driveClient,
  rootFolder,
  importFolder,
  onBackHome,
}: ReviewScreenProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [groups, setGroups] = useState<PendingDeleteGroup[]>([]);
  const [jpgFolderFiles, setJpgFolderFiles] = useState<DriveFile[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<PendingDeleteGroup | null>(null);
  const [rescuedCount, setRescuedCount] = useState(0);

  // 縮圖重整快取
  const [metadataOverrides, setMetadataOverrides] = useState<
    Record<string, DriveFile>
  >({});
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const [thumbRetryVersion, setThumbRetryVersion] = useState(0);
  const refreshedThumbIdsRef = useRef<Set<string>>(new Set());

  // 點開大圖時的完整 JPG 下載備案狀態（僅大圖使用，縮圖格絕不下載完整 JPG）
  const [modalJpgBlob, setModalJpgBlob] = useState<{
    fileId: string;
    state: JpgBlobPreviewState;
  } | null>(null);

  // 全部丟進垃圾桶狀態
  const [showTrashConfirm, setShowTrashConfirm] = useState(false);
  const [isTrashing, setIsTrashing] = useState(false);
  const [trashProgress, setTrashProgress] = useState<TrashProgress | null>(null);
  const [trashFailures, setTrashFailures] = useState<TrashFailure[]>([]);
  const [trashFinishedSummary, setTrashFinishedSummary] = useState<{
    fileCount: number;
    totalBytes: number;
  } | null>(null);

  // 空資料夾清理狀態
  const [cleanupPhase, setCleanupPhase] = useState<CleanupPhase>({ status: 'idle' });

  // 背景救回工作佇列（與分類畫面沿用相同的 ActionQueue + DriveFolderCache）
  const actionQueue = useMemo(() => {
    const folderCache = new DriveFolderCache(
      driveClient,
      rootFolder.id,
      importFolder.id,
    );
    return new ActionQueue({
      driveClient,
      folderResolver: folderCache,
      concurrency: 2,
    });
  }, [driveClient, rootFolder.id, importFolder.id]);

  const queueSnapshot = useSyncExternalStore(
    actionQueue.subscribe,
    actionQueue.getSnapshot,
    actionQueue.getSnapshot,
  );

  // ARW 內嵌預覽載入器（限制並行數避免同時發太多 2.5MB Range 請求）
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

  // 讀取最新的「待刪除/」與「JPG/」檔案清單
  const loadPendingDeleteData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    setTrashFailures([]);
    setTrashFinishedSummary(null);
    setCleanupPhase({ status: 'idle' });

    try {
      const subfolders = await driveClient.listSubfolders(importFolder.id);
      const pendingFolder = subfolders.find(
        (folder) => folder.name === TARGET_FOLDER_NAMES.pending_delete,
      );
      const jpgFolder = subfolders.find(
        (folder) => folder.name === TARGET_FOLDER_NAMES.jpg,
      );

      const [pendingFiles, jpgFiles] = await Promise.all([
        pendingFolder
          ? driveClient.listFilesRecursive(pendingFolder.id)
          : Promise.resolve<DriveFileWithPath[]>([]),
        jpgFolder
          ? driveClient.listFilesRecursive(jpgFolder.id)
          : Promise.resolve<DriveFileWithPath[]>([]),
      ]);

      setGroups(groupPendingDeleteFiles(pendingFiles));
      setJpgFolderFiles(jpgFiles);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : '讀取待刪除資料夾時發生錯誤。';
      setLoadError(message);
    } finally {
      setIsLoading(false);
    }
  }, [driveClient, importFolder.id]);

  useEffect(() => {
    void loadPendingDeleteData();
  }, [loadPendingDeleteData]);

  // 背景還有救回工作或正在丟垃圾桶時，關閉分頁前跳出警告
  useEffect(() => {
    if (!queueSnapshot.hasUnfinishedWork && !isTrashing) {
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
  }, [isTrashing, queueSnapshot.hasUnfinishedWork]);

  // 按 Esc 關閉彈窗
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      if (selectedGroup) {
        event.preventDefault();
        setSelectedGroup(null);
      } else if (showTrashConfirm && !isTrashing) {
        event.preventDefault();
        setShowTrashConfirm(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isTrashing, selectedGroup, showTrashConfirm]);

  const handleRequestRefreshThumb = useCallback(
    async (fileId: string) => {
      if (refreshedThumbIdsRef.current.has(fileId)) {
        setFailedThumbIds((prev) => ({ ...prev, [fileId]: true }));
        return;
      }

      refreshedThumbIdsRef.current.add(fileId);
      try {
        const fresh = await driveClient.getFileMetadata(fileId);
        setMetadataOverrides((prev) => ({ ...prev, [fileId]: fresh }));
        if (!fresh.thumbnailLink) {
          setFailedThumbIds((prev) => ({ ...prev, [fileId]: true }));
        } else {
          setThumbRetryVersion((version) => version + 1);
        }
      } catch {
        setFailedThumbIds((prev) => ({ ...prev, [fileId]: true }));
      }
    },
    [driveClient],
  );

  const handleRequestArwPreview = useCallback(
    (fileId: string) => {
      arwPreviewLoader.request(fileId, 'normal');
    },
    [arwPreviewLoader],
  );

  const runEmptyFolderCleanup = useCallback(async () => {
    setCleanupPhase({ status: 'running', completed: 0, total: 0 });
    try {
      const result = await trashEmptyImportFolders(
        driveClient,
        importFolder.id,
        (progress) => {
          setCleanupPhase({
            status: 'running',
            completed: progress.completed,
            total: progress.total,
            currentFolderPath: progress.currentFolderPath,
          });
        },
      );
      setCleanupPhase({ status: 'done', result });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : '清理空資料夾時發生錯誤。';
      setCleanupPhase({ status: 'error', message });
    }
  }, [driveClient, importFolder.id]);

  // 從「待刪除/」救回單組照片
  const handleRescue = useCallback(
    (group: PendingDeleteGroup, decision: RescueDecision) => {
      const existingJpg =
        group.kind === 'raw_only'
          ? findMatchingJpgForStem(group.stem, jpgFolderFiles)
          : undefined;
      const ops = planRescueActions(group, decision, existingJpg);

      if (ops.length > 0) {
        const decisionText = decision === 'keep_both' ? '★ 都留' : '留 JPG';
        actionQueue.enqueue({
          label: `救回 ${group.stem}（${decisionText}）`,
          resourceKey: `rescue:${group.id}`,
          kind: 'rescue',
          ops,
        });
      }

      // 若本次把 JPG 救回至 JPG/，同步更新本地 JPG/ 對照表，供後續同一張 RAW 升級 ★ 都留時查找
      if (group.jpg) {
        const rescuedJpg = group.jpg;
        setJpgFolderFiles((prev) => {
          if (prev.some((item) => item.id === rescuedJpg.id)) {
            return prev;
          }
          return [...prev, rescuedJpg];
        });
      }

      setGroups((prev) => applyRescueToGroups(prev, group.id, decision));
      setRescuedCount((count) => count + 1);
      setSelectedGroup(null);
    },
    [actionQueue, jpgFolderFiles],
  );

  const summary = useMemo(() => summarizePendingGroups(groups), [groups]);

  // 確認後逐一呼叫 trashFile 將待刪除檔案丟進 Drive 垃圾桶，全部成功後自動清理空資料夾
  const executeTrashFiles = useCallback(
    async (filesToTrash: DriveFileWithPath[], accumulatedCount = 0, accumulatedBytes = 0) => {
      if (filesToTrash.length === 0) {
        return;
      }

      setShowTrashConfirm(false);
      setIsTrashing(true);
      setTrashFailures([]);
      setTrashProgress({ completed: 0, total: filesToTrash.length });

      // 若仍有背景救回工作正在進行，先等待其完成再執行丟進垃圾桶
      if (actionQueue.getSnapshot().pendingCount > 0) {
        await actionQueue.waitUntilIdle();
      }

      const trashedIds = new Set<string>();
      const failures: TrashFailure[] = [];
      let trashedBytes = accumulatedBytes;
      let trashedCount = accumulatedCount;

      for (let i = 0; i < filesToTrash.length; i += 1) {
        const file = filesToTrash[i];
        setTrashProgress({
          completed: i,
          total: filesToTrash.length,
          currentFileName: file.name,
        });

        try {
          await driveClient.trashFile(file.id);
          trashedIds.add(file.id);
          trashedCount += 1;
          const sizeNum = Number(file.size ?? 0);
          if (Number.isFinite(sizeNum) && sizeNum > 0) {
            trashedBytes += Math.floor(sizeNum);
          }
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : '丟進垃圾桶失敗';
          failures.push({ file, error: message });
        }

        setTrashProgress({
          completed: i + 1,
          total: filesToTrash.length,
          currentFileName: file.name,
        });
      }

      // 將已成功丟進垃圾桶的檔案移出待刪除清單
      setGroups((prev) => {
        const remainingFiles = summarizePendingGroups(prev).allFiles.filter(
          (file) => !trashedIds.has(file.id),
        );
        return groupPendingDeleteFiles(remainingFiles);
      });

      setIsTrashing(false);
      setTrashProgress(null);

      if (failures.length > 0) {
        setTrashFailures(failures);
        setTrashFinishedSummary({
          fileCount: trashedCount,
          totalBytes: trashedBytes,
        });
        return;
      }

      setTrashFinishedSummary({
        fileCount: trashedCount,
        totalBytes: trashedBytes,
      });

      // 全部成功丟進垃圾桶後，清掉已清空的原始上傳子資料夾（絕不碰五個分類資料夾）
      await runEmptyFolderCleanup();
    },
    [actionQueue, driveClient, runEmptyFolderCleanup],
  );

  const handleOpenTrashConfirm = () => {
    if (queueSnapshot.failedJobs.length > 0) {
      const confirmed = window.confirm(
        `還有 ${queueSnapshot.failedJobs.length} 個背景救回動作失敗。建議先點擊「全部重試」再丟進垃圾桶，確定仍要繼續嗎？`,
      );
      if (!confirmed) {
        return;
      }
    }
    setShowTrashConfirm(true);
  };

  const handleBackHomeClick = () => {
    if (isTrashing) {
      return;
    }
    if (queueSnapshot.hasUnfinishedWork) {
      const confirmed = window.confirm(
        `背景還有 ${queueSnapshot.pendingCount} 個救回動作在處理中${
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
  };

  const selectedMatchingJpg = useMemo(() => {
    if (!selectedGroup || selectedGroup.kind !== 'raw_only') {
      return undefined;
    }
    return findMatchingJpgForStem(selectedGroup.stem, jpgFolderFiles);
  }, [jpgFolderFiles, selectedGroup]);

  const selectedPreviewTarget = selectedGroup
    ? (selectedGroup.jpg ?? selectedGroup.raw)
    : undefined;
  const selectedResolvedTarget = selectedPreviewTarget
    ? metadataOverrides[selectedPreviewTarget.id]
      ? { ...selectedPreviewTarget, ...metadataOverrides[selectedPreviewTarget.id] }
      : selectedPreviewTarget
    : undefined;
  const selectedDriveThumbUrl = toLargeThumbnailUrl(
    selectedResolvedTarget?.thumbnailLink,
    800,
  );
  const isSelectedThumbFailed = Boolean(
    selectedResolvedTarget && failedThumbIds[selectedResolvedTarget.id],
  );
  const selectedArwEntry = selectedGroup?.raw
    ? arwPreviewSnapshot.get(selectedGroup.raw.id)
    : undefined;
  const selectedPreviewResolution = useMemo(() => {
    if (!selectedGroup) {
      return { kind: 'unavailable' as const };
    }
    const jpgBlobState: JpgBlobPreviewState =
      selectedGroup.jpg && modalJpgBlob?.fileId === selectedGroup.jpg.id
        ? modalJpgBlob.state
        : { status: 'idle' };

    return resolvePreviewSource({
      driveThumbUrl: selectedDriveThumbUrl,
      isDriveThumbFailed: isSelectedThumbFailed,
      hasRaw: Boolean(selectedGroup.raw),
      arwEntry: selectedArwEntry,
      hasJpg: Boolean(selectedGroup.jpg),
      allowJpgBlobFallback: true,
      jpgBlobState,
    });
  }, [
    isSelectedThumbFailed,
    modalJpgBlob,
    selectedArwEntry,
    selectedDriveThumbUrl,
    selectedGroup,
  ]);

  // 點開大圖時若縮圖失敗且有 RAW，以高優先權載入 ARW 內嵌預覽
  useEffect(() => {
    if (
      selectedGroup?.raw &&
      selectedPreviewResolution.kind === 'arw_loading'
    ) {
      arwPreviewLoader.request(selectedGroup.raw.id, 'high');
    }
  }, [arwPreviewLoader, selectedGroup, selectedPreviewResolution.kind]);

  // 點開大圖時若縮圖與 ARW 預覽都不可用且有 JPG，下載完整 JPG 作為最後備案
  const modalFallbackJpgId =
    selectedGroup?.jpg &&
    (!selectedDriveThumbUrl || isSelectedThumbFailed) &&
    (!selectedGroup.raw || selectedArwEntry?.status === 'unavailable')
      ? selectedGroup.jpg.id
      : null;

  useEffect(() => {
    if (!modalFallbackJpgId) {
      return;
    }

    const controller = new AbortController();
    let createdUrl: string | null = null;
    let active = true;

    setModalJpgBlob({ fileId: modalFallbackJpgId, state: { status: 'loading' } });

    void driveClient
      .downloadFileBlob(modalFallbackJpgId, controller.signal)
      .then((blob) => {
        if (!active) {
          return;
        }
        createdUrl = URL.createObjectURL(blob);
        setModalJpgBlob({
          fileId: modalFallbackJpgId,
          state: { status: 'ready', url: createdUrl },
        });
      })
      .catch(() => {
        if (!active || controller.signal.aborted) {
          return;
        }
        setModalJpgBlob({
          fileId: modalFallbackJpgId,
          state: { status: 'unavailable' },
        });
      });

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [driveClient, modalFallbackJpgId]);

  const trashPercent =
    trashProgress && trashProgress.total > 0
      ? Math.round((trashProgress.completed / trashProgress.total) * 100)
      : 0;

  return (
    <div className="review-screen">
      <header className="sort-header">
        <div className="sort-header-left">
          <button
            type="button"
            className="sort-tool-btn"
            onClick={handleBackHomeClick}
            disabled={isTrashing}
          >
            ← 回首頁
          </button>
          <div className="sort-folder-meta">
            <h1 className="sort-folder-title">
              待刪除複查：{importFolder.name}
            </h1>
            <div className="sort-progress-line">
              <span className="sort-progress-count">
                {summary.groupCount} 組（{summary.fileCount} 個檔案，共{' '}
                {formatFileSize(summary.totalBytes)}）
              </span>
              {rescuedCount > 0 && (
                <span className="sort-stat-chip sort-stat-keep">
                  已救回 {rescuedCount} 組
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="sort-header-right">
          {queueSnapshot.pendingCount > 0 ? (
            <span className="sort-queue-badge is-busy" role="status">
              <span className="sort-queue-dot" aria-hidden="true" />
              還有 {queueSnapshot.pendingCount} 個救回動作在背景處理中
            </span>
          ) : queueSnapshot.failedJobs.length > 0 ? (
            <span className="sort-queue-badge is-error" role="status">
              有 {queueSnapshot.failedJobs.length} 個背景動作失敗
            </span>
          ) : (
            <span className="sort-queue-badge is-idle">背景已同步</span>
          )}

          {!isLoading && !isTrashing && summary.fileCount > 0 && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={handleOpenTrashConfirm}
            >
              全部丟進垃圾桶（{summary.fileCount} 個，{formatFileSize(summary.totalBytes)}）
            </button>
          )}
        </div>
      </header>

      {queueSnapshot.failedJobs.length > 0 && (
        <div className="sort-error-banner" role="alert">
          <div className="sort-error-list">
            <strong>背景救回失敗（已自動重試 3 次仍無法完成）：</strong>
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

      <main className="review-main">
        {isLoading ? (
          <div className="review-center-card">
            <div className="sort-spinner" aria-hidden="true" />
            <div>正在載入「待刪除/」檔案清單…</div>
          </div>
        ) : loadError ? (
          <div className="review-center-card">
            <div className="review-error-text">{loadError}</div>
            <div className="sort-complete-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void loadPendingDeleteData()}
              >
                重新載入
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleBackHomeClick}
              >
                回首頁
              </button>
            </div>
          </div>
        ) : isTrashing && trashProgress ? (
          <div className="review-center-card review-progress-card">
            <h2>正在丟進 Google Drive 垃圾桶…</h2>
            <p className="sort-complete-subtitle">
              已完成 {trashProgress.completed} / {trashProgress.total} 個檔案
              {trashProgress.currentFileName
                ? `（目前：${trashProgress.currentFileName}）`
                : ''}
            </p>
            <div className="review-progress-track" aria-hidden="true">
              <div
                className="review-progress-fill"
                style={{ width: `${trashPercent}%` }}
              />
            </div>
            <p className="review-hint-text">
              請勿關閉分頁，所有檔案皆移至垃圾桶，30 天內仍可救回。
            </p>
          </div>
        ) : (
          <>
            {trashFailures.length > 0 && (
              <div className="review-failure-panel" role="alert">
                <div>
                  <strong>
                    有 {trashFailures.length} 個檔案未能丟進垃圾桶：
                  </strong>
                  <ul>
                    {trashFailures.map((item) => (
                      <li key={item.file.id}>
                        {item.file.name} — {item.error}
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    void executeTrashFiles(
                      trashFailures.map((item) => item.file),
                      trashFinishedSummary?.fileCount ?? 0,
                      trashFinishedSummary?.totalBytes ?? 0,
                    )
                  }
                >
                  重試失敗項目（{trashFailures.length}）
                </button>
              </div>
            )}

            {summary.groupCount === 0 ? (
              <div className="review-center-card">
                <h2>
                  {trashFinishedSummary
                    ? '待刪除檔案已全部丟進 Drive 垃圾桶！'
                    : rescuedCount > 0
                      ? '待刪除資料夾已清空！'
                      : '目前沒有待刪除的檔案'}
                </h2>

                {trashFinishedSummary && (
                  <p className="sort-complete-subtitle">
                    已將 {trashFinishedSummary.fileCount} 個檔案（共{' '}
                    {formatFileSize(trashFinishedSummary.totalBytes)}）移至 Drive
                    垃圾桶，30 天內都可以救回。
                  </p>
                )}

                {cleanupPhase.status === 'running' && (
                  <p className="sort-complete-sync-note">
                    正在清理已清空的原始子資料夾…
                    {cleanupPhase.total > 0
                      ? `（${cleanupPhase.completed} / ${cleanupPhase.total}${
                          cleanupPhase.currentFolderPath
                            ? `：${cleanupPhase.currentFolderPath}`
                            : ''
                        }）`
                      : ''}
                  </p>
                )}

                {cleanupPhase.status === 'done' && (
                  <div className="sort-complete-note">
                    {cleanupPhase.result.trashedFolders.length > 0
                      ? `已將 ${cleanupPhase.result.trashedFolders.length} 個空的原始子資料夾移入 Drive 垃圾桶（已保留 JPG/、RAW/、★精選/、影片/、待刪除/）。`
                      : '沒有需要清理的空原始子資料夾。'}
                    {cleanupPhase.result.failedFolders.length > 0 && (
                      <div className="sort-cleanup-error-inline">
                        另有 {cleanupPhase.result.failedFolders.length} 個空資料夾清理失敗。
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

                {cleanupPhase.status === 'error' && (
                  <div className="sort-cleanup-error-box" role="alert">
                    <span>清理空資料夾失敗：{cleanupPhase.message}</span>
                    <button
                      type="button"
                      className="sort-retry-inline-btn"
                      onClick={() => void runEmptyFolderCleanup()}
                    >
                      重試
                    </button>
                  </div>
                )}

                <div className="sort-complete-actions">
                  {cleanupPhase.status === 'idle' && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={queueSnapshot.pendingCount > 0}
                      onClick={() => void runEmptyFolderCleanup()}
                    >
                      檢查並清理空原始資料夾
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleBackHomeClick}
                  >
                    回首頁
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="review-toolbar">
                  <p className="review-toolbar-hint">
                    點一下任何照片格子即可選擇救回；確認無誤後點右上角或下方「全部丟進垃圾桶」。
                  </p>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={handleOpenTrashConfirm}
                  >
                    全部丟進垃圾桶（{summary.fileCount} 個檔案，
                    {formatFileSize(summary.totalBytes)}）
                  </button>
                </div>

                <div className="review-grid">
                  {groups.map((group) => (
                    <ReviewTile
                      key={group.id}
                      group={group}
                      metadataOverrides={metadataOverrides}
                      failedThumbIds={failedThumbIds}
                      thumbRetryVersion={thumbRetryVersion}
                      arwPreviewEntry={
                        group.raw ? arwPreviewSnapshot.get(group.raw.id) : undefined
                      }
                      onRequestRefreshThumb={(id) =>
                        void handleRequestRefreshThumb(id)
                      }
                      onRequestArwPreview={handleRequestArwPreview}
                      onSelect={setSelectedGroup}
                    />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </main>

      {selectedGroup && (
        <div
          className="review-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`救回選項：${selectedGroup.stem}`}
          onClick={() => setSelectedGroup(null)}
        >
          <div
            className="review-modal-card"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="review-modal-header">
              <div>
                <h3>{selectedGroup.stem}</h3>
                <span className={`review-kind-badge is-${selectedGroup.kind}`}>
                  {getPendingGroupKindLabel(selectedGroup.kind)}
                </span>
              </div>
              <span className="review-tile-size">
                {formatFileSize(getPendingGroupSizeBytes(selectedGroup))}
              </span>
            </div>

            {selectedPreviewResolution.kind === 'drive_thumb' ? (
              <div className="review-modal-preview">
                <img
                  key={`${selectedResolvedTarget?.id}:${selectedPreviewResolution.url}:${thumbRetryVersion}`}
                  src={selectedPreviewResolution.url}
                  alt={selectedGroup.stem}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (selectedResolvedTarget) {
                      void handleRequestRefreshThumb(selectedResolvedTarget.id);
                    }
                  }}
                />
              </div>
            ) : selectedPreviewResolution.kind === 'arw_ready' ||
              selectedPreviewResolution.kind === 'jpg_blob_ready' ? (
              <div className="review-modal-preview">
                <img src={selectedPreviewResolution.url} alt={selectedGroup.stem} />
              </div>
            ) : selectedPreviewResolution.kind === 'arw_loading' ||
              selectedPreviewResolution.kind === 'jpg_blob_loading' ? (
              <div className="review-modal-preview review-modal-no-preview">
                <div className="review-mini-spinner" aria-hidden="true" />
                <span>
                  {selectedPreviewResolution.kind === 'arw_loading'
                    ? '讀取 RAW 預覽…'
                    : '正在下載原圖預覽…'}
                </span>
              </div>
            ) : (
              <div className="review-modal-preview review-modal-no-preview">
                無法預覽
              </div>
            )}

            {selectedGroup.kind === 'other' ? (
              <>
                <p className="review-modal-desc">
                  這是非照片檔案，無法救回為 JPG／RAW；點「全部丟進垃圾桶」時會一併移至垃圾桶。
                </p>
                <div className="review-modal-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSelectedGroup(null)}
                  >
                    取消
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="review-modal-desc">
                  {selectedGroup.kind === 'raw_only'
                    ? selectedMatchingJpg
                      ? '此組的 JPG 已在 JPG/ 資料夾中。選「救回：★ 都留」會把 RAW 搬到 RAW/ 並為該 JPG 建立精選捷徑；選「救回：留 JPG」會把 RAW 搬到 RAW/。'
                      : '這是落單 RAW。選「救回：留 JPG」會把 RAW 搬到 RAW/；選「救回：★ 都留」會把 RAW 搬到 RAW/ 並建立指向該 RAW 的精選捷徑。'
                    : selectedGroup.kind === 'pair'
                      ? '選「救回：留 JPG」會把 JPG 搬到 JPG/（RAW 留在待刪除）；選「救回：★ 都留」會把 JPG 與 RAW 全部救回並建立精選捷徑。'
                      : '這是落單 JPG。選「救回：留 JPG」會把 JPG 搬到 JPG/；選「救回：★ 都留」會搬到 JPG/ 並建立精選捷徑。'}
                </p>
                <div className="review-modal-actions">
                  <button
                    type="button"
                    className="btn review-btn-keep"
                    onClick={() => handleRescue(selectedGroup, 'keep_jpg')}
                  >
                    救回：留 JPG
                  </button>
                  <button
                    type="button"
                    className="btn review-btn-star"
                    onClick={() => handleRescue(selectedGroup, 'keep_both')}
                  >
                    救回：★ 都留
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSelectedGroup(null)}
                  >
                    取消
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {showTrashConfirm && (
        <div
          className="review-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="確認全部丟進垃圾桶"
          onClick={() => setShowTrashConfirm(false)}
        >
          <div
            className="review-modal-card"
            onClick={(event) => event.stopPropagation()}
          >
            <h3>確認丟進 Drive 垃圾桶？</h3>
            <p className="review-confirm-lead">
              {summary.fileCount} 個檔案，共 {formatFileSize(summary.totalBytes)}
              ，丟進 Drive 垃圾桶，30 天內可以救回
            </p>
            <p className="review-modal-desc">
              丟完後會自動把已清空的原始上傳子資料夾（例如 DCIM/100MSDCF/）一併移至垃圾桶，不會影響 JPG/、RAW/、★精選/、影片/、待刪除/。
            </p>
            <div className="review-modal-actions">
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void executeTrashFiles(summary.allFiles)}
              >
                確認丟進垃圾桶
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowTrashConfirm(false)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
