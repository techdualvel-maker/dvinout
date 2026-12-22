import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, on, refreshSession, setAccessToken } from './api';
import { configureFormatting } from './format';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [me, setMe] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | signed-in | signed-out

  const loadMe = useCallback(async () => {
    const data = await api('/api/auth/me');
    configureFormatting(data.company);
    setMe(data);
    setStatus('signed-in');
    return data;
  }, []);

  // A reload keeps the user signed in: the refresh cookie buys a new access token.
  useEffect(() => {
    refreshSession()
      .then(loadMe)
      .catch(() => setStatus('signed-out'));
  }, [loadMe]);

  useEffect(() => {
    const offUnauth = on('unauthenticated', () => {
      setAccessToken(null);
      setMe(null);
      setStatus('signed-out');
      queryClient.clear();
    });
    const offPassword = on('passwordRequired', () => {
      setMe((current) => (current ? { ...current, must_change_password: true } : current));
    });
    return () => {
      offUnauth();
      offPassword();
    };
  }, [queryClient]);

  const signIn = useCallback(
    async (path, body) => {
      const { access_token: token } = await api(path, { method: 'POST', body });
      setAccessToken(token);
      return loadMe();
    },
    [loadMe],
  );

  // The password step only emails a code: it returns { challenge, email, resend_in } for the code step.
  const login = useCallback(
    (identifier, password) => api('/api/auth/login', { method: 'POST', body: { identifier, password } }),
    [],
  );
  const verifyLogin = useCallback((challenge, code) => signIn('/api/auth/login/verify', { challenge, code }), [signIn]);
  const resendCode = useCallback((challenge) => api('/api/auth/code/resend', { method: 'POST', body: { challenge } }), []);
  const sendSetupCode = useCallback((email) => api('/api/auth/setup/code', { method: 'POST', body: { email } }), []);
  const setup = useCallback((body) => signIn('/api/auth/setup', body), [signIn]);

  const changePassword = useCallback(
    async (body) => {
      const { access_token: token } = await api('/api/auth/change-password', { method: 'POST', body });
      setAccessToken(token);
      return loadMe();
    },
    [loadMe],
  );

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAccessToken(null);
    setMe(null);
    setStatus('signed-out');
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo(() => {
    const perms = new Set(me?.permissions || []);
    return {
      me,
      status,
      login,
      verifyLogin,
      resendCode,
      sendSetupCode,
      setup,
      logout,
      changePassword,
      reload: loadMe,
      can: (...keys) => keys.some((k) => perms.has(k)),
      isSuperAdmin: me?.role === 'super_admin',
    };
  }, [me, status, login, verifyLogin, resendCode, sendSetupCode, setup, logout, changePassword, loadMe]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  return useContext(AuthContext);
}
