import { useMemo, useState } from 'react';
import { useGoogleAuth } from './auth/useGoogleAuth';
import { FolderPicker } from './components/FolderPicker';
import { HomePage } from './components/HomePage';
import { ReviewScreen } from './components/ReviewScreen';
import { SortScreen } from './components/SortScreen';
import { DriveClient, type DriveFile } from './drive';
import type { ImportFolderSummary } from './logic/scanner';
import {
  loadRootFolder,
  saveRootFolder,
  type RootFolderConfig,
} from './storage/rootFolder';

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';

type ActiveView =
  | { type: 'home' }
  | { type: 'sort'; importSummary: ImportFolderSummary }
  | { type: 'review'; importFolder: DriveFile };

export function App() {
  const auth = useGoogleAuth(GOOGLE_CLIENT_ID);
  const [rootFolder, setRootFolder] = useState<RootFolderConfig | null>(() =>
    loadRootFolder(),
  );
  const [isPickingRoot, setIsPickingRoot] = useState(false);
  const [activeView, setActiveView] = useState<ActiveView>({ type: 'home' });

  const driveClient = useMemo(
    () =>
      new DriveClient({
        getAccessToken: auth.getValidAccessToken,
        onUnauthorized: auth.markTokenExpired,
      }),
    [auth.getValidAccessToken, auth.markTokenExpired],
  );

  const handleSelectRootFolder = (folder: RootFolderConfig) => {
    saveRootFolder(folder);
    setRootFolder(folder);
    setActiveView({ type: 'home' });
    setIsPickingRoot(false);
  };

  const handleSignOutClick = () => {
    setActiveView({ type: 'home' });
    void auth.signOut();
  };

  const handleSignInClick = () => {
    void auth.signIn().catch(() => {
      // 錯誤訊息已由 useGoogleAuth 寫入 authError 並顯示於介面
    });
  };

  const handleRenewClick = () => {
    void auth.renewToken(true).catch(() => {
      // 錯誤訊息已由 useGoogleAuth 寫入 authError 並顯示於介面
    });
  };

  const isInWorkspace =
    activeView.type !== 'home' &&
    Boolean(rootFolder) &&
    !isPickingRoot &&
    (auth.isAuthenticated || auth.isExpired);

  if (isInWorkspace && rootFolder) {
    return (
      <div className="sort-app-shell">
        {!auth.isAuthenticated && auth.isExpired && (
          <div className="sort-auth-banner" role="alert">
            <span>
              Google 授權已過期，背景搬檔或刪除將暫時失敗。請重新取得授權後點擊重試。
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={auth.isAuthenticating}
              onClick={handleRenewClick}
            >
              {auth.isAuthenticating ? '重新授權中…' : '重新取得授權'}
            </button>
          </div>
        )}
        {activeView.type === 'sort' ? (
          <SortScreen
            key={activeView.importSummary.folder.id}
            driveClient={driveClient}
            rootFolder={rootFolder}
            importSummary={activeView.importSummary}
            onBackHome={() => setActiveView({ type: 'home' })}
            onEnterReview={(folder) =>
              setActiveView({ type: 'review', importFolder: folder })
            }
          />
        ) : (
          <ReviewScreen
            key={activeView.importFolder.id}
            driveClient={driveClient}
            rootFolder={rootFolder}
            importFolder={activeView.importFolder}
            onBackHome={() => setActiveView({ type: 'home' })}
          />
        )}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-inner">
          <div className="brand">
            <span className="brand-title">照片去留分類器</span>
            <span className="brand-subtitle">Google Drive 照片整理</span>
          </div>

          <div className="auth-controls">
            {auth.isAuthenticated && (
              <>
                <span className="badge badge-success">已登入 Google</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleSignOutClick}
                >
                  登出
                </button>
              </>
            )}

            {!auth.isAuthenticated && auth.isExpired && (
              <>
                <span className="badge badge-warning">授權已過期</span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={auth.isAuthenticating}
                  onClick={handleRenewClick}
                >
                  {auth.isAuthenticating ? '重新授權中…' : '重新取得授權'}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="main-content">
        {!auth.hasClientId ? (
          <section className="card setup-card">
            <h2>尚未設定 Google OAuth Client ID</h2>
            <p>
              請在專案根目錄建立 <code>.env.local</code>，並填入{' '}
              <code>VITE_GOOGLE_CLIENT_ID</code>（可參考 <code>.env.example</code>），完成後重新啟動開發伺服器。
            </p>
          </section>
        ) : (
          <>
            {auth.authError && (
              <div className="alert alert-error" role="alert">
                <span>{auth.authError}</span>
              </div>
            )}

            {!auth.isAuthenticated ? (
              <section className="card login-card">
                <h2>{auth.isExpired ? 'Google 授權已過期' : '登入 Google Drive'}</h2>
                <p className="muted">
                  {auth.isExpired
                    ? '為確保安全，存取權杖僅保存在本次分頁的記憶體中且會定時過期。請重新授權以繼續瀏覽與整理照片。'
                    : '這個工具完全在瀏覽器端運作，照片只在你的 Google Drive 與瀏覽器之間傳輸。登入後即可掃描匯入資料夾並查看未分類照片數量。'}
                </p>
                <div className="login-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={auth.isAuthenticating}
                    onClick={auth.isExpired ? handleRenewClick : handleSignInClick}
                  >
                    {auth.isAuthenticating
                      ? '連線中…'
                      : auth.isExpired
                        ? '重新取得 Google 授權'
                        : '使用 Google 帳號登入'}
                  </button>
                </div>
              </section>
            ) : !rootFolder || isPickingRoot ? (
              <FolderPicker
                driveClient={driveClient}
                currentRootFolder={rootFolder}
                onSelect={handleSelectRootFolder}
                onCancel={rootFolder ? () => setIsPickingRoot(false) : undefined}
              />
            ) : (
              <HomePage
                driveClient={driveClient}
                rootFolder={rootFolder}
                onChangeRootFolder={() => setIsPickingRoot(true)}
                onSelectRootFolder={handleSelectRootFolder}
                onSelectImport={(summary) =>
                  setActiveView({ type: 'sort', importSummary: summary })
                }
                onOpenReview={(summary) =>
                  setActiveView({ type: 'review', importFolder: summary.folder })
                }
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
