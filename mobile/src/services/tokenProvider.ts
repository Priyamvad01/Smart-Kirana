/**
 * Authentication-ready access token provider abstraction for Phase 24+.
 *
 * Security rule: Never store JWT access or refresh tokens in plain AsyncStorage.
 * Persistent secure storage (e.g., expo-secure-store) belongs to upcoming auth phases.
 */
export interface TokenProvider {
  getAccessToken(): Promise<string | null> | string | null;
}

/**
 * Default safe no-op provider before login/token persistence is connected.
 */
export function createNullTokenProvider(): TokenProvider {
  return {
    getAccessToken: () => null,
  };
}

/**
 * Lightweight volatile memory-only provider useful for runtime dependency injection or tests.
 */
export function createVolatileTokenProvider(
  initialToken: string | null = null,
): TokenProvider & {
  setAccessToken(token: string | null): void;
  clear(): void;
} {
  let currentToken: string | null = initialToken;
  return {
    getAccessToken: () => currentToken,
    setAccessToken: (token: string | null) => {
      currentToken = token?.trim() ? token.trim() : null;
    },
    clear: () => {
      currentToken = null;
    },
  };
}
