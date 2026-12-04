import { useCallback, useEffect, useRef, useState } from 'react';
import type { DriveClient } from '../drive';
import {
  inspectRootFolderCandidate,
  type RootFolderInspection,
} from '../logic/rootFolderGuard';
import {
  scanImportFolders,
  type ImportFolderSummary,
  type ScanProgress,
} from '../logic/scanner';
import { formatFileSize, sumFileSizesBytes } from '../logic/storageStats';
import type { RootFolderConfig } from '../storage/rootFolder';

interface HomePageProps {
  driveClient: DriveClient;
  rootFolder: RootFolderConfig;
  onChangeRootFolder: () => void;
  onSelectRootFolder: (folder: RootFolderConfig) => void;
  onSelectImport: (summary: ImportFolderSummary) => void;
  onOpenReview: (summary: ImportFolderSummary) => void;
}

export function HomePage({
  driveClient,
  rootFolder,
  onChangeRootFolder,
  onSelectRootFolder,
  onSelectImport,
  onOpenReview,
}: HomePageProps) {
  const [summaries, setSummaries] = useState<ImportFolderSummary[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [rootLayerInspection, setRootLayerInspection] =
    useState<RootFolderInspection | null>(null);

  // 避免快速切換根資料夾或重複掃描時舊請求覆蓋新結果
  const scanIdRef = useRef(0);

  const runScan = useCallback(async () => {
    const currentScanId = scanIdRef.current + 1;
    scanIdRef.current = currentScanId;

    setIsScanning(true);
    setError(null);
    setProgress(null);
    setRootLayerInspection(null);

    try {
      const results = await scanImportFolders(
        driveClient,
        rootFolder.id,
        (nextProgress) => {
          if (scanIdRef.current === currentScanId) {
            setProgress(nextProgress);
          }
        },
      );
      if (scanIdRef.current === currentScanId) {
        setSummaries(results);
        if (results.length === 0) {
          const inspection = await inspectRootFolderCandidate(
            driveClient,
            rootFolder.id,
          ).catch(() => null);
          if (scanIdRef.current === currentScanId) {
            setRootLayerInspection(inspection);
          }
        }
      }
    } catch (err: unknown) {
      if (scanIdRef.current === currentScanId) {
        const message =
          err instanceof Error ? err.message : '掃描匯入資料夾時發生錯誤。';
        setError(message);
      }
    } finally {
      if (scanIdRef.current === currentScanId) {
        setIsScanning(false);
      }
    }
  }, [driveClient, rootFolder.id]);

  useEffect(() => {
    void runScan();
  }, [runScan]);

  const activeFolders = summaries.filter((item) => item.needsAttention);
  const completedFolders = summaries.filter((item) => !item.needsAttention);
  const visibleFolders = showCompleted ? summaries : activeFolders;

  return (
    <section className="home-section">
      <div className="card root-bar">
        <div>
          <div className="root-label">目前根資料夾</div>
          <div className="root-name">📁 {rootFolder.name}</div>
        </div>
        <div className="root-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void runScan()}
            disabled={isScanning}
          >
            {isScanning ? '掃描中…' : '重新掃描'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onChangeRootFolder}
          >
            更換根資料夾
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void runScan()}
          >
            重試
          </button>
        </div>
      )}

      {isScanning && (
        <div className="card scan-status">
          <div className="scan-title">正在掃描匯入資料夾…</div>
          {progress && progress.total > 0 ? (
            <div className="muted">
              進度：{progress.completed} / {progress.total}
              {progress.currentFolderName ? `（${progress.currentFolderName}）` : ''}
            </div>
          ) : (
            <div className="muted">正在讀取根資料夾子目錄清單…</div>
          )}
        </div>
      )}

      {!isScanning && !error && (
        <>
          <div className="section-heading">
            <h2>匯入資料夾</h2>
            <span className="muted">
              共 {activeFolders.length} 個待處理資料夾（已自動排除「★全部精選」）
            </span>
          </div>

          {visibleFolders.length === 0 ? (
            <div className="card empty-state">
              {summaries.length === 0 ? (
                rootLayerInspection?.looksLikeImport ? (
                  <div className="empty-state-wrong-layer">
                    <p className="empty-state-warning-text">
                      {rootLayerInspection.parentFolder
                        ? `這個資料夾看起來是一次匯入，而不是根資料夾。要改選它的上一層『${rootLayerInspection.parentFolder.name}』嗎？`
                        : '這個資料夾看起來是一次匯入，而不是根資料夾。請改選放匯入資料夾的那一層。'}
                    </p>
                    <div className="empty-state-actions">
                      {rootLayerInspection.parentFolder && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() =>
                            onSelectRootFolder(rootLayerInspection.parentFolder!)
                          }
                        >
                          改選上一層
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={onChangeRootFolder}
                      >
                        更換根資料夾
                      </button>
                    </div>
                  </div>
                ) : (
                  '這個根資料夾底下目前沒有任何匯入資料夾。'
                )
              ) : (
                '所有匯入資料夾都已整理完畢，且沒有待刪除檔案！'
              )}
            </div>
          ) : (
            <div className="import-grid">
              {visibleFolders.map((item) => {
                const pairedCount = item.pairing.pairedPhotos.length;
                const pendingDeleteBytes = sumFileSizesBytes(
                  item.pairing.pendingDeleteFiles,
                );
                const hasWorkToSort =
                  item.unclassifiedPhotoCount > 0 || item.videoCount > 0;
                const defaultToReview =
                  !hasWorkToSort && item.pendingDeleteCount > 0;

                const handlePrimaryAction = () => {
                  if (defaultToReview) {
                    onOpenReview(item);
                  } else {
                    onSelectImport(item);
                  }
                };

                return (
                  <article
                    key={item.folder.id}
                    className="card import-card import-card-interactive"
                    onClick={handlePrimaryAction}
                  >
                    <div className="import-card-header">
                      <h3>{item.folder.name}</h3>
                      {!item.needsAttention ? (
                        <span className="badge badge-success">已整理完</span>
                      ) : pairedCount > 0 ? (
                        <span className="badge badge-info">
                          {pairedCount} 組待分類
                        </span>
                      ) : item.orphanPhotoCount > 0 ? (
                        <span className="badge badge-warning">
                          {item.orphanPhotoCount} 張落單
                        </span>
                      ) : item.pendingDeleteCount > 0 ? (
                        <span className="badge badge-danger">
                          {item.pendingDeleteCount} 個待刪除
                        </span>
                      ) : null}
                    </div>

                    <dl className="stat-grid">
                      <div className="stat-item stat-primary">
                        <dt>未分類照片組</dt>
                        <dd>{item.unclassifiedPhotoCount}</dd>
                      </div>
                      <div className="stat-item">
                        <dt>其中落單</dt>
                        <dd>{item.orphanPhotoCount} 組</dd>
                      </div>
                      <div className="stat-item">
                        <dt>影片（含附屬檔）</dt>
                        <dd>{item.videoCount} 個</dd>
                      </div>
                      <div className="stat-item">
                        <dt>其他檔案</dt>
                        <dd>{item.otherFileCount} 個</dd>
                      </div>
                      {item.pendingDeleteCount > 0 ? (
                        <button
                          type="button"
                          className="stat-item stat-delete stat-delete-clickable"
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpenReview(item);
                          }}
                        >
                          <span className="stat-delete-text">
                            <span className="stat-delete-label">待刪除/</span>
                            <span className="stat-delete-value">
                              {item.pendingDeleteCount} 個檔案（
                              {formatFileSize(pendingDeleteBytes)}）
                            </span>
                          </span>
                          <span className="stat-delete-action">複查 →</span>
                        </button>
                      ) : (
                        <div className="stat-item stat-delete">
                          <dt>待刪除/</dt>
                          <dd>0 個檔案</dd>
                        </div>
                      )}
                    </dl>

                    <div className="import-card-footer">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm import-enter-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          handlePrimaryAction();
                        }}
                      >
                        {pairedCount > 0
                          ? '開始分類 →'
                          : item.orphanPhotoCount > 0
                            ? '處理落單照片 →'
                            : item.videoCount > 0
                              ? '進入整理影片 →'
                              : item.pendingDeleteCount > 0
                                ? '進入待刪除複查 →'
                                : '開啟資料夾 →'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {completedFolders.length > 0 && (
            <div className="completed-toggle">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowCompleted((prev) => !prev)}
              >
                {showCompleted
                  ? `隱藏已整理完的資料夾（${completedFolders.length} 個）`
                  : `顯示已整理完的資料夾（${completedFolders.length} 個）`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
