import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import nock from 'nock';
import { createClient } from '../../src/index.ts';
import { getSharedInstance } from '../../src/utils/sharedInstance.ts';

describe('Auth Module', () => {
  let base44;
  let scope;
  const appId = 'test-app-id';
  const serverUrl = 'https://api.base44.com';
  const appBaseUrl = 'https://api.base44.com';

  beforeEach(() => {
    // Mock window.addEventListener and document for analytics module
    if (typeof window !== 'undefined') {
      if (!window.addEventListener) {
        window.addEventListener = vi.fn();
        window.removeEventListener = vi.fn();
      }
    }
    if (typeof document === 'undefined') {
      global.document = {
        referrer: '',
        visibilityState: 'visible'
      };
    }

    // Create a new client for each test
    base44 = createClient({
      serverUrl,
      appId,
      appBaseUrl,
    });

    // Create a nock scope for mocking API calls
    scope = nock(serverUrl);

    // Enable request debugging for Nock
    nock.disableNetConnect();
    nock.emitter.on('no match', (req) => {
      console.log(`Nock: No match for ${req.method} ${req.path}`);
      console.log('Headers:', req.getHeaders());
    });
  });
  
  afterEach(() => {
    // Clean up any pending mocks
    nock.cleanAll();
    nock.emitter.removeAllListeners('no match');
    nock.enableNetConnect();
    
    // Clean up localStorage if it exists
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear();
    }
  });
  
  describe('me()', () => {
    test('should fetch current user information', async () => {
      const mockUser = {
        id: 'user-123',
        email: 'test@example.com',
        name: 'Test User',
        role: 'user'
      };
      
      // Mock the API response
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .reply(200, mockUser);
        
      // Call the API
      const result = await base44.auth.me();
      
      // Verify the response - auth methods return data directly, not wrapped
      expect(result).toEqual(mockUser);
      expect(result.id).toBe('user-123');
      expect(result.email).toBe('test@example.com');
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
    
    test('should handle authentication errors', async () => {
      // Mock the API error response
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .reply(401, { detail: 'Unauthorized' });
        
      // Call the API and expect an error
      await expect(base44.auth.me()).rejects.toThrow();
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });

    test('shares one in-flight request between concurrent callers', async () => {
      const mockUser = { id: 'user-123', email: 'test@example.com' };

      // A single interceptor: a second GET would hit disableNetConnect and throw.
      scope.get(`/api/apps/${appId}/entities/User/me`).reply(200, mockUser);

      const [first, second] = await Promise.all([
        base44.auth.me(),
        base44.auth.me(),
      ]);

      expect(first).toEqual(mockUser);
      expect(second).toEqual(mockUser);
      expect(scope.isDone()).toBe(true);
    });

    test('does not reuse a resolved user across separate calls', async () => {
      scope.get(`/api/apps/${appId}/entities/User/me`).reply(200, { id: 'user-1' });
      scope.get(`/api/apps/${appId}/entities/User/me`).reply(200, { id: 'user-2' });

      const first = await base44.auth.me();
      const second = await base44.auth.me();

      // Sharing is limited to the in-flight window; identity is never cached.
      expect(first.id).toBe('user-1');
      expect(second.id).toBe('user-2');
      expect(scope.isDone()).toBe(true);
    });

    test('does not retain a rejected request', async () => {
      const mockUser = { id: 'user-123' };
      scope.get(`/api/apps/${appId}/entities/User/me`).reply(401, { detail: 'Unauthorized' });
      scope.get(`/api/apps/${appId}/entities/User/me`).reply(200, mockUser);

      await expect(base44.auth.me()).rejects.toThrow();
      await expect(base44.auth.me()).resolves.toEqual(mockUser);

      expect(scope.isDone()).toBe(true);
    });

    describe('stored token', () => {
      let originalWindow;
      let storage;

      const storeToken = (token) => {
        storage = new Map([['base44_access_token', token], ['token', token]]);
        global.window = {
          location: { search: '', href: 'https://example.com/' },
          localStorage: {
            getItem: (key) => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
            removeItem: (key) => storage.delete(key),
            clear: () => storage.clear(),
          },
        };
        base44.auth.setToken(token, false);
      };

      beforeEach(() => {
        originalWindow = global.window;
      });

      afterEach(() => {
        global.window = originalWindow;
      });

      test('is forgotten when me() rejects it with a 401', async () => {
        storeToken('dead-token');
        scope.get(`/api/apps/${appId}/entities/User/me`).reply(401, { detail: 'Unauthorized' });

        await expect(base44.auth.me()).rejects.toThrow();

        expect(storage.has('base44_access_token')).toBe(false);
        expect(storage.has('token')).toBe(false);
      });

      test('is kept when me() fails for another reason', async () => {
        storeToken('valid-token');
        scope.get(`/api/apps/${appId}/entities/User/me`).reply(503, { detail: 'Unavailable' });

        await expect(base44.auth.me()).rejects.toThrow();

        expect(storage.get('base44_access_token')).toBe('valid-token');
      });

      test('is kept when a login replaced it while me() was in flight', async () => {
        storeToken('dead-token');
        scope
          .get(`/api/apps/${appId}/entities/User/me`)
          .delay(50)
          .reply(401, { detail: 'Unauthorized' });

        const staleRequest = base44.auth.me();
        storage.set('base44_access_token', 'new-token');

        await expect(staleRequest).rejects.toThrow();

        expect(storage.get('base44_access_token')).toBe('new-token');
      });
    });

    test('setToken() drops an in-flight request from the previous identity', async () => {
      scope
        .get(`/api/apps/${appId}/entities/User/me`)
        .delay(50)
        .reply(200, { id: 'anonymous' });
      scope.get(`/api/apps/${appId}/entities/User/me`).reply(200, { id: 'logged-in' });

      const beforeLogin = base44.auth.me();
      base44.auth.setToken('new-access-token', false);
      const afterLogin = await base44.auth.me();

      // The call made after the identity change must not resolve into the
      // request that was already in flight for the anonymous one.
      expect(afterLogin.id).toBe('logged-in');
      await expect(beforeLogin).resolves.toEqual({ id: 'anonymous' });
      expect(scope.isDone()).toBe(true);
    });

    test('a superseded request does not retire the current one', async () => {
      scope
        .get(`/api/apps/${appId}/entities/User/me`)
        .delay(50)
        .reply(200, { id: 'anonymous' });
      // One interceptor for the post-login identity: if the settling anonymous
      // request retires it, the third caller issues a second GET and this test
      // hits disableNetConnect.
      scope
        .get(`/api/apps/${appId}/entities/User/me`)
        .delay(50)
        .reply(200, { id: 'logged-in' });

      const beforeLogin = base44.auth.me();
      base44.auth.setToken('new-access-token', false);
      const afterLogin = base44.auth.me();

      // Let the anonymous request settle while the post-login one is still in
      // flight, then join it.
      await expect(beforeLogin).resolves.toEqual({ id: 'anonymous' });
      const joined = base44.auth.me();

      expect(await afterLogin).toEqual({ id: 'logged-in' });
      expect(await joined).toEqual({ id: 'logged-in' });
      expect(scope.isDone()).toBe(true);
    });

    test('setToken() clears the analytics session context', () => {
      const analyticsState = getSharedInstance('analytics', () => ({}));
      analyticsState.sessionContext = { user_id: 'anonymous-user', session_id: 's1' };

      base44.auth.setToken('new-access-token', false);

      expect(analyticsState.sessionContext).toBeNull();
    });

    test('setToken() attributes subsequent browser analytics to the new user', async () => {
      vi.stubGlobal('window', {
        location: { origin: appBaseUrl, pathname: '/', search: '' },
        localStorage: { getItem: () => null },
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
      });
      const analyticsState = getSharedInstance('analytics', () => ({}));
      const wasInitialized = analyticsState.wasInitializationTracked;
      analyticsState.wasInitializationTracked = true;
      let browserClient;
      try {
        browserClient = createClient({ serverUrl, appId, appBaseUrl });
        scope.get(`/api/apps/${appId}/entities/User/me`)
          .matchHeader('authorization', 'Bearer old-access-token')
          .reply(200, { id: 'old-user' });
        scope.post(`/api/apps/${appId}/analytics/track/batch`, (body) =>
          body.events.length === 1 && body.events[0].event_name === 'before_login' && body.events[0].user_id === 'old-user')
          .matchHeader('authorization', 'Bearer old-access-token')
          .reply(200, { accepted: 1 });
        browserClient.auth.setToken('old-access-token', false);
        browserClient.analytics.track({ eventName: 'before_login' });
        await browserClient.experiments.flush();

        scope.get(`/api/apps/${appId}/entities/User/me`)
          .matchHeader('authorization', 'Bearer new-access-token')
          .reply(200, { id: 'new-user' });
        scope.post(`/api/apps/${appId}/analytics/track/batch`, (body) =>
          body.events.length === 1 && body.events[0].event_name === 'after_login' && body.events[0].user_id === 'new-user')
          .matchHeader('authorization', 'Bearer new-access-token')
          .reply(200, { accepted: 1 });
        browserClient.auth.setToken('new-access-token', false);
        browserClient.analytics.track({ eventName: 'after_login' });
        await browserClient.experiments.flush();

        expect(scope.isDone()).toBe(true);
      } finally {
        browserClient?.cleanup();
        analyticsState.wasInitializationTracked = wasInitialized;
        vi.unstubAllGlobals();
      }
    });
  });

  describe('updateMe()', () => {
    test('should update current user data', async () => {
      const updateData = {
        name: 'Updated Name',
        email: 'updated@example.com'
      };
      
      const updatedUser = {
        id: 'user-123',
        ...updateData,
        role: 'user'
      };
      
      // Mock the API response
      scope.put(`/api/apps/${appId}/entities/User/me`, updateData)
        .reply(200, updatedUser);
        
      // Call the API
      const result = await base44.auth.updateMe(updateData);
      
      // Verify the response - auth methods return data directly, not wrapped
      expect(result).toEqual(updatedUser);
      expect(result.name).toBe('Updated Name');
      expect(result.email).toBe('updated@example.com');
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
    
    test('should handle validation errors', async () => {
      const invalidData = {
        email: 'invalid-email'
      };
      
      // Mock the API error response
      scope.put(`/api/apps/${appId}/entities/User/me`, invalidData)
        .reply(400, { detail: 'Invalid email format' });
        
      // Call the API and expect an error
      await expect(base44.auth.updateMe(invalidData)).rejects.toThrow();
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
  });
  
  describe('login()', () => {
    test('should throw error when not in browser environment', () => {
      // Mock window as undefined to simulate non-browser environment
      const originalWindow = global.window;
      delete global.window;
      
      expect(() => {
        base44.auth.redirectToLogin('/dashboard');
      }).toThrow('Login method can only be used in a browser environment');
      
      // Restore window
      global.window = originalWindow;
    });
    
    test('should redirect to login page with correct URL in browser environment', () => {
      // Mock window object
      const mockLocation = { href: '' };
      const originalWindow = global.window;
      global.window = {
        location: mockLocation
      };

      const nextUrl = 'https://example.com/dashboard';
      base44.auth.redirectToLogin(nextUrl);

      // Verify the redirect URL was set correctly
      expect(mockLocation.href).toBe(
        `${appBaseUrl}/login?from_url=${encodeURIComponent(nextUrl)}`
      );

      // Restore window
      global.window = originalWindow;
    });
    
    test('should use current URL when nextUrl is not provided', () => {
      // Mock window object
      const currentUrl = 'https://example.com/current-page';
      const mockLocation = { href: currentUrl };
      const originalWindow = global.window;
      global.window = {
        location: mockLocation
      };

      base44.auth.redirectToLogin();

      // Verify the redirect URL uses current URL
      expect(mockLocation.href).toBe(
        `${appBaseUrl}/login?from_url=${encodeURIComponent(currentUrl)}`
      );

      // Restore window
      global.window = originalWindow;
    });

    test('should keep a valid stored token when redirecting to login', () => {
      const mockLocalStorage = { removeItem: vi.fn(), getItem: vi.fn(), setItem: vi.fn(), clear: vi.fn() };
      const mockLocation = { href: 'https://example.com/current-page' };
      const originalWindow = global.window;
      global.window = { localStorage: mockLocalStorage, location: mockLocation };

      base44.auth.redirectToLogin();

      expect(mockLocalStorage.removeItem).not.toHaveBeenCalled();
      expect(mockLocation.href).toContain('/login?from_url=');

      global.window = originalWindow;
    });

    test('should use appBaseUrl for login redirect when provided', () => {
      const customAppBaseUrl = 'https://custom-app.example.com';
      const clientWithCustomUrl = createClient({
        serverUrl,
        appId,
        appBaseUrl: customAppBaseUrl,
      });

      // Mock window.location
      const originalWindow = global.window;
      const mockLocation = { href: '' };
      global.window = {
        location: mockLocation
      };

      const nextUrl = 'https://example.com/dashboard';
      clientWithCustomUrl.auth.redirectToLogin(nextUrl);

      // Verify the redirect URL uses the custom appBaseUrl
      expect(mockLocation.href).toBe(
        `${customAppBaseUrl}/login?from_url=${encodeURIComponent(nextUrl)}`
      );

      // Restore window
      global.window = originalWindow;
    });

    test('should use relative URL for login redirect when appBaseUrl is not provided', () => {
      // Create a client without appBaseUrl
      const clientWithoutAppBaseUrl = createClient({
        serverUrl,
        appId,
      });

      // Mock window.location
      const originalWindow = global.window;
      const mockLocation = { href: '', origin: 'https://current-app.com' };
      global.window = {
        location: mockLocation
      };

      const nextUrl = 'https://example.com/dashboard';
      clientWithoutAppBaseUrl.auth.redirectToLogin(nextUrl);

      // Verify the redirect URL uses a relative path (no appBaseUrl prefix)
      expect(mockLocation.href).toBe(
        `/login?from_url=${encodeURIComponent(nextUrl)}`
      );

      // Restore window
      global.window = originalWindow;
    });
  });
  
  describe('logout()', () => {
    test('should remove token from axios headers', async () => {
      // Set a token first
      base44.auth.setToken('test-token', false);
      
      // Mock the API response for me() call
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, { id: 'user-123', email: 'test@example.com' });
      
      // Verify token is set by making a request
      await base44.auth.me();
      expect(scope.isDone()).toBe(true);
      
      // Call logout
      base44.auth.logout();
      
      // Mock another me() call to verify no Authorization header is sent
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .matchHeader('Authorization', (val) => !val) // Should not have Authorization header
        .reply(401, { detail: 'Unauthorized' });
      
      // Verify no Authorization header is sent after logout (should throw 401)
      await expect(base44.auth.me()).rejects.toThrow();
      expect(scope.isDone()).toBe(true);
    });
    
    test('should remove token from localStorage in browser environment', async () => {
      // Mock window and localStorage
      const mockLocalStorage = {
        removeItem: vi.fn(),
        getItem: vi.fn(),
        setItem: vi.fn(),
        clear: vi.fn()
      };
      const originalWindow = global.window;
      global.window = {
        localStorage: mockLocalStorage,
        location: {
          reload: vi.fn()
        }
      };
      
      // Set a token to localStorage first
      base44.auth.setToken('test-token', true);
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('base44_access_token', 'test-token');
      
      // Call logout
      base44.auth.logout();
      
      // Verify token was removed from localStorage
      expect(mockLocalStorage.removeItem).toHaveBeenCalledWith('base44_access_token');
      expect(mockLocalStorage.removeItem).toHaveBeenCalledWith('token');
      
      // Restore window
      global.window = originalWindow;
    });
    
    test('should handle localStorage errors gracefully', async () => {
      // Mock window and localStorage with error
      const mockLocalStorage = {
        removeItem: vi.fn().mockImplementation(() => {
          throw new Error('localStorage error');
        })
      };
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const originalWindow = global.window;
      global.window = {
        localStorage: mockLocalStorage,
        location: {
          reload: vi.fn()
        }
      };
      
      // Call logout - should not throw
      base44.auth.logout();
      
      // Verify error was logged
      expect(consoleSpy).toHaveBeenCalledWith('Error removing token from local storage:', expect.any(Error));
      
      // Restore
      consoleSpy.mockRestore();
      global.window = originalWindow;
    });
    
    test('should redirect to specified URL after logout', async () => {
      // Mock window object
      const mockLocation = { href: '' };
      const originalWindow = global.window;
      global.window = {
        location: mockLocation
      };

      const redirectUrl = 'https://example.com/logout-success';
      base44.auth.logout(redirectUrl);

      // Verify redirect to server-side logout endpoint with from_url parameter
      const expectedUrl = `${appBaseUrl}/api/apps/auth/logout?from_url=${encodeURIComponent(redirectUrl)}`;
      expect(mockLocation.href).toBe(expectedUrl);

      // Restore window
      global.window = originalWindow;
    });
    
    test('should redirect to logout endpoint when no redirect URL is provided', async () => {
      // Mock window object
      const mockLocation = { href: 'https://example.com/current-page' };
      const originalWindow = global.window;
      global.window = {
        location: mockLocation
      };

      // Call logout without redirect URL
      base44.auth.logout();

      // Verify redirect to server-side logout endpoint with current page as from_url
      const expectedUrl = `${appBaseUrl}/api/apps/auth/logout?from_url=${encodeURIComponent('https://example.com/current-page')}`;
      expect(mockLocation.href).toBe(expectedUrl);

      // Restore window
      global.window = originalWindow;
    });
  });
  
  describe('setToken()', () => {
    test('should set token in axios headers', async () => {
      const token = 'test-access-token';
      
      base44.auth.setToken(token, false);
      
      // Mock the API response for me() call
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .matchHeader('Authorization', `Bearer ${token}`)
        .reply(200, { id: 'user-123', email: 'test@example.com' });
      
      // Verify token is set by making a request
      await base44.auth.me();
      expect(scope.isDone()).toBe(true);
    });
    
    test('should save token to localStorage when requested', () => {
      // Mock window and localStorage
      const mockLocalStorage = {
        setItem: vi.fn(),
        getItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn()
      };
      const originalWindow = global.window;
      global.window = {
        localStorage: mockLocalStorage
      };
      
      const token = 'test-access-token';
      base44.auth.setToken(token, true);
      
      // Verify token was saved to localStorage
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith('base44_access_token', token);
      
      // Restore window
      global.window = originalWindow;
    });
    
    test('should not save token to localStorage when not requested', () => {
      // Mock window and localStorage
      const mockLocalStorage = {
        setItem: vi.fn(),
        getItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn()
      };
      const originalWindow = global.window;
      global.window = {
        localStorage: mockLocalStorage
      };
      
      const token = 'test-access-token';
      base44.auth.setToken(token, false);
      
      // Verify token was not saved to localStorage
      expect(mockLocalStorage.setItem).not.toHaveBeenCalled();
      
      // Restore window
      global.window = originalWindow;
    });
    
    test('should handle empty token gracefully', async () => {
      base44.auth.setToken('', false);
      
      // Mock the API response for me() call
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .matchHeader('Authorization', (val) => !val) // Should not have Authorization header
        .reply(401, { detail: 'Unauthorized' });
      
      // Verify no Authorization header is sent (should throw 401)
      await expect(base44.auth.me()).rejects.toThrow();
      expect(scope.isDone()).toBe(true);
    });
    
    test('should handle localStorage errors gracefully', () => {
      // Mock window and localStorage with error
      const mockLocalStorage = {
        setItem: vi.fn().mockImplementation(() => {
          throw new Error('localStorage error');
        })
      };
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const originalWindow = global.window;
      global.window = {
        localStorage: mockLocalStorage
      };
      
      const token = 'test-access-token';
      base44.auth.setToken(token, true);
      
      // Verify error was logged
      expect(consoleSpy).toHaveBeenCalledWith('Error saving token to local storage:', expect.any(Error));
      
      // Restore
      consoleSpy.mockRestore();
      global.window = originalWindow;
    });
  });
  
  describe('loginViaEmailPassword()', () => {
    test('should login successfully with email and password', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123'
      };
      
      const mockResponse = {
        access_token: 'test-access-token',
        user: {
          id: 'user-123',
          email: 'test@example.com',
          name: 'Test User'
        }
      };
      
      // Mock the API response
      scope.post(`/api/apps/${appId}/auth/login`, loginData)
        .reply(200, mockResponse);
        
      // Call the API
      const result = await base44.auth.loginViaEmailPassword(
        loginData.email,
        loginData.password
      );
      
      // Verify the response
      expect(result.access_token).toBe('test-access-token');
      expect(result.user.email).toBe('test@example.com');
      
      // Verify token was set in axios headers by making a subsequent request
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .matchHeader('Authorization', 'Bearer test-access-token')
        .reply(200, { id: 'user-123', email: 'test@example.com' });
      
      await base44.auth.me();
      expect(scope.isDone()).toBe(true);
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
    
    test('should login with turnstile token when provided', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123',
        turnstile_token: 'turnstile-token-123'
      };
      
      const mockResponse = {
        access_token: 'test-access-token',
        user: {
          id: 'user-123',
          email: 'test@example.com'
        }
      };
      
      // Mock the API response
      scope.post(`/api/apps/${appId}/auth/login`, loginData)
        .reply(200, mockResponse);
        
      // Call the API
      const result = await base44.auth.loginViaEmailPassword(
        loginData.email,
        loginData.password,
        loginData.turnstile_token
      );
      
      // Verify the response
      expect(result.access_token).toBe('test-access-token');
      
      // Verify token was set in axios headers by making a subsequent request
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .matchHeader('Authorization', 'Bearer test-access-token')
        .reply(200, { id: 'user-123', email: 'test@example.com' });
      
      await base44.auth.me();
      expect(scope.isDone()).toBe(true);
    });
    
    test('should handle authentication errors and logout', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'wrongpassword'
      };
      
      // Mock the API error response
      scope.post(`/api/apps/${appId}/auth/login`, loginData)
        .reply(401, { detail: 'Invalid credentials' });
        
      // Set a token first to test logout
      base44.auth.setToken('existing-token', false);
      
      // Call the API and expect an error
      await expect(
        base44.auth.loginViaEmailPassword(loginData.email, loginData.password)
      ).rejects.toThrow();
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
    
    test('should handle network errors', async () => {
      const loginData = {
        email: 'test@example.com',
        password: 'password123'
      };
      
      // Mock network error
      scope.post(`/api/apps/${appId}/auth/login`, loginData)
        .replyWithError('Network error');
        
      // Call the API and expect an error
      await expect(
        base44.auth.loginViaEmailPassword(loginData.email, loginData.password)
      ).rejects.toThrow();
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
  });
  
  describe('isAuthenticated()', () => {
    test('should return true when token is valid', async () => {
      const mockUser = {
        id: 'user-123',
        email: 'test@example.com'
      };
      
      // Mock the API response
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .reply(200, mockUser);
        
      // Call the API
      const result = await base44.auth.isAuthenticated();
      
      // Verify the response
      expect(result).toBe(true);
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
    
    test('should return false when token is invalid', async () => {
      // Mock the API error response
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .reply(401, { detail: 'Unauthorized' });
        
      // Call the API
      const result = await base44.auth.isAuthenticated();
      
      // Verify the response
      expect(result).toBe(false);
      
      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
    
    test('should return false on network errors', async () => {
      // Mock network error
      scope.get(`/api/apps/${appId}/entities/User/me`)
        .replyWithError('Network error');

      // Call the API
      const result = await base44.auth.isAuthenticated();

      // Verify the response
      expect(result).toBe(false);

      // Verify all mocks were called
      expect(scope.isDone()).toBe(true);
    });
  });

  describe('loginWithProvider()', () => {
    test('should redirect to google login URL by default', () => {
      const originalWindow = global.window;
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      const win = { location: mockLocation };
      win.parent = win; // not in iframe
      global.window = win;

      base44.auth.loginWithProvider('google', '/dashboard');

      expect(mockLocation.href).toContain(`${appBaseUrl}/api/apps/auth/login?`);
      expect(mockLocation.href).toContain(`app_id=${appId}`);
      expect(mockLocation.href).toContain('from_url=');

      global.window = originalWindow;
    });

    test('should include provider path for non-google providers', () => {
      const originalWindow = global.window;
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      const win = { location: mockLocation };
      win.parent = win;
      global.window = win;

      base44.auth.loginWithProvider('microsoft', '/dashboard');

      expect(mockLocation.href).toContain('/api/apps/auth/microsoft/login?');

      global.window = originalWindow;
    });

    test('should use SSO URL structure for sso provider', () => {
      const originalWindow = global.window;
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      const win = { location: mockLocation };
      win.parent = win;
      global.window = win;

      base44.auth.loginWithProvider('sso', '/dashboard');

      expect(mockLocation.href).toContain(`/api/apps/${appId}/auth/sso/login?`);

      global.window = originalWindow;
    });

    test('should use popup when inside an iframe', () => {
      const originalWindow = global.window;
      const mockPopup = { closed: false, close: vi.fn() };
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      // Simulate iframe: window.parent !== window
      const parentWindow = {};
      global.window = {
        location: mockLocation,
        parent: parentWindow,
        screenX: 0,
        screenY: 0,
        outerWidth: 1024,
        outerHeight: 768,
        open: vi.fn().mockReturnValue(mockPopup),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };

      base44.auth.loginWithProvider('google', '/dashboard');

      // Should NOT have redirected
      expect(mockLocation.href).toBe('');
      // Should have opened a popup
      expect(global.window.open).toHaveBeenCalledTimes(1);
      const openCall = global.window.open.mock.calls[0];
      expect(openCall[0]).toContain('popup_origin=');
      expect(openCall[1]).toBe('base44_auth');

      global.window = originalWindow;
    });

    test('should not use popup when not inside an iframe', () => {
      const originalWindow = global.window;
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      // window.parent === window (not in iframe)
      const win = { location: mockLocation, open: vi.fn() };
      win.parent = win;
      global.window = win;

      base44.auth.loginWithProvider('google', '/dashboard');

      // Should have redirected directly
      expect(mockLocation.href).toContain(`${appBaseUrl}/api/apps/auth/login?`);
      // Should NOT have opened a popup
      expect(global.window.open).not.toHaveBeenCalled();

      global.window = originalWindow;
    });

    test('should handle popup being blocked by browser', () => {
      const originalWindow = global.window;
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      const parentWindow = {};
      global.window = {
        location: mockLocation,
        parent: parentWindow,
        screenX: 0,
        screenY: 0,
        outerWidth: 1024,
        outerHeight: 768,
        open: vi.fn().mockReturnValue(null), // popup blocked
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };

      // Should not throw
      expect(() => {
        base44.auth.loginWithProvider('google', '/dashboard');
      }).not.toThrow();

      global.window = originalWindow;
    });

    test('should redirect on postMessage with valid token from popup', () => {
      const originalWindow = global.window;
      const mockPopup = { closed: false, close: vi.fn() };
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      const parentWindow = {};
      let messageHandler;
      global.window = {
        location: mockLocation,
        parent: parentWindow,
        screenX: 0,
        screenY: 0,
        outerWidth: 1024,
        outerHeight: 768,
        open: vi.fn().mockReturnValue(mockPopup),
        addEventListener: vi.fn((event, handler) => {
          if (event === 'message') messageHandler = handler;
        }),
        removeEventListener: vi.fn(),
      };

      base44.auth.loginWithProvider('google', '/callback');

      // Simulate postMessage from popup
      messageHandler({
        origin: 'https://myapp.com',
        source: mockPopup,
        data: { access_token: 'test-token-123', is_new_user: true },
      });

      // Should redirect with token params
      expect(mockLocation.href).toContain('access_token=test-token-123');
      expect(mockLocation.href).toContain('is_new_user=true');
      // Popup should be closed
      expect(mockPopup.close).toHaveBeenCalled();

      global.window = originalWindow;
    });

    test('should ignore postMessage from wrong origin', () => {
      const originalWindow = global.window;
      const mockPopup = { closed: false, close: vi.fn() };
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      const parentWindow = {};
      let messageHandler;
      global.window = {
        location: mockLocation,
        parent: parentWindow,
        screenX: 0,
        screenY: 0,
        outerWidth: 1024,
        outerHeight: 768,
        open: vi.fn().mockReturnValue(mockPopup),
        addEventListener: vi.fn((event, handler) => {
          if (event === 'message') messageHandler = handler;
        }),
        removeEventListener: vi.fn(),
      };

      base44.auth.loginWithProvider('google', '/callback');

      // Simulate postMessage from wrong origin
      messageHandler({
        origin: 'https://evil.com',
        source: mockPopup,
        data: { access_token: 'stolen-token' },
      });

      // Should NOT have redirected
      expect(mockLocation.href).toBe('');
      expect(mockPopup.close).not.toHaveBeenCalled();

      global.window = originalWindow;
    });

    test('should ignore postMessage from wrong source', () => {
      const originalWindow = global.window;
      const mockPopup = { closed: false, close: vi.fn() };
      const mockLocation = { href: '', origin: 'https://myapp.com' };
      const parentWindow = {};
      let messageHandler;
      global.window = {
        location: mockLocation,
        parent: parentWindow,
        screenX: 0,
        screenY: 0,
        outerWidth: 1024,
        outerHeight: 768,
        open: vi.fn().mockReturnValue(mockPopup),
        addEventListener: vi.fn((event, handler) => {
          if (event === 'message') messageHandler = handler;
        }),
        removeEventListener: vi.fn(),
      };

      base44.auth.loginWithProvider('google', '/callback');

      // Simulate postMessage from correct origin but different source
      messageHandler({
        origin: 'https://myapp.com',
        source: {}, // not the popup
        data: { access_token: 'stolen-token' },
      });

      // Should NOT have redirected
      expect(mockLocation.href).toBe('');
      expect(mockPopup.close).not.toHaveBeenCalled();

      global.window = originalWindow;
    });
  });
});
