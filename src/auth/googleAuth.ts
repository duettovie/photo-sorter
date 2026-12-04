export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

/** 在實際到期前提前視為過期的緩衝秒數 */
export const TOKEN_EXPIRY_BUFFER_SECONDS = 60;

export interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

export interface TokenClientError {
  type?: string;
  message?: string;
}

export interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

export interface GoogleOAuth2Namespace {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
    error_callback?: (error: TokenClientError) => void;
  }) => GoogleTokenClient;
  revoke: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleOAuth2Namespace;
      };
    };
  }
}

export interface MemoryToken {
  accessToken: string;
  /** 到期時間戳（毫秒），已扣除安全緩衝 */
  expiresAt: number;
}

/** 計算 token 到期時間戳（毫秒），預設提前 60 秒視為過期 */
export function computeTokenExpiresAt(
  expiresInSeconds: number | string | undefined,
  nowMs = Date.now(),
  bufferSeconds = TOKEN_EXPIRY_BUFFER_SECONDS,
): number {
  const parsed = Number(expiresInSeconds);
  const validSeconds = Number.isFinite(parsed) && parsed > 0 ? parsed : 3600;
  const effectiveSeconds = Math.max(0, validSeconds - bufferSeconds);
  return nowMs + effectiveSeconds * 1000;
}

/** 檢查記憶體中的 token 是否仍有效 */
export function isTokenValid(token: MemoryToken | null, nowMs = Date.now()): boolean {
  return Boolean(token && token.accessToken && token.expiresAt > nowMs);
}

/** 等待 Google Identity Services 腳本載入完成 */
export function waitForGoogleOAuth2(timeoutMs = 8000): Promise<GoogleOAuth2Namespace> {
  const existing = window.google?.accounts?.oauth2;
  if (existing) {
    return Promise.resolve(existing);
  }

  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = window.setInterval(() => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (oauth2) {
        window.clearInterval(timer);
        resolve(oauth2);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        window.clearInterval(timer);
        reject(new Error('無法載入 Google 登入服務，請檢查網路連線後重新整理頁面。'));
      }
    }, 100);
  });
}

export interface RequestTokenOptions {
  clientId: string;
  /** 傳入 '' 可嘗試靜默續約；未指定則依 Google 預設流程顯示登入／授權畫面 */
  prompt?: string;
  oauth2?: GoogleOAuth2Namespace;
  now?: () => number;
}

/**
 * 透過 Google Identity Services token client 取得 access token。
 * token 僅回傳於記憶體中，不寫入任何瀏覽器持久化儲存。
 */
export async function requestGoogleAccessToken(
  options: RequestTokenOptions,
): Promise<MemoryToken> {
  const { clientId, prompt, now = () => Date.now() } = options;
  if (!clientId.trim()) {
    throw new Error('尚未設定 VITE_GOOGLE_CLIENT_ID，請先參考 .env.example 建立 .env.local。');
  }

  const oauth2 = options.oauth2 ?? (await waitForGoogleOAuth2());

  return new Promise<MemoryToken>((resolve, reject) => {
    let settled = false;

    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_DRIVE_SCOPE,
      callback: (response) => {
        if (settled) {
          return;
        }
        settled = true;

        if (response.error || !response.access_token) {
          const detail = response.error_description || response.error || '未知錯誤';
          reject(new Error(`Google 授權失敗：${detail}`));
          return;
        }

        resolve({
          accessToken: response.access_token,
          expiresAt: computeTokenExpiresAt(response.expires_in, now()),
        });
      },
      error_callback: (err) => {
        if (settled) {
          return;
        }
        settled = true;
        if (err.type === 'popup_closed') {
          reject(new Error('已取消 Google 登入視窗。'));
          return;
        }
        if (err.type === 'popup_failed_to_open') {
          reject(new Error('瀏覽器阻擋了 Google 登入視窗，請允許彈出視窗後再試一次。'));
          return;
        }
        reject(new Error(`Google 登入發生錯誤：${err.message || err.type || '未知錯誤'}`));
      },
    });

    tokenClient.requestAccessToken(prompt !== undefined ? { prompt } : {});
  });
}

/** 撤銷目前的 access token */
export function revokeGoogleAccessToken(
  accessToken: string,
  oauth2: GoogleOAuth2Namespace | undefined = window.google?.accounts?.oauth2,
): Promise<void> {
  return new Promise((resolve) => {
    if (!oauth2 || !accessToken) {
      resolve();
      return;
    }
    oauth2.revoke(accessToken, () => resolve());
  });
}
