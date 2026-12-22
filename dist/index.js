// src/index.ts
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// ../client/node_modules/openapi-fetch/dist/index.mjs
var PATH_PARAM_RE = /\{[^{}]+\}/g;
var supportsRequestInitExt = () => {
  return typeof process === "object" && Number.parseInt(process?.versions?.node?.substring(0, 2)) >= 18 && process.versions.undici;
};
function randomID() {
  return Math.random().toString(36).slice(2, 11);
}
function createClient(clientOptions) {
  let {
    baseUrl = "",
    Request: CustomRequest = globalThis.Request,
    fetch: baseFetch = globalThis.fetch,
    querySerializer: globalQuerySerializer,
    bodySerializer: globalBodySerializer,
    pathSerializer: globalPathSerializer,
    headers: baseHeaders,
    requestInitExt = undefined,
    ...baseOptions
  } = { ...clientOptions };
  requestInitExt = supportsRequestInitExt() ? requestInitExt : undefined;
  baseUrl = removeTrailingSlash(baseUrl);
  const globalMiddlewares = [];
  async function coreFetch(schemaPath, fetchOptions) {
    const {
      baseUrl: localBaseUrl,
      fetch: fetch2 = baseFetch,
      Request: Request2 = CustomRequest,
      headers,
      params = {},
      parseAs = "json",
      querySerializer: requestQuerySerializer,
      bodySerializer = globalBodySerializer ?? defaultBodySerializer,
      pathSerializer: requestPathSerializer,
      body,
      middleware: requestMiddlewares = [],
      ...init
    } = fetchOptions || {};
    let finalBaseUrl = baseUrl;
    if (localBaseUrl) {
      finalBaseUrl = removeTrailingSlash(localBaseUrl) ?? baseUrl;
    }
    let querySerializer = typeof globalQuerySerializer === "function" ? globalQuerySerializer : createQuerySerializer(globalQuerySerializer);
    if (requestQuerySerializer) {
      querySerializer = typeof requestQuerySerializer === "function" ? requestQuerySerializer : createQuerySerializer({
        ...typeof globalQuerySerializer === "object" ? globalQuerySerializer : {},
        ...requestQuerySerializer
      });
    }
    const pathSerializer = requestPathSerializer || globalPathSerializer || defaultPathSerializer;
    const serializedBody = body === undefined ? undefined : bodySerializer(body, mergeHeaders(baseHeaders, headers, params.header));
    const finalHeaders = mergeHeaders(serializedBody === undefined || serializedBody instanceof FormData ? {} : {
      "Content-Type": "application/json"
    }, baseHeaders, headers, params.header);
    const finalMiddlewares = [...globalMiddlewares, ...requestMiddlewares];
    const requestInit = {
      redirect: "follow",
      ...baseOptions,
      ...init,
      body: serializedBody,
      headers: finalHeaders
    };
    let id;
    let options;
    let request = new Request2(createFinalURL(schemaPath, { baseUrl: finalBaseUrl, params, querySerializer, pathSerializer }), requestInit);
    let response;
    for (const key in init) {
      if (!(key in request)) {
        request[key] = init[key];
      }
    }
    if (finalMiddlewares.length) {
      id = randomID();
      options = Object.freeze({
        baseUrl: finalBaseUrl,
        fetch: fetch2,
        parseAs,
        querySerializer,
        bodySerializer,
        pathSerializer
      });
      for (const m of finalMiddlewares) {
        if (m && typeof m === "object" && typeof m.onRequest === "function") {
          const result = await m.onRequest({
            request,
            schemaPath,
            params,
            options,
            id
          });
          if (result) {
            if (result instanceof Request2) {
              request = result;
            } else if (result instanceof Response) {
              response = result;
              break;
            } else {
              throw new Error("onRequest: must return new Request() or Response() when modifying the request");
            }
          }
        }
      }
    }
    if (!response) {
      try {
        response = await fetch2(request, requestInitExt);
      } catch (error2) {
        let errorAfterMiddleware = error2;
        if (finalMiddlewares.length) {
          for (let i = finalMiddlewares.length - 1;i >= 0; i--) {
            const m = finalMiddlewares[i];
            if (m && typeof m === "object" && typeof m.onError === "function") {
              const result = await m.onError({
                request,
                error: errorAfterMiddleware,
                schemaPath,
                params,
                options,
                id
              });
              if (result) {
                if (result instanceof Response) {
                  errorAfterMiddleware = undefined;
                  response = result;
                  break;
                }
                if (result instanceof Error) {
                  errorAfterMiddleware = result;
                  continue;
                }
                throw new Error("onError: must return new Response() or instance of Error");
              }
            }
          }
        }
        if (errorAfterMiddleware) {
          throw errorAfterMiddleware;
        }
      }
      if (finalMiddlewares.length) {
        for (let i = finalMiddlewares.length - 1;i >= 0; i--) {
          const m = finalMiddlewares[i];
          if (m && typeof m === "object" && typeof m.onResponse === "function") {
            const result = await m.onResponse({
              request,
              response,
              schemaPath,
              params,
              options,
              id
            });
            if (result) {
              if (!(result instanceof Response)) {
                throw new Error("onResponse: must return new Response() when modifying the response");
              }
              response = result;
            }
          }
        }
      }
    }
    const contentLength = response.headers.get("Content-Length");
    if (response.status === 204 || request.method === "HEAD" || contentLength === "0" && !response.headers.get("Transfer-Encoding")?.includes("chunked")) {
      return response.ok ? { data: undefined, response } : { error: undefined, response };
    }
    if (response.ok) {
      const getResponseData = async () => {
        if (parseAs === "stream") {
          return response.body;
        }
        if (parseAs === "json" && !contentLength) {
          const raw = await response.text();
          return raw ? JSON.parse(raw) : undefined;
        }
        return await response[parseAs]();
      };
      return { data: await getResponseData(), response };
    }
    let error = await response.text();
    try {
      error = JSON.parse(error);
    } catch {}
    return { error, response };
  }
  return {
    request(method, url, init) {
      return coreFetch(url, { ...init, method: method.toUpperCase() });
    },
    GET(url, init) {
      return coreFetch(url, { ...init, method: "GET" });
    },
    PUT(url, init) {
      return coreFetch(url, { ...init, method: "PUT" });
    },
    POST(url, init) {
      return coreFetch(url, { ...init, method: "POST" });
    },
    DELETE(url, init) {
      return coreFetch(url, { ...init, method: "DELETE" });
    },
    OPTIONS(url, init) {
      return coreFetch(url, { ...init, method: "OPTIONS" });
    },
    HEAD(url, init) {
      return coreFetch(url, { ...init, method: "HEAD" });
    },
    PATCH(url, init) {
      return coreFetch(url, { ...init, method: "PATCH" });
    },
    TRACE(url, init) {
      return coreFetch(url, { ...init, method: "TRACE" });
    },
    use(...middleware) {
      for (const m of middleware) {
        if (!m) {
          continue;
        }
        if (typeof m !== "object" || !(("onRequest" in m) || ("onResponse" in m) || ("onError" in m))) {
          throw new Error("Middleware must be an object with one of `onRequest()`, `onResponse() or `onError()`");
        }
        globalMiddlewares.push(m);
      }
    },
    eject(...middleware) {
      for (const m of middleware) {
        const i = globalMiddlewares.indexOf(m);
        if (i !== -1) {
          globalMiddlewares.splice(i, 1);
        }
      }
    }
  };
}
function serializePrimitiveParam(name, value, options) {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "object") {
    throw new Error("Deeply-nested arrays/objects aren’t supported. Provide your own `querySerializer()` to handle these.");
  }
  return `${name}=${options?.allowReserved === true ? value : encodeURIComponent(value)}`;
}
function serializeObjectParam(name, value, options) {
  if (!value || typeof value !== "object") {
    return "";
  }
  const values = [];
  const joiner = {
    simple: ",",
    label: ".",
    matrix: ";"
  }[options.style] || "&";
  if (options.style !== "deepObject" && options.explode === false) {
    for (const k in value) {
      values.push(k, options.allowReserved === true ? value[k] : encodeURIComponent(value[k]));
    }
    const final2 = values.join(",");
    switch (options.style) {
      case "form": {
        return `${name}=${final2}`;
      }
      case "label": {
        return `.${final2}`;
      }
      case "matrix": {
        return `;${name}=${final2}`;
      }
      default: {
        return final2;
      }
    }
  }
  for (const k in value) {
    const finalName = options.style === "deepObject" ? `${name}[${k}]` : k;
    values.push(serializePrimitiveParam(finalName, value[k], options));
  }
  const final = values.join(joiner);
  return options.style === "label" || options.style === "matrix" ? `${joiner}${final}` : final;
}
function serializeArrayParam(name, value, options) {
  if (!Array.isArray(value)) {
    return "";
  }
  if (options.explode === false) {
    const joiner2 = { form: ",", spaceDelimited: "%20", pipeDelimited: "|" }[options.style] || ",";
    const final = (options.allowReserved === true ? value : value.map((v) => encodeURIComponent(v))).join(joiner2);
    switch (options.style) {
      case "simple": {
        return final;
      }
      case "label": {
        return `.${final}`;
      }
      case "matrix": {
        return `;${name}=${final}`;
      }
      default: {
        return `${name}=${final}`;
      }
    }
  }
  const joiner = { simple: ",", label: ".", matrix: ";" }[options.style] || "&";
  const values = [];
  for (const v of value) {
    if (options.style === "simple" || options.style === "label") {
      values.push(options.allowReserved === true ? v : encodeURIComponent(v));
    } else {
      values.push(serializePrimitiveParam(name, v, options));
    }
  }
  return options.style === "label" || options.style === "matrix" ? `${joiner}${values.join(joiner)}` : values.join(joiner);
}
function createQuerySerializer(options) {
  return function querySerializer(queryParams) {
    const search = [];
    if (queryParams && typeof queryParams === "object") {
      for (const name in queryParams) {
        const value = queryParams[name];
        if (value === undefined || value === null) {
          continue;
        }
        if (Array.isArray(value)) {
          if (value.length === 0) {
            continue;
          }
          search.push(serializeArrayParam(name, value, {
            style: "form",
            explode: true,
            ...options?.array,
            allowReserved: options?.allowReserved || false
          }));
          continue;
        }
        if (typeof value === "object") {
          search.push(serializeObjectParam(name, value, {
            style: "deepObject",
            explode: true,
            ...options?.object,
            allowReserved: options?.allowReserved || false
          }));
          continue;
        }
        search.push(serializePrimitiveParam(name, value, options));
      }
    }
    return search.join("&");
  };
}
function defaultPathSerializer(pathname, pathParams) {
  let nextURL = pathname;
  for (const match of pathname.match(PATH_PARAM_RE) ?? []) {
    let name = match.substring(1, match.length - 1);
    let explode = false;
    let style = "simple";
    if (name.endsWith("*")) {
      explode = true;
      name = name.substring(0, name.length - 1);
    }
    if (name.startsWith(".")) {
      style = "label";
      name = name.substring(1);
    } else if (name.startsWith(";")) {
      style = "matrix";
      name = name.substring(1);
    }
    if (!pathParams || pathParams[name] === undefined || pathParams[name] === null) {
      continue;
    }
    const value = pathParams[name];
    if (Array.isArray(value)) {
      nextURL = nextURL.replace(match, serializeArrayParam(name, value, { style, explode }));
      continue;
    }
    if (typeof value === "object") {
      nextURL = nextURL.replace(match, serializeObjectParam(name, value, { style, explode }));
      continue;
    }
    if (style === "matrix") {
      nextURL = nextURL.replace(match, `;${serializePrimitiveParam(name, value)}`);
      continue;
    }
    nextURL = nextURL.replace(match, style === "label" ? `.${encodeURIComponent(value)}` : encodeURIComponent(value));
  }
  return nextURL;
}
function defaultBodySerializer(body, headers) {
  if (body instanceof FormData) {
    return body;
  }
  if (headers) {
    const contentType = headers.get instanceof Function ? headers.get("Content-Type") ?? headers.get("content-type") : headers["Content-Type"] ?? headers["content-type"];
    if (contentType === "application/x-www-form-urlencoded") {
      return new URLSearchParams(body).toString();
    }
  }
  return JSON.stringify(body);
}
function createFinalURL(pathname, options) {
  let finalURL = `${options.baseUrl}${pathname}`;
  if (options.params?.path) {
    finalURL = options.pathSerializer(finalURL, options.params.path);
  }
  let search = options.querySerializer(options.params.query ?? {});
  if (search.startsWith("?")) {
    search = search.substring(1);
  }
  if (search) {
    finalURL += `?${search}`;
  }
  return finalURL;
}
function mergeHeaders(...allHeaders) {
  const finalHeaders = new Headers;
  for (const h of allHeaders) {
    if (!h || typeof h !== "object") {
      continue;
    }
    const iterator = h instanceof Headers ? h.entries() : Object.entries(h);
    for (const [k, v] of iterator) {
      if (v === null) {
        finalHeaders.delete(k);
      } else if (Array.isArray(v)) {
        for (const v2 of v) {
          finalHeaders.append(k, v2);
        }
      } else if (v !== undefined) {
        finalHeaders.set(k, v);
      }
    }
  }
  return finalHeaders;
}
function removeTrailingSlash(url) {
  if (url.endsWith("/")) {
    return url.substring(0, url.length - 1);
  }
  return url;
}

// ../client/src/index.ts
class SimzoError extends Error {
  status;
  code;
  requestId;
  details;
  constructor(status, code, message, requestId, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}
var UNAVAILABLE = "SIMZO is restarting or briefly unreachable; retry shortly";
var NOT_SENT = new Set(["ECONNREFUSED", "ConnectionRefused", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "FailedToOpenSocket"]);
var MAYBE_SENT = new Set(["ECONNRESET", "UND_ERR_SOCKET", "ETIMEDOUT", "EPIPE", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_CLOSED"]);
var errCode = (e) => e?.cause?.code ?? e?.cause?.errors?.[0]?.code ?? e?.code;
var warned = false;
var defaultOnWait = () => {
  if (warned)
    return;
  warned = true;
  globalThis.process?.stderr?.write?.(`waiting for SIMZO (restarting)...
`);
};
function retryFetch(f = fetch, o = {}) {
  const budget = o.budgetMs ?? 45000;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const onWait = o.onWait ?? defaultOnWait;
  return async (input, init) => {
    const req = input instanceof Request ? input : undefined;
    const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers ?? req?.headers);
    const safe = ["GET", "HEAD", "DELETE", "PUT", "OPTIONS"].includes(method) || headers.has("idempotency-key");
    const once = init?.body instanceof ReadableStream;
    const signal = init?.signal ?? req?.signal;
    const start = Date.now();
    for (let attempt = 0;; attempt++) {
      let retry;
      let res, err;
      try {
        res = await f(req ? req.clone() : input, init);
        retry = await gatewayDown(res, safe);
      } catch (e) {
        err = e;
        const c = errCode(e);
        retry = !!c && (NOT_SENT.has(c) || safe && MAYBE_SENT.has(c));
      }
      const wait = Math.random() * Math.min(5000, 500 * 2 ** attempt);
      if (!retry || once || signal?.aborted || Date.now() - start + wait > budget) {
        if (res)
          return res;
        if (retry)
          return Response.json({ error: { code: "unavailable", message: UNAVAILABLE } }, { status: 503 });
        throw err;
      }
      if (attempt === 0)
        onWait();
      await res?.body?.cancel();
      await sleep(wait);
    }
  };
}
async function gatewayDown(res, safe) {
  if (![502, 503, 504].includes(res.status))
    return false;
  const code = await res.clone().json().then((b) => b?.error?.code, () => {
    return;
  });
  if (code !== undefined && code !== "unavailable")
    return false;
  return safe;
}
var fetchOf = (opts) => opts.retry === false ? opts.fetch ?? fetch : retryFetch(opts.fetch ?? fetch, opts.retry);
function createSimzoClient(opts) {
  const client = createClient({ baseUrl: opts.baseUrl.replace(/\/$/, ""), fetch: fetchOf(opts), ...opts.token ? {} : { credentials: "include" } });
  const auth = {
    async onRequest({ request }) {
      const t = typeof opts.token === "function" ? await opts.token() : opts.token;
      if (t)
        request.headers.set("authorization", `Bearer ${t}`);
      return request;
    }
  };
  client.use(auth);
  return client;
}
function unwrap(r) {
  if (r.error !== undefined || !r.response.ok) {
    const e = r.error?.error;
    throw new SimzoError(r.response.status, e?.code ?? "http_error", e?.message ?? r.response.statusText, e?.request_id, e?.details);
  }
  return r.data;
}
function sessionWaitOutcome(s) {
  if (s.status === "ready" || s.status === "running")
    return { kind: "ready", message: `Session ${s.id} is ready.` };
  if (s.status === "failed" || s.status === "expired" || s.status === "completed" || s.status === "stopping") {
    const why = [s.status_reason, s.error].filter(Boolean).join(": ").replace(/\s*Start a new phone\.$/, "").replace(/[.!?]+$/, "");
    return {
      kind: "ended",
      message: `Session ${s.id} ended before it was ready: status ${s.status}${why ? ` (${why})` : ""}. ` + "Next: create a new session (retry), or pick another device profile from the device list."
    };
  }
  const q = s.status === "queued";
  const where = q ? `queued${s.queue_position ? ` at position ${s.queue_position}` : ""}${s.queue_wait_reason ? ` (${s.queue_wait_reason === "no_worker" ? "no device host online for this phone" : s.queue_wait_reason === "pool_booting" ? "a phone of this kind is still booting" : "no free phone of this kind right now"})` : ""}${s.queue_eta_seconds ? `, estimated ${s.queue_eta_seconds} s` : ""}` : `${s.status} (the device is starting)`;
  return {
    kind: "waiting",
    message: `Session ${s.id} is not ready yet: ${where}. It is still alive. Keep waiting by reading the session again (or call create with a longer wait), or stop it if you no longer need it.`
  };
}
var pickDevice = (profiles, platform) => {
  const on = profiles.filter((d) => d.platform === platform && (d.availability ? d.availability !== "offline" : d.available));
  return on.find((d) => d.ready_now) ?? on.find((d) => d.availability !== "busy") ?? on[0];
};
var CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0;k < 8; k++)
    c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
  return c >>> 0;
});
var SINGLE_UPLOAD_MAX_BYTES = 90 * 1024 * 1024;
async function uploadBuild(opts, projectId, file, filename, appName, onProgress) {
  const blob = file instanceof Blob ? file : new Blob([file]);
  const base = opts.baseUrl.replace(/\/$/, "");
  const f = fetchOf(opts);
  const auth = async () => {
    const t = typeof opts.token === "function" ? await opts.token() : opts.token;
    return t ? { authorization: `Bearer ${t}` } : {};
  };
  const call = async (method, path, body, json = false, extra = {}) => {
    const res2 = await f(`${base}${path}`, {
      method,
      headers: { ...await auth(), ...extra, ...body === undefined ? {} : { "content-type": json ? "application/json" : "application/octet-stream" } },
      body,
      ...opts.token ? {} : { credentials: "include" }
    });
    const data2 = await res2.json().catch(() => null);
    if (!res2.ok)
      throw new SimzoError(res2.status, data2?.error?.code ?? "http_error", data2?.error?.message ?? `HTTP ${res2.status}`, data2?.error?.request_id);
    return { res: res2, data: data2 };
  };
  if (blob.size <= (opts.singleUploadMaxBytes ?? SINGLE_UPLOAD_MAX_BYTES)) {
    const q = new URLSearchParams({ filename });
    if (appName)
      q.set("app_name", appName);
    const { res: res2, data: data2 } = await call("POST", `/v1/projects/${projectId}/builds?${q}`, blob, false, { "idempotency-key": `upload-${crypto.randomUUID()}` });
    onProgress?.(blob.size, blob.size);
    return { build: data2, created: res2.status === 201 };
  }
  const { data: up } = await call("POST", `/v1/projects/${projectId}/uploads`, JSON.stringify({ filename, size_bytes: blob.size, ...appName ? { app_name: appName } : {} }), true);
  let sent = 0;
  for (let n = 1;n <= up.parts_count; n++) {
    const part = blob.slice((n - 1) * up.part_size_bytes, n * up.part_size_bytes);
    for (let attempt = 1;; attempt++) {
      try {
        await call("PUT", `/v1/uploads/${up.upload_id}/parts/${n}`, part);
        break;
      } catch (e) {
        if (attempt >= 3 || e instanceof SimzoError && (e.status < 500 && e.status !== 429 || e.code === "unavailable"))
          throw e;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
    sent += part.size;
    onProgress?.(sent, blob.size);
  }
  const { res, data } = await call("POST", `/v1/uploads/${up.upload_id}/complete`);
  return { build: data, created: res.status === 201 };
}

// ../cli/src/config.ts
function watchUrl(apiUrl, sessionId) {
  const u = new URL(apiUrl);
  return u.hostname.startsWith("api.") ? `${u.protocol}//${u.host.slice(4)}/sessions/${sessionId}` : undefined;
}

// ../client/src/actions.ts
var x = { name: "x", kind: "int", min: 0, max: 1e4, optional: true, positional: true, describe: "Screen pixel (see the session's screen)" };
var y = { ...x, name: "y" };
var selector = {
  name: "selector",
  kind: "selector",
  optional: true,
  describe: "Find the element instead of x,y: {text | text_contains | id | label, index}"
};
var PERMISSIONS = ["camera", "microphone", "location", "location-always", "notifications", "contacts", "calendar", "photos"];
var appId = { name: "app_id", kind: "str", positional: true, describe: "Package name or bundle id" };
var coords = (n) => [
  { ...x, name: `x${n}`, optional: false },
  { ...x, name: `y${n}`, optional: false }
];
var ACTIONS = [
  { tool: "simzo_tap", verb: "tap", type: "tap", description: "Tap at x,y or on the element a selector finds.", params: [x, y, selector], observe: true },
  {
    tool: "simzo_long_press",
    verb: "long-press",
    type: "long_press",
    description: "Touch and hold at x,y or on a selector.",
    params: [x, y, selector, { name: "duration_ms", kind: "int", min: 100, max: 1e4, optional: true }],
    observe: true
  },
  { tool: "simzo_double_tap", verb: "double-tap", type: "double_tap", description: "Double-tap at x,y or on a selector.", params: [x, y, selector], observe: true },
  {
    tool: "simzo_swipe",
    verb: "swipe",
    type: "swipe",
    description: "Swipe from (x1,y1) to (x2,y2). Scrolls lists.",
    params: [...coords("1"), ...coords("2"), { name: "duration_ms", kind: "int", min: 1, max: 1e4, optional: true }],
    observe: true
  },
  {
    tool: "simzo_drag",
    verb: "drag",
    type: "drag",
    description: "Touch, hold, move to (x2,y2), release (drag and drop).",
    params: [...coords("1"), ...coords("2"), { name: "hold_ms", kind: "int", min: 0, max: 5000, optional: true }, { name: "duration_ms", kind: "int", min: 1, max: 1e4, optional: true }],
    observe: true
  },
  {
    tool: "simzo_pinch",
    verb: "pinch",
    type: "pinch",
    description: "Two-finger pinch around x,y. scale > 1 zooms in, < 1 zooms out.",
    params: [{ ...x, optional: false }, { ...y, optional: false }, { name: "scale", kind: "num", min: 0.1, max: 10, positional: true }],
    observe: true
  },
  {
    tool: "simzo_type_text",
    verb: "type",
    type: "type",
    description: "Type into the focused field, or into the field a selector finds. Fails when no field can take text.",
    params: [
      { name: "text", kind: "str", positional: true, max: 1000, describe: "Printable characters" },
      selector,
      { name: "clear_first", kind: "bool", optional: true, describe: "Erase the field first" }
    ],
    observe: true,
    waitS: (a) => 30 + Math.ceil(String(a.text ?? "").length / 5)
  },
  {
    tool: "simzo_press_key",
    verb: "key",
    type: "key",
    description: "Press a hardware or system key.",
    params: [{ name: "key", kind: "enum", values: ["home", "back", "enter", "backspace", "app_switch", "power", "volume_up", "volume_down"], positional: true }],
    observe: true
  },
  {
    tool: "simzo_wait_for",
    verb: "wait-for",
    type: "wait_for",
    description: "Wait until an element is visible (or gone). Fails on timeout.",
    params: [
      { ...selector, optional: false },
      { name: "state", kind: "enum", values: ["visible", "gone"], optional: true },
      { name: "timeout_ms", kind: "int", min: 100, max: 30000, optional: true }
    ],
    observe: true,
    waitS: (a) => 10 + Math.ceil(Number(a.timeout_ms ?? 1e4) / 1000)
  },
  {
    tool: "simzo_launch_app",
    verb: "launch",
    type: "launch",
    description: "Launch an app by package name or bundle id. fresh: true restarts it on its start screen. env: launch values (Android string extras, iOS environment). grant: permissions granted first.",
    params: [
      appId,
      { name: "fresh", kind: "bool", optional: true, describe: "Terminate first, open on the start screen" },
      { name: "env", kind: "map", optional: true, describe: "KEY=VALUE launch values; never shown back or logged" },
      { name: "grant", kind: "list", optional: true, values: PERMISSIONS }
    ],
    observe: true
  },
  { tool: "simzo_terminate_app", verb: "terminate", type: "terminate", description: "Force-stop an app (next launch starts fresh).", params: [appId], observe: true },
  { tool: "simzo_clear_app_data", verb: "clear-data", type: "clear_app_data", description: "Erase an app's data; it stays installed.", params: [appId] },
  { tool: "simzo_uninstall_app", verb: "uninstall", type: "uninstall", description: "Remove an installed app.", params: [appId] },
  {
    tool: "simzo_install_app",
    verb: "install",
    type: "install",
    description: "Install an uploaded build on the session's device.",
    params: [{ name: "build_id", kind: "str", positional: true }],
    waitS: () => 600
  },
  {
    tool: "simzo_open_url",
    verb: "open-url",
    type: "open_url",
    description: "Open a URL or deep link (https://..., myapp://...).",
    params: [{ name: "url", kind: "str", positional: true, max: 2000 }],
    observe: true
  },
  {
    tool: "simzo_rotate",
    verb: "rotate",
    type: "rotate",
    description: "Rotate the device. After landscape, x runs along the long side.",
    params: [{ name: "orientation", kind: "enum", values: ["portrait", "landscape"], positional: true }],
    observe: true
  },
  {
    tool: "simzo_set_location",
    verb: "set-location",
    type: "set_location",
    description: "Set the device's GPS location.",
    params: [
      { name: "latitude", kind: "num", min: -90, max: 90, positional: true },
      { name: "longitude", kind: "num", min: -180, max: 180, positional: true }
    ]
  },
  {
    tool: "simzo_set_network",
    verb: "set-network",
    type: "set_network",
    description: "Network conditions: a preset (full=online, wifi, lte=4g, 3g=fast_3g, slow_3g, edge=2g, gprs, offline), optionally with latency, loss and speed.",
    params: [
      { name: "preset", kind: "enum", values: ["full", "online", "wifi", "lte", "4g", "3g", "fast_3g", "slow_3g", "edge", "2g", "gprs", "offline"], positional: true, optional: true },
      { name: "latency_ms", kind: "int", min: 0, max: 1e4, optional: true, describe: "Added round trip" },
      { name: "loss_pct", kind: "num", min: 0, max: 100, optional: true, describe: "Packets dropped, each direction" },
      { name: "down_kbps", kind: "int", min: 0, max: 1e7, optional: true, describe: "0 = no limit" },
      { name: "up_kbps", kind: "int", min: 0, max: 1e7, optional: true, describe: "0 = no limit" }
    ]
  },
  { tool: "simzo_set_locale", verb: "set-locale", type: "set_locale", description: "Device language and region (en-US, fr-FR, ja-JP). Running apps restart.", params: [{ name: "locale", kind: "str", positional: true, max: 20 }] },
  { tool: "simzo_set_timezone", verb: "set-timezone", type: "set_timezone", description: "Device time zone (Europe/Paris, America/New_York, UTC).", params: [{ name: "timezone", kind: "str", positional: true, max: 64 }] },
  {
    tool: "simzo_set_appearance",
    verb: "set-appearance",
    type: "set_appearance",
    description: "Light or dark mode.",
    params: [{ name: "appearance", kind: "enum", values: ["light", "dark"], positional: true }],
    observe: true
  },
  {
    tool: "simzo_grant_permissions",
    verb: "grant",
    type: "grant_permissions",
    description: "Grant permissions to an installed app without the system dialog.",
    params: [appId, { name: "permissions", kind: "list", values: PERMISSIONS, positional: true }]
  },
  { tool: "simzo_clipboard_get", verb: "clipboard-get", type: "clipboard_get", description: "Read the device clipboard.", params: [] },
  { tool: "simzo_clipboard_set", verb: "clipboard-set", type: "clipboard_set", description: "Set the device clipboard.", params: [{ name: "text", kind: "str", positional: true, max: 1e4 }] },
  {
    tool: "simzo_pull_file",
    verb: "pull",
    type: "pull_file",
    description: "Copy a file from this session's sandbox folder on the device; returns an artifact.",
    params: [{ name: "name", kind: "str", positional: true }]
  },
  {
    tool: "simzo_get_logs",
    verb: "logs",
    type: "logs",
    description: "Read recent device logs (logcat on Android, system log on iOS).",
    params: [
      { name: "since_ms", kind: "int", min: 0, optional: true },
      { name: "max_lines", kind: "int", min: 1, max: 5000, optional: true },
      { name: "app_id", kind: "str", optional: true }
    ]
  },
  {
    tool: "simzo_get_network_requests",
    verb: "network",
    type: "network",
    description: "Network capture: start=true turns it on, later calls list what was seen. requests = Chrome (method, URL, status, time, size); connections = every app (host, port, bytes, refused/reset, failed DNS).",
    params: [
      { name: "start", kind: "bool", optional: true, describe: "Start capturing (off by default)" },
      { name: "stop", kind: "bool", optional: true, describe: "List, then stop capturing" },
      { name: "failed", kind: "bool", optional: true, describe: "Only failed rows (status 400+, load failed, refused, reset, DNS)" },
      { name: "limit", kind: "int", min: 1, max: 1000, optional: true, describe: "The newest N of each list (default 200)" }
    ]
  },
  { tool: "simzo_device_info", verb: "device-info", type: "device_info", description: "Model, OS version and screen of the device.", params: [] }
];

// ../cli/src/device.ts
var DONE = ["succeeded", "failed", "unsupported", "cancelled", "timed_out"];
var kebab = (s) => s.replace(/_/g, "-");
var SELECTOR_FLAGS = { text: "text", contains: "text_contains", id: "id", label: "label", index: "index" };
var OPTIONS = {
  out: { type: "string", short: "o" },
  json: { type: "boolean" },
  xml: { type: "boolean" },
  wait: { type: "boolean" },
  "no-stop": { type: "boolean" },
  ...Object.fromEntries(["observe", "settle", "settle-ms", "max-width", "name", "duration-s", "steps", "flow", "last", "since", "until", ...Object.keys(SELECTOR_FLAGS)].map((k) => [k, { type: "string" }])),
  ...Object.fromEntries(ACTIONS.flatMap((d) => d.params.filter((p) => !p.positional && p.kind !== "selector").map((p) => [kebab(p.name), { type: p.kind === "bool" ? "boolean" : "string", ...p.kind === "list" || p.kind === "map" ? { multiple: true } : {} }])))
};
var DEVICE_VERBS = [...ACTIONS.map((d) => d.verb), "set", "screenshot", "ui-tree", "record", "video", "push", "audio", "batch", "test", "report"];
async function act(api, sessionId, body, maxS, query = {}) {
  let a = unwrap(await api.POST("/v1/sessions/{sessionId}/actions", { params: { path: { sessionId }, query: { wait: Math.min(30, maxS), ...query } }, body }));
  const deadline = Date.now() + maxS * 1000;
  while (!DONE.includes(a.status) && Date.now() < deadline)
    a = unwrap(await api.GET("/v1/sessions/{sessionId}/actions/{actionId}", { params: { path: { sessionId, actionId: a.id }, query: { ...query, wait: 30 } } }));
  return a;
}

// src/busy.ts
var phonesBusy = (e) => e instanceof SimzoError && (e.code === "queue_full" || e.code === "quota_exceeded" && Array.isArray(e.details?.sessions));

// src/comment.ts
var ICON = { passed: "✅", failed: "❌", error: "❌", skipped: "⏭️", unsupported: "⚠️", cancelled: "⚪", running: "⏳", pending: "⏳" };
var secs = (ms) => ms == null ? "" : `${(ms / 1000).toFixed(1)} s`;
var cell = (s) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").slice(0, 200);
var marker = (key) => `<!-- simzo-action:${key} -->`;
function commentBody(r, key, links) {
  const head = `### ${ICON[r.status] ?? "❌"} Simzo: ${r.status}`;
  const facts = [r.app && `**App** \`${r.app}\``, r.device && `**Device** \`${r.device}\``, r.duration_ms != null && `**Time** ${secs(r.duration_ms)}`].filter(Boolean).join(" · ");
  const rows = r.steps.map((s) => `| ${s.index + 1} | ${cell(s.name)} | ${ICON[s.status] ?? ""} ${s.status} | ${secs(s.duration_ms)} | ${s.error ? cell(s.error) : ""} |`);
  const table = rows.length ? ["| # | Step | Result | Time | Error |", "|---|---|---|---|---|", ...rows].join(`
`) : "";
  const linkLine = [r.replay_url && `[Replay](${r.replay_url})`, links.video && `[Video](${links.video})`, links.run && `[Run log](${links.run})`].filter(Boolean).join(" · ");
  return [marker(key), head, facts, r.error ? `> ${cell(r.error)}` : "", table, linkLine].filter(Boolean).join(`

`);
}
async function upsertComment(gh, repo, pr, key, body) {
  for (let page = 1;; page++) {
    const list = await gh("GET", `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    const mine = list.find((c) => c.body?.includes(marker(key)));
    if (mine)
      return (await gh("PATCH", `/repos/${repo}/issues/comments/${mine.id}`, { body })).html_url;
    if (list.length < 100)
      break;
  }
  return (await gh("POST", `/repos/${repo}/issues/${pr}/comments`, { body })).html_url;
}
function github(token, base = "https://api.github.com") {
  return async (method, path, body) => {
    const r = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "simzo-action" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!r.ok)
      throw new Error(`GitHub ${method} ${path} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  };
}

// src/index.ts
var input = (name) => (process.env[`INPUT_${name.toUpperCase().replace(/-/g, "_")}`] ?? "").trim();
var output = (k, v) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}
`);
var log = (m) => console.log(m);
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var resultFile = () => join(process.env.RUNNER_TEMP ?? ".", "simzo-result.json");
function file(name, path) {
  try {
    return readFileSync(path);
  } catch {
    throw new Error(`${name}: no file at ${path} (from ${process.cwd()})`);
  }
}
function stepsFrom(path) {
  const text = file("steps", path).toString("utf8");
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`steps: ${path} is not valid JSON: ${e.message}`);
  }
}
var SMOKE = [{ type: "screenshot", settle: "stable", settle_ms: 1e4 }];
var ENDED = ["completed", "failed", "cancelled", "expired"];
async function run() {
  const baseUrl = input("api-url") || "https://api.simzo.dev";
  const token = input("api-key");
  if (!token)
    throw new Error("api-key is empty: add your Simzo API key as a repository secret");
  const app = input("app");
  if (!app)
    throw new Error("app is empty: give a path to an .apk/.ipa or an https:// link");
  const steps = input("steps");
  const flow = input("flow");
  if (steps && flow)
    throw new Error("give steps (a steps.json file) or flow (a Maestro flow .yaml), not both");
  const api = createSimzoClient({ baseUrl, token });
  const r = { status: "error", steps: [], app: basename(app) };
  let s;
  let recorded = false;
  try {
    const bytes = /^https?:\/\//i.test(app) ? null : file("app", app);
    const test = flow ? { kind: "maestro", flow_yaml: file("flow", flow).toString("utf8") } : { kind: "steps", steps: steps ? stepsFrom(steps) : SMOKE };
    const projectId = input("project") || unwrap(await api.GET("/v1/me")).personal_project_id;
    const build = !bytes ? unwrap(await api.POST("/v1/projects/{projectId}/builds/from-url", { params: { path: { projectId } }, body: { url: app } })) : (await uploadBuild({ baseUrl, token }, projectId, bytes, basename(app))).build;
    r.app = build.filename;
    log(`uploaded ${build.filename} (${(build.size_bytes / 1e6).toFixed(1)} MB)`);
    const platform = input("platform") || (build.kind === "apk" ? "android" : "ios");
    const profiles = unwrap(await api.GET("/v1/device-profiles", { params: { query: { platform } } })).data;
    const device = input("device") || pickDevice(profiles, platform)?.id;
    if (!device)
      throw new Error(`no ${platform} phone is available right now`);
    r.device = device;
    const record = input("record") !== "false" && profiles.find((p) => p.id === device)?.capabilities?.video?.supported === true;
    r.platform = platform;
    const key = `gh-${process.env.GITHUB_RUN_ID ?? ""}-${crypto.randomUUID()}`;
    const start = () => api.POST("/v1/projects/{projectId}/sessions", {
      params: { path: { projectId }, header: { "Idempotency-Key": key } },
      body: { device_profile_id: device, ...record ? { record: true } : {} }
    });
    const started = Date.now();
    const deadline = started + 20 * 60000;
    for (let told = false;!s; ) {
      try {
        s = unwrap(await start());
      } catch (e) {
        if (!phonesBusy(e) || Date.now() > deadline)
          throw e;
        if (!told)
          log(`waiting for a free phone: ${e.message}`);
        told = true;
        await sleep(1e4);
      }
    }
    const id = s.id;
    for (const sig of ["SIGINT", "SIGTERM"])
      process.once(sig, () => {
        log("cancelled: stopping the phone");
        api.POST("/v1/sessions/{sessionId}/stop", { params: { path: { sessionId: id } } }).catch(() => {}).finally(() => process.exit(130));
      });
    recorded = record;
    r.replay_url = watchUrl(baseUrl, s.id) ?? null;
    output("session-id", s.id);
    output("replay-url", r.replay_url ?? "");
    log(`session ${s.id} on ${device}${r.replay_url ? `: ${r.replay_url}` : ""}`);
    while (!["ready", "running"].includes(s.status)) {
      const w = sessionWaitOutcome(s);
      if (w.kind === "ended" || Date.now() > deadline)
        throw new Error(w.message);
      await sleep(2000);
      s = unwrap(await api.GET("/v1/sessions/{sessionId}", { params: { path: { sessionId: s.id } } }));
    }
    const i = await act(api, s.id, { type: "install", build_id: build.id }, 900);
    if (i.status !== "succeeded")
      throw new Error(`install ${i.status}: ${i.error ?? i.reason ?? ""}`);
    const appId2 = i.result.app_id;
    output("app-id", appId2);
    log(`installed ${appId2}`);
    const l = await act(api, s.id, { type: "launch", app_id: appId2, fresh: true }, 120);
    if (l.status !== "succeeded")
      throw new Error(`launch ${l.status}: ${l.error ?? l.reason ?? ""}`);
    const name = input("name") || `${process.env.GITHUB_REPOSITORY ?? "ci"} ${process.env.GITHUB_SHA?.slice(0, 7) ?? ""}`.trim();
    const body = { name, ...test };
    let t = unwrap(await api.POST("/v1/sessions/{sessionId}/test-runs", { params: { path: { sessionId: s.id } }, body }));
    output("test-run-id", t.id);
    const testDeadline = Date.now() + Number(input("timeout-minutes") || 20) * 60000;
    while (["queued", "running"].includes(t.status) && Date.now() < testDeadline) {
      await sleep(3000);
      t = unwrap(await api.GET("/v1/test-runs/{testRunId}", { params: { path: { testRunId: t.id } } }));
    }
    Object.assign(r, { status: t.status, error: t.error ?? t.reason, steps: t.steps ?? [], duration_ms: t.duration_ms });
    if (["queued", "running"].includes(t.status))
      r.error = "timed out waiting for the test to finish";
  } catch (e) {
    r.status = "error";
    r.error = e.message;
  } finally {
    if (s && !ENDED.includes(s.status))
      await api.POST("/v1/sessions/{sessionId}/stop", { params: { path: { sessionId: s.id } } }).catch(() => {});
  }
  for (const x2 of r.steps)
    log(`${x2.index + 1}. ${x2.name}: ${x2.status}${x2.error ? ` (${x2.error})` : ""}`);
  log(`result: ${r.status}${r.error ? `: ${r.error}` : ""}`);
  output("status", r.status);
  if (s && recorded) {
    const file2 = await saveVideo(api, s.id).catch((e) => (log(`no video: ${e.message}`), ""));
    output("video-file", file2);
  }
  writeFileSync(resultFile(), JSON.stringify(r));
  output("result-file", resultFile());
  process.exitCode = r.status === "passed" ? 0 : 1;
}
async function saveVideo(api, sessionId) {
  for (let n = 0;n < 40; n++) {
    const arts = unwrap(await api.GET("/v1/sessions/{sessionId}/artifacts", { params: { path: { sessionId }, query: { kind: "video", limit: 100 } } }));
    const whole = arts.data.find((x2) => /^session-\d+\.mp4$/.test(x2.name ?? ""));
    if (whole) {
      const art = unwrap(await api.GET("/v1/artifacts/{artifactId}", { params: { path: { artifactId: whole.id } } }));
      const res = await fetch(art.url);
      if (!res.ok)
        throw new Error(`video download answered ${res.status}`);
      const file2 = join(process.env.RUNNER_TEMP ?? ".", `simzo-${sessionId.slice(0, 8)}.mp4`);
      writeFileSync(file2, Buffer.from(await res.arrayBuffer()));
      log(`video saved (${((art.size_bytes ?? 0) / 1e6).toFixed(1)} MB)`);
      return file2;
    }
    await sleep(3000);
  }
  throw new Error("the session video was not ready after 2 minutes (videos are Android only)");
}
async function comment() {
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")) : {};
  const pr = event.pull_request?.number;
  if (!pr)
    return log("not a pull request: no comment");
  const r = JSON.parse(readFileSync(input("result-file") || resultFile(), "utf8"));
  const key = `${process.env.GITHUB_WORKFLOW}/${process.env.GITHUB_JOB}/${r.device ?? ""}`;
  const runUrl = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const body = commentBody(r, key, { video: input("video-url") || null, run: runUrl });
  const url = await upsertComment(github(input("github-token"), process.env.GITHUB_API_URL), process.env.GITHUB_REPOSITORY, pr, key, body);
  log(`comment: ${url}`);
  output("comment-url", url);
}
var cmd = process.argv[2];
(cmd === "run" ? run() : cmd === "comment" ? comment() : Promise.reject(new Error("usage: index.js run|comment"))).catch((e) => {
  console.log(`::error::${e.message}`);
  process.exitCode = 1;
});
