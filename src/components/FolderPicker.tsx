import { useCallback, useEffect, useState } from 'react';
import type { DriveClient, DriveFile } from '../drive';
import { inspectRootFolderCandidate } from '../logic/rootFolderGuard';
import type { RootFolderConfig } from '../storage/rootFolder';

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface FolderPickerProps {
  driveClient: DriveClient;
  currentRootFolder: RootFolderConfig | null;
  onSelect: (folder: RootFolderConfig) => void;
  onCancel?: () => void;
}

const MY_DRIVE_ROOT: BreadcrumbItem = {
  id: 'root',
  name: '我的雲端硬碟',
};

export function FolderPicker({
  driveClient,
  currentRootFolder,
  onSelect,
  onCancel,
}: FolderPickerProps) {
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([MY_DRIVE_ROOT]);
  const [subfolders, setSubfolders] = useState<DriveFile[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [checkingFolderId, setCheckingFolderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    candidate: RootFolderConfig;
    parent: RootFolderConfig | null;
  } | null>(null);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];
  const parentOfCurrentFolder =
    breadcrumbs.length >= 2 ? breadcrumbs[breadcrumbs.length - 2] : null;

  const loadSubfolders = useCallback(
    async (folderId: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const list = await driveClient.listSubfolders(folderId);
        setSubfolders(list);
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : '無法讀取雲端硬碟資料夾清單。';
        setError(message);
      } finally {
        setIsLoading(false);
      }
    },
    [driveClient],
  );

  useEffect(() => {
    void loadSubfolders(currentFolder.id);
  }, [currentFolder.id, loadSubfolders]);

  const handleEnterFolder = (folder: DriveFile) => {
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleBreadcrumbClick = (index: number) => {
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleCandidateSelect = async (
    candidate: RootFolderConfig,
    knownParent: RootFolderConfig | null,
  ) => {
    if (checkingFolderId) {
      return;
    }

    setCheckingFolderId(candidate.id);
    setError(null);
    try {
      const inspection = await inspectRootFolderCandidate(
        driveClient,
        candidate.id,
        knownParent,
      );
      if (inspection.looksLikeImport) {
        setPendingConfirm({
          candidate,
          parent: inspection.parentFolder,
        });
        return;
      }
      onSelect(candidate);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : '檢查資料夾內容時發生錯誤。';
      setError(message);
    } finally {
      setCheckingFolderId(null);
    }
  };

  return (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>選擇 Google Drive 根資料夾</h2>
          <p className="muted">
            請選『放匯入資料夾的那一層』，例如 <code>相機</code>，不要點進某一次的匯入資料夾。
          </p>
        </div>
        {onCancel && currentRootFolder && (
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            取消
          </button>
        )}
      </div>

      <nav className="breadcrumbs" aria-label="資料夾路徑">
        {breadcrumbs.map((crumb, index) => {
          const isLast = index === breadcrumbs.length - 1;
          return (
            <span key={crumb.id} className="breadcrumb-item">
              {index > 0 && <span className="breadcrumb-sep">/</span>}
              <button
                type="button"
                className={`breadcrumb-btn ${isLast ? 'is-current' : ''}`}
                disabled={isLast}
                onClick={() => handleBreadcrumbClick(index)}
              >
                {crumb.name}
              </button>
            </span>
          );
        })}
      </nav>

      {currentFolder.id !== 'root' && (
        <div className="picker-current-bar">
          <span>
            目前位置：<strong>{currentFolder.name}</strong>
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={checkingFolderId !== null}
            onClick={() =>
              void handleCandidateSelect(
                { id: currentFolder.id, name: currentFolder.name },
                parentOfCurrentFolder,
              )
            }
          >
            {checkingFolderId === currentFolder.id
              ? '檢查中…'
              : '使用此資料夾作為根資料夾'}
          </button>
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadSubfolders(currentFolder.id)}
          >
            重試
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="empty-state">正在讀取資料夾…</div>
      ) : subfolders.length === 0 ? (
        <div className="empty-state">這個資料夾底下沒有其他子資料夾。</div>
      ) : (
        <ul className="folder-list">
          {subfolders.map((folder) => {
            const isSelected = currentRootFolder?.id === folder.id;
            return (
              <li key={folder.id} className="folder-row">
                <button
                  type="button"
                  className="folder-enter-btn"
                  onClick={() => handleEnterFolder(folder)}
                >
                  <span className="folder-icon" aria-hidden="true">
                    📁
                  </span>
                  <span className="folder-name">{folder.name}</span>
                  {isSelected && <span className="badge badge-info">目前設定</span>}
                </button>
                <div className="folder-row-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleEnterFolder(folder)}
                  >
                    開啟
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={checkingFolderId !== null}
                    onClick={() =>
                      void handleCandidateSelect(
                        { id: folder.id, name: folder.name },
                        currentFolder,
                      )
                    }
                  >
                    {checkingFolderId === folder.id ? '檢查中…' : '選取'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pendingConfirm && (
        <div
          className="picker-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="確認根資料夾層級"
          onClick={() => setPendingConfirm(null)}
        >
          <div
            className="picker-modal-card"
            onClick={(event) => event.stopPropagation()}
          >
            <h3>這看起來是一次匯入資料夾</h3>
            <p className="picker-modal-message">
              {pendingConfirm.parent
                ? `這個資料夾看起來是一次匯入，而不是根資料夾。要改選它的上一層『${pendingConfirm.parent.name}』嗎？`
                : '這個資料夾看起來是一次匯入，而不是根資料夾。確定要使用這個資料夾嗎？'}
            </p>
            <div className="picker-modal-actions">
              {pendingConfirm.parent && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const target = pendingConfirm.parent!;
                    setPendingConfirm(null);
                    onSelect(target);
                  }}
                >
                  改選上一層
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  const target = pendingConfirm.candidate;
                  setPendingConfirm(null);
                  onSelect(target);
                }}
              >
                仍然使用這個資料夾
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
