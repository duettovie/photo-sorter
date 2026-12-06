import type { SVGProps } from 'react';

export type CameraIconProps = SVGProps<SVGSVGElement>;

/** 播放圖示 */
export function PlayIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect x="2.5" y="4.5" width="19" height="15" />
      <polygon points="9.5,8.5 16.5,12 9.5,15.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 資料夾圖示 */
export function FolderIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M2.5 5.5h7l2 2.5h10v11h-19z" />
    </svg>
  );
}

/** 保護鎖圖示 */
export function LockIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect x="5" y="10.5" width="14" height="10" />
      <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
      <rect x="11" y="14" width="2" height="3.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 星等圖示 */
export function StarIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <polygon points="12,2.5 14.9,8.8 21.8,9.5 16.6,14.1 18.1,20.9 12,17.3 5.9,20.9 7.4,14.1 2.2,9.5 9.1,8.8" />
    </svg>
  );
}

/** 記憶卡圖示（代表背景同步狀態） */
export function CardIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M5.5 2.5h9.5l4 4v15h-13.5z" />
      <path d="M9 5.5v3.5M12 5.5v3.5M15 6.8v2.2" />
    </svg>
  );
}

export interface BatteryIconProps extends CameraIconProps {
  /** 電池格數：3 = 滿格（待辦 0）、2 = 兩格（待辦 1–2）、1 = 一格（待辦 >= 3 或有錯誤） */
  level: 1 | 2 | 3;
}

/** 電池三段圖示（代表背景待處理動作數） */
export function BatteryIcon({ level, className, ...props }: BatteryIconProps) {
  return (
    <svg
      viewBox="0 0 28 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect x="1.5" y="2.5" width="21" height="13" />
      <rect x="23" y="6" width="3" height="6" fill="currentColor" stroke="none" />
      <rect x="4" y="5" width="4" height="8" fill="currentColor" stroke="none" />
      {level >= 2 && (
        <rect x="10" y="5" width="4" height="8" fill="currentColor" stroke="none" />
      )}
      {level >= 3 && (
        <rect x="16" y="5" width="4" height="8" fill="currentColor" stroke="none" />
      )}
    </svg>
  );
}

export interface QualityFrameIconProps extends CameraIconProps {
  /** 框內文字，預設 "JPG" */
  label?: string;
}

/** 畫質框圖示（例如 JPG / RAW / RAW+J） */
export function QualityFrameIcon({
  label = 'JPG',
  className,
  ...props
}: QualityFrameIconProps) {
  return (
    <svg
      viewBox="0 0 36 22"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect x="1.5" y="2" width="33" height="18" />
      <text
        x="18"
        y="15"
        textAnchor="middle"
        fill="currentColor"
        stroke="none"
        fontFamily="ui-monospace, monospace"
        fontSize={label.length > 3 ? '9.5' : '11.5'}
        fontWeight="700"
      >
        {label}
      </text>
    </svg>
  );
}

/** 垃圾桶圖示 */
export function TrashIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M3.5 6.5h17" />
      <path d="M9 6.5V4h6v2.5" />
      <path d="M6 6.5l1 14h10l1-14" />
      <path d="M10 10.5v6.5M14 10.5v6.5" />
    </svg>
  );
}

/** 返回／復原圖示 */
export function UndoIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="miter"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path d="M8 7H15a5.5 5.5 0 0 1 0 11H6" />
      <polyline points="11,3.5 7,7 11,10.5" />
    </svg>
  );
}

/** 放大鏡圖示（原圖放大檢視） */
export function ZoomIcon({ className, ...props }: CameraIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
      className={className}
      {...props}
    >
      <circle cx="10.5" cy="10.5" r="7" />
      <path d="M16 16l5 5" />
      <path d="M7.5 10.5h6M10.5 7.5v6" />
    </svg>
  );
}
