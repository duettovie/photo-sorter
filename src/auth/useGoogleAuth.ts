import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isTokenValid,
  requestGoogleAccessToken,
  revokeGoogleAccessToken,
  type MemoryToken,
} from './googleAuth';

export interface GoogleAuthState {
  /** 目前是否持有有效的記憶體 access token */
  isAuthenticated: boolean;
  /** 先前曾登入過，但 token 已過期（或收到 401） */
  isExpired: boolean;
  /** 是否正在進行登入或重新取得 token */
  isAuthenticating: boolean;
  /** 最近一次登入或授權錯誤訊息 */
  authError: string | null;
  /** 是否已設定 VITE_GOOGLE_CLIENT_ID */
  hasClientId: boolean;
  /** 取得有效 token（若過期會嘗試靜默續約，失敗則標記過期並拋錯） */
  getValidAccessToken: () => Promise<string>;
  /** 主動登入（顯示 Google 帳號／授權視窗） */
  signIn: () => Promise<void>;
  /** 重新取得授權（優先靜默續約，若失敗改由互動視窗取得） */
  renewToken: (interactive?: boolean) => Promise<void>;
  /** 外部收到 401 時呼叫，標記 token 已失效 */
  markTokenExpired: () => void;
  /** 登出並清除記憶體中的 token */
  signOut: () => Promise<void>;
}

export function useGoogleAuth(clientId: string): GoogleAuthState {
  const [token, setToken] = useState<MemoryToken | null>(null);
  const [isExpired, setIsExpired] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const tokenRef = useRef<MemoryToken | null>(null);
  const inflightRefreshRef = useRef<Promise<MemoryToken> | null>(null);

  const hasClientId = clientId.trim().length > 0;

  const updateToken = useCallback((next: MemoryToken | null) => {
    tokenRef.current = next;
    setToken(next);
  }, []);

  // 設定定時器：當 token 到期時自動標記為過期，提示使用者重新取得授權
  useEffect(() => {
    if (!token) {
      return;
    }

    const remainingMs = token.expiresAt - Date.now();
    if (remainingMs <= 0) {
      updateToken(null);
      setIsExpired(true);
      return;
    }

    const timer = window.setTimeout(() => {
      updateToken(null);
      setIsExpired(true);
    }, remainingMs);

    return () => window.clearTimeout(timer);
  }, [token, updateToken]);

  const acquireToken = useCallback(
    async (prompt?: string): Promise<MemoryToken> => {
      if (inflightRefreshRef.current) {
        return inflightRefreshRef.current;
      }

      setIsAuthenticating(true);
      setAuthError(null);

      const promise = requestGoogleAccessToken({ clientId, prompt })
        .then((nextToken) => {
          updateToken(nextToken);
          setIsExpired(false);
          setAuthError(null);
          return nextToken;
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'Google 登入失敗。';
          setAuthError(message);
          throw err;
        })
        .finally(() => {
          inflightRefreshRef.current = null;
          setIsAuthenticating(false);
        });

      inflightRefreshRef.current = promise;
      return promise;
    },
    [clientId, updateToken],
  );

  const signIn = useCallback(async () => {
    await acquireToken(undefined);
  }, [acquireToken]);

  const renewToken = useCallback(
    async (interactive = false) => {
      await acquireToken(interactive ? undefined : '');
    },
    [acquireToken],
  );

  const markTokenExpired = useCallback(() => {
    updateToken(null);
    setIsExpired(true);
  }, [updateToken]);

  const getValidAccessToken = useCallback(async (): Promise<string> => {
    if (isTokenValid(tokenRef.current)) {
      return tokenRef.current!.accessToken;
    }

    // 嘗試靜默重新取得；若瀏覽器阻擋或需要重新互動，標記過期並交由 UI 顯示按鈕
    try {
      const refreshed = await acquireToken('');
      return refreshed.accessToken;
    } catch {
      updateToken(null);
      setIsExpired(true);
      throw new Error('Google 登入授權已過期，請點擊「重新取得授權」按鈕繼續。');
    }
  }, [acquireToken, updateToken]);

  const signOut = useCallback(async () => {
    const current = tokenRef.current;
    updateToken(null);
    setIsExpired(false);
    setAuthError(null);
    if (current?.accessToken) {
      await revokeGoogleAccessToken(current.accessToken);
    }
  }, [updateToken]);

  return {
    isAuthenticated: isTokenValid(token),
    isExpired,
    isAuthenticating,
    authError,
    hasClientId,
    getValidAccessToken,
    signIn,
    renewToken,
    markTokenExpired,
    signOut,
  };
}
