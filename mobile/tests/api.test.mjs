import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..", "src");

// Lightweight Node 26 hook so tests execute real @/services TypeScript files natively.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const base = path.join(SRC_ROOT, specifier.slice(2));
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        path.join(base, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { shortCircuit: true, url: pathToFileURL(candidate).href };
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith(pathToFileURL(SRC_ROOT).href)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      for (const candidate of [base, `${base}.ts`, path.join(base, "index.ts")]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { shortCircuit: true, url: pathToFileURL(candidate).href };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(pathToFileURL(SRC_ROOT).href) && url.endsWith(".ts")) {
      const filePath = fileURLToPath(url);
      const raw = fs.readFileSync(filePath, "utf8");
      const transpiled = ts.transpileModule(raw, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      });
      return { shortCircuit: true, format: "module", source: transpiled.outputText };
    }
    return nextLoad(url, context);
  },
});

const {
  ApiClient,
  ApiClientError,
  DEFAULT_ANDROID_EMULATOR_API_BASE_URL,
  DEFAULT_API_TIMEOUT_MS,
  checkApiHealth,
  checkApiReadiness,
  createNullTokenProvider,
  createVolatileTokenProvider,
  loadApiEnvironmentConfig,
  resolveApiBaseUrl,
  resolveApiTimeoutMs,
} = await import("@/services");

function makeJsonResponse(body, { status = 200, requestId = "req-123" } = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...(requestId ? { "X-Request-ID": requestId } : {}),
    },
  });
}

test("API base URL and timeout configuration validate Android emulator & prod URLs safely", () => {
  assert.equal(DEFAULT_ANDROID_EMULATOR_API_BASE_URL, "http://10.0.2.2:8000/api/v1");
  assert.equal(resolveApiBaseUrl(undefined), "http://10.0.2.2:8000/api/v1");
  assert.equal(resolveApiBaseUrl(""), "http://10.0.2.2:8000/api/v1");
  assert.equal(
    resolveApiBaseUrl("https://api.smartkirana.example/api/v1/"),
    "https://api.smartkirana.example/api/v1",
  );
  assert.equal(resolveApiTimeoutMs(undefined), DEFAULT_API_TIMEOUT_MS);
  assert.equal(resolveApiTimeoutMs("8000"), 8000);

  const loaded = loadApiEnvironmentConfig({
    baseUrl: "http://192.168.1.50:8000/api/v1/",
    timeoutMs: 10000,
  });
  assert.deepEqual(loaded, {
    baseUrl: "http://192.168.1.50:8000/api/v1",
    timeoutMs: 10000,
  });

  for (const badUrl of ["not-a-url", "ftp://api.example.com/v1"]) {
    assert.throws(
      () => resolveApiBaseUrl(badUrl),
      (err) => err instanceof ApiClientError && err.kind === "CONFIG_ERROR",
    );
  }
  for (const badTimeout of ["abc", "100", "999999"]) {
    assert.throws(
      () => resolveApiTimeoutMs(badTimeout),
      (err) => err instanceof ApiClientError && err.kind === "CONFIG_ERROR",
    );
  }
});

test("ApiClient constructs URLs, serializes JSON, attaches tokens cleanly, and parses ApiResponse", async () => {
  const tokenProvider = createVolatileTokenProvider("  jwt-sample-token-xyz  ");
  let capturedUrl = "";
  let capturedInit = null;

  const client = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider,
    fetchFn: async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return makeJsonResponse(
        {
          success: true,
          message: "Profile updated.",
          data: { full_name: "Anita Verma" },
          error: null,
          meta: { page: 1, page_size: 20, total_items: 1, total_pages: 1, has_next: false, has_previous: false },
        },
        { status: 200, requestId: "req-abc-789" },
      );
    },
  });

  const result = await client.requestEnvelope("/customer/profile", {
    method: "PATCH",
    query: { include_store: true, ignored: undefined },
    body: { full_name: "Anita Verma" },
  });

  assert.equal(capturedUrl, "http://10.0.2.2:8000/api/v1/customer/profile?include_store=true");
  assert.equal(capturedInit.method, "PATCH");
  assert.equal(capturedInit.headers.Authorization, "Bearer jwt-sample-token-xyz");
  assert.equal(capturedInit.headers["Content-Type"], "application/json");
  assert.equal(capturedInit.body, JSON.stringify({ full_name: "Anita Verma" }));
  assert.deepEqual(result.data, { full_name: "Anita Verma" });
  assert.equal(result.message, "Profile updated.");
  assert.equal(result.requestId, "req-abc-789");
  assert.equal(result.meta?.total_items, 1);

  // Null provider & authenticated: false never send Authorization header
  tokenProvider.clear();
  const nullClient = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: createNullTokenProvider(),
    fetchFn: async (_url, init) => {
      assert.equal("Authorization" in init.headers, false);
      return makeJsonResponse({ success: true, message: "OK", data: { ok: true }, error: null, meta: null });
    },
  });
  const unauthRes = await nullClient.requestEnvelope("/public-check", { authenticated: false });
  assert.deepEqual(unauthRes.data, { ok: true });
});

test("ApiClient handles HTTP 401/403 auth errors, validation details, and triggers onAuthError cleanly", async () => {
  const seenAuthErrors = [];

  const client = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    onAuthError: (err) => {
      seenAuthErrors.push(err);
    },
    fetchFn: async (url) => {
      if (String(url).endsWith("/unauth")) {
        return makeJsonResponse(
          {
            success: false,
            message: "Session has been revoked.",
            data: null,
            error: { code: "SESSION_REVOKED", details: null },
            meta: null,
          },
          { status: 401, requestId: "req-401" },
        );
      }
      if (String(url).endsWith("/forbidden")) {
        return makeJsonResponse(
          {
            success: false,
            message: "Shopkeeper role access is required.",
            data: null,
            error: { code: "INSUFFICIENT_ROLE", details: null },
            meta: null,
          },
          { status: 403, requestId: "req-403" },
        );
      }
      return makeJsonResponse(
        {
          success: false,
          message: "Request validation failed.",
          data: null,
          error: {
            code: "VALIDATION_ERROR",
            details: [{ field: "pin", message: "Must be 4-6 digits", code: "value_error" }],
          },
          meta: null,
        },
        { status: 422, requestId: "req-422" },
      );
    },
  });

  await assert.rejects(
    () => client.requestEnvelope("/unauth"),
    (err) =>
      err instanceof ApiClientError &&
      err.statusCode === 401 &&
      err.isUnauthorized &&
      err.isAuthError &&
      err.errorCode === "SESSION_REVOKED" &&
      err.requestId === "req-401",
  );

  await assert.rejects(
    () => client.requestEnvelope("/forbidden"),
    (err) =>
      err instanceof ApiClientError &&
      err.statusCode === 403 &&
      err.isForbidden &&
      err.isAuthError &&
      err.errorCode === "INSUFFICIENT_ROLE",
  );

  await assert.rejects(
    () => client.requestEnvelope("/validate"),
    (err) =>
      err instanceof ApiClientError &&
      err.statusCode === 422 &&
      !err.isAuthError &&
      err.errorCode === "VALIDATION_ERROR" &&
      Array.isArray(err.details),
  );

  assert.equal(seenAuthErrors.length, 2);
});

test("ApiClient handles network failures, timeouts, and invalid JSON/envelopes safely", async () => {
  const offlineClient = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () => {
      throw new TypeError("Network request failed");
    },
  });
  await assert.rejects(
    () => offlineClient.requestEnvelope("/health/ready"),
    (err) =>
      err instanceof ApiClientError &&
      err.isNetworkError &&
      err.errorCode === "NETWORK_UNAVAILABLE",
  );

  const slowClient = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    timeoutMs: 500,
    fetchFn: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      }),
  });
  await assert.rejects(
    () => slowClient.requestEnvelope("/health/ready", { timeoutMs: 30 }),
    (err) =>
      err instanceof ApiClientError &&
      err.isTimeout &&
      err.errorCode === "REQUEST_TIMEOUT",
  );

  const badJsonClient = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () => new Response("<html>Bad Gateway</html>", { status: 200 }),
  });
  await assert.rejects(
    () => badJsonClient.requestEnvelope("/health/ready"),
    (err) =>
      err instanceof ApiClientError &&
      err.kind === "INVALID_RESPONSE_ERROR" &&
      err.errorCode === "INVALID_RESPONSE",
  );
});

test("healthService parses /api/v1/health and /api/v1/health/ready and rejects invalid payloads", async () => {
  const healthyClient = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async (url) => {
      if (String(url).endsWith("/health")) {
        return makeJsonResponse(
          {
            status: "ok",
            api_version: "v1",
            service: "Smart Kirana API",
            version: "0.1.0",
            environment: "local",
          },
          { status: 200, requestId: "req-health-1" },
        );
      }
      return makeJsonResponse(
        {
          success: true,
          message: "Service is ready.",
          data: {
            status: "ready",
            service: "Smart Kirana API",
            version: "0.1.0",
            environment: "local",
            checks: { database: "up" },
          },
          error: null,
          meta: null,
        },
        { status: 200, requestId: "req-ready-1" },
      );
    },
  });

  const liveness = await checkApiHealth(healthyClient);
  assert.equal(liveness.status, "ok");
  assert.equal(liveness.api_version, "v1");
  assert.equal(liveness.service, "Smart Kirana API");
  assert.equal(liveness.requestId, "req-health-1");

  const readiness = await checkApiReadiness(healthyClient);
  assert.equal(readiness.status, "ready");
  assert.equal(readiness.checks.database, "up");
  assert.equal(readiness.requestId, "req-ready-1");

  const brokenHealthClient = new ApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () => makeJsonResponse({ unexpected: true }, { status: 200 }),
  });
  await assert.rejects(
    () => checkApiHealth(brokenHealthClient),
    (err) => err instanceof ApiClientError && err.kind === "INVALID_RESPONSE_ERROR",
  );
});
