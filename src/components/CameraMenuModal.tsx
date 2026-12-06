import { useEffect, useMemo, useState } from 'react';
import { formatFileSize } from '../logic/storageStats';
import {
  getDisplayModeLabel,
  getNextDisplayMode,
  type DisplayMode,
  type DisplaySettings,
} from '../storage/displaySettings';

export interface CameraMenuModalProps {
  rootFolderName: string;
  importFolderName: string;
  remainingCount: number;
  completedCount: number;
  totalCount: number;
  pendingDeleteCount: number;
  pendingDeleteBytes: number;
  pendingQueueCount: number;
  failedQueueCount: number;
  isEnteringReview: boolean;
  displayMode: DisplayMode;
  displaySettings: DisplaySettings;
  canZoomOriginal: boolean;
  onClose: () => void;
  onBackHome: () => void;
  onEnterReview: () => void;
  onCycleDisplayMode: () => void;
  onUpdateDisplaySettings: (next: DisplaySettings) => void;
  onOpenZoom: () => void;
  onOpenSyncError?: () => void;
}

interface MenuItemDef {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  onActivate: () => void;
}

const MENU_TABS = [
  { id: 0, no: '1', label: '回首頁' },
  { id: 1, no: '2', label: '待刪除複查' },
  { id: 2, no: '3', label: '顯示設定' },
  { id: 3, no: '4', label: '說明' },
] as const;

export function CameraMenuModal({
  rootFolderName,
  importFolderName,
  remainingCount,
  completedCount,
  totalCount,
  pendingDeleteCount,
  pendingDeleteBytes,
  pendingQueueCount,
  failedQueueCount,
  isEnteringReview,
  displayMode,
  displaySettings,
  canZoomOriginal,
  onClose,
  onBackHome,
  onEnterReview,
  onCycleDisplayMode,
  onUpdateDisplaySettings,
  onOpenZoom,
  onOpenSyncError,
}: CameraMenuModalProps) {
  const [activeTab, setActiveTab] = useState(0);
  const [focusedIndex, setFocusedIndex] = useState(0);

  const tabItems = useMemo<MenuItemDef[][]>(() => {
    const tab0: MenuItemDef[] = [
      {
        id: 'back-home',
        label: '返回首頁（選擇其他匯入資料夾）',
        value: 'ENTER →',
        onActivate: () => {
          onClose();
          onBackHome();
        },
      },
      {
        id: 'resume',
        label: `繼續分類目前資料夾（剩 ${remainingCount} 張）`,
        value: 'ESC',
        onActivate: onClose,
      },
    ];

    const tab1: MenuItemDef[] = [
      {
        id: 'enter-review',
        label: isEnteringReview
          ? '正在等待背景同步完成並進入複查…'
          : '進入待刪除複查畫面',
        value: `${pendingDeleteCount} 檔 →`,
        disabled: isEnteringReview,
        onActivate: () => {
          onClose();
          onEnterReview();
        },
      },
      {
        id: 'sync-status',
        label:
          failedQueueCount > 0
            ? '檢視並重試失敗的背景同步動作'
            : '背景同步佇列狀態',
        value:
          failedQueueCount > 0
            ? `失敗 ${failedQueueCount} 項`
            : pendingQueueCount > 0
              ? `處理中 ${pendingQueueCount} 項`
              : '待辦 0 · 已同步',
        onActivate: () => {
          if (failedQueueCount > 0 && onOpenSyncError) {
            onClose();
            onOpenSyncError();
          }
        },
      },
    ];

    const tab2: MenuItemDef[] = [
      {
        id: 'current-disp',
        label: '目前 DISP 顯示模式',
        value: getDisplayModeLabel(displayMode),
        onActivate: onCycleDisplayMode,
      },
      {
        id: 'default-disp',
        label: '預設顯示模式（下次進入自動套用）',
        value: getDisplayModeLabel(displaySettings.defaultDisplayMode),
        onActivate: () => {
          onUpdateDisplaySettings({
            ...displaySettings,
            defaultDisplayMode: getNextDisplayMode(
              displaySettings.defaultDisplayMode,
            ),
          });
        },
      },
      {
        id: 'osd-stroke',
        label: 'OSD 細黑描邊與陰影保護',
        value: displaySettings.osdStroke ? '開啟' : '關閉',
        onActivate: () => {
          onUpdateDisplaySettings({
            ...displaySettings,
            osdStroke: !displaySettings.osdStroke,
          });
        },
      },
      {
        id: 'osd-vignette',
        label: 'OSD 上下邊緣淡暗角',
        value: displaySettings.osdVignette ? '開啟' : '關閉',
        onActivate: () => {
          onUpdateDisplaySettings({
            ...displaySettings,
            osdVignette: !displaySettings.osdVignette,
          });
        },
      },
    ];

    if (canZoomOriginal) {
      tab2.push({
        id: 'open-zoom',
        label: '原圖放大檢視（檢查對焦＋小地圖）',
        value: '快捷鍵 [F] →',
        onActivate: () => {
          onClose();
          onOpenZoom();
        },
      });
    }

    return [tab0, tab1, tab2, []];
  }, [
    canZoomOriginal,
    displayMode,
    displaySettings,
    failedQueueCount,
    isEnteringReview,
    onBackHome,
    onClose,
    onCycleDisplayMode,
    onEnterReview,
    onOpenSyncError,
    onOpenZoom,
    onUpdateDisplaySettings,
    pendingDeleteCount,
    pendingQueueCount,
    remainingCount,
  ]);

  const currentItems = useMemo(
    () => tabItems[activeTab] ?? [],
    [activeTab, tabItems],
  );

  // 切換分頁時重置選中列
  const selectTab = (nextTab: number) => {
    const normalized = ((nextTab % MENU_TABS.length) + MENU_TABS.length) % MENU_TABS.length;
    setActiveTab(normalized);
    setFocusedIndex(0);
  };

  // 選單獨佔鍵盤：←→ 切換分頁，↑↓ 選項目，Enter 確定，Esc / M 關閉
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      if (event.key === 'Escape' || event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        setActiveTab((prev) => (prev - 1 + MENU_TABS.length) % MENU_TABS.length);
        setFocusedIndex(0);
        return;
      }

      if (event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        setActiveTab((prev) => (prev + 1) % MENU_TABS.length);
        setFocusedIndex(0);
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        if (currentItems.length > 0) {
          setFocusedIndex(
            (prev) => (prev - 1 + currentItems.length) % currentItems.length,
          );
        }
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        if (currentItems.length > 0) {
          setFocusedIndex((prev) => (prev + 1) % currentItems.length);
        }
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        const item = currentItems[focusedIndex];
        if (item && !item.disabled) {
          item.onActivate();
        }
        return;
      }

      // 選單開著時封鎖所有分類與顯示快捷鍵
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
        event.key === 'f' ||
        event.key === 'F'
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [currentItems, focusedIndex, onClose]);

  const safeFocusedIndex =
    currentItems.length > 0 ? Math.min(focusedIndex, currentItems.length - 1) : 0;

  return (
    <div
      className="cam-menu-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="相機分頁選單"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="cam-menu-shell">
        <div className="cam-menu-tabs-bar" role="tablist">
          {MENU_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`cam-m-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => selectTab(tab.id)}
            >
              <span className="cam-t-no">{tab.no}</span>
              <span>{tab.label}</span>
            </button>
          ))}
          <button
            type="button"
            className="cam-m-close"
            onClick={onClose}
            aria-label="關閉選單"
          >
            ✕ [M/ESC]
          </button>
        </div>

        <div className="cam-menu-body">
          {activeTab === 0 && (
            <div className="cam-tab-pane">
              <div className="cam-pane-heading">
                <h2>匯入資料夾與首頁導覽</h2>
                <span>
                  目前位置：{rootFolderName} / {importFolderName}（已分{' '}
                  {completedCount} / {totalCount}）
                </span>
              </div>
              <div className="cam-menu-list">
                {currentItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.disabled}
                    className={`cam-menu-row ${idx === safeFocusedIndex ? 'focused' : ''}`}
                    onMouseEnter={() => setFocusedIndex(idx)}
                    onClick={item.onActivate}
                  >
                    <span>{item.label}</span>
                    <span className="cam-menu-val">{item.value}</span>
                  </button>
                ))}
              </div>
              <div className="cam-menu-note">
                進度以 Google Drive 檔案實際位置為準，隨時返回首頁或切換裝置皆可無縫接續。
              </div>
            </div>
          )}

          {activeTab === 1 && (
            <div className="cam-tab-pane">
              <div className="cam-pane-heading">
                <h2>待刪除複查</h2>
                <span>
                  待刪除/ 目前已有 {pendingDeleteCount} 個檔案（預計省下{' '}
                  {formatFileSize(pendingDeleteBytes)}）
                </span>
              </div>
              <div className="cam-menu-list">
                {currentItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.disabled}
                    className={`cam-menu-row ${idx === safeFocusedIndex ? 'focused' : ''}`}
                    onMouseEnter={() => setFocusedIndex(idx)}
                    onClick={item.onActivate}
                  >
                    <span>{item.label}</span>
                    <span className="cam-menu-val">{item.value}</span>
                  </button>
                ))}
              </div>
              <div className="cam-menu-note">
                待刪除資料夾內的檔案尚未移至垃圾桶，進入複查畫面後可隨時救回並改為「留 JPG」或「★ 都留」。
              </div>
            </div>
          )}

          {activeTab === 2 && (
            <div className="cam-tab-pane">
              <div className="cam-pane-heading">
                <h2>螢幕 OSD 與顯示設定</h2>
                <span>設定會自動儲存在本機瀏覽器</span>
              </div>
              <div className="cam-menu-list">
                {currentItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.disabled}
                    className={`cam-menu-row ${idx === safeFocusedIndex ? 'focused' : ''}`}
                    onMouseEnter={() => setFocusedIndex(idx)}
                    onClick={item.onActivate}
                  >
                    <span>{item.label}</span>
                    <span className="cam-menu-val">{item.value}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTab === 3 && (
            <div className="cam-tab-pane">
              <div className="cam-pane-heading">
                <h2>操作說明指南（快捷鍵與觸控手勢）</h2>
                <span>所有決定均即時於背景搬移 Drive 檔案</span>
              </div>
              <div className="cam-guide-grid">
                <div className="cam-guide-group-title">
                  PHOTO SORTING / 去留決定
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">◀ / 左滑</span>
                  <span className="cam-guide-desc">
                    都不留（移至 待刪除/；有星號照片需二次確認）
                  </span>
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">▶ / 右滑</span>
                  <span className="cam-guide-desc">
                    留 JPG（JPG → JPG/，RAW → 待刪除/）
                  </span>
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">▲ / 空白鍵</span>
                  <span className="cam-guide-desc">
                    ★ 都留（保留雙檔並建立兩處精選捷徑）
                  </span>
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">▼ / Z</span>
                  <span className="cam-guide-desc">
                    復原上一張（搬回原位並移刪捷徑）
                  </span>
                </div>

                <div className="cam-guide-group-title">
                  DISPLAY &amp; MENU / 檢視與選單
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">D / I</span>
                  <span className="cam-guide-desc">
                    循環顯示模式：資訊 → 詳細直方圖 → 無資訊
                  </span>
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">H</span>
                  <span className="cam-guide-desc">
                    直接切到「無資訊」只看照片，再按回到前一個模式
                  </span>
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">F / 雙擊</span>
                  <span className="cam-guide-desc">
                    放大檢視原圖（滑鼠／單指平移、滾輪／雙指捏合縮放）
                  </span>
                </div>
                <div className="cam-guide-item">
                  <span className="cam-guide-k">M</span>
                  <span className="cam-guide-desc">
                    開啟／關閉選單（◀▶ 換頁、▲▼ 選項目、ENTER 確定）
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="cam-menu-footer">
          <span>◀ ▶ 切換分頁 · ▲ ▼ 選擇項目 · ENTER 執行</span>
          <span>MENU [M] / ESC 回到照片</span>
        </div>
      </div>
    </div>
  );
}
