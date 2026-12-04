import { describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_DRIVE_SCOPE,
  computeTokenExpiresAt,
  isTokenValid,
  requestGoogleAccessToken,
  type GoogleOAuth2Namespace,
} from './googleAuth';

describe('googleAuth', () => {
  it('computeTokenExpiresAt 會扣除緩衝秒數', () => {
    const now = 1_000_000;
    expect(computeTokenExpiresAt(3600, now, 60)).toBe(now + 3540 * 1000);
    expect(computeTokenExpiresAt('1800', now, 60)).toBe(now + 1740 * 1000);
  });

  it('isTokenValid 會正確判斷是否過期', () => {
    const token = { accessToken: 'abc', expiresAt: 2000 };
    expect(isTokenValid(token, 1999)).toBe(true);
    expect(isTokenValid(token, 2000)).toBe(false);
    expect(isTokenValid(null, 1000)).toBe(false);
  });

  it('requestGoogleAccessToken 會使用正確的 Drive scope 並回傳記憶體 token', async () => {
    const requestAccessTokenSpy = vi.fn();
    const initTokenClient = vi.fn<GoogleOAuth2Namespace['initTokenClient']>((config) => {
      expect(config.client_id).toBe('test-client-id');
      expect(config.scope).toBe(GOOGLE_DRIVE_SCOPE);
      return {
        requestAccessToken: (override) => {
          requestAccessTokenSpy(override);
          config.callback({
            access_token: 'mem-token-xyz',
            expires_in: 3600,
          });
        },
      };
    });

    const mockOAuth2: GoogleOAuth2Namespace = {
      initTokenClient,
      revoke: vi.fn(),
    };

    const result = await requestGoogleAccessToken({
      clientId: 'test-client-id',
      prompt: '',
      oauth2: mockOAuth2,
      now: () => 10_000,
    });

    expect(requestAccessTokenSpy).toHaveBeenCalledWith({ prompt: '' });
    expect(result).toEqual({
      accessToken: 'mem-token-xyz',
      expiresAt: 10_000 + 3540 * 1000,
    });
  });

  it('缺少 clientId 時會拋出清楚錯誤', async () => {
    await expect(
      requestGoogleAccessToken({ clientId: '' }),
    ).rejects.toThrow('VITE_GOOGLE_CLIENT_ID');
  });
});
