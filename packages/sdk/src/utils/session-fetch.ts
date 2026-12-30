/** Carries the signed-in user's session on a service-role call. */
export const SESSION_HEADER = "on-behalf-of";

/**
 * `fetch` that never forwards the user's session on a redirect. Native `fetch` drops `Authorization` when a
 * redirect leaves the origin but keeps custom headers, so a function redirecting to another site would hand it over.
 */
export async function sessionFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (!sent.has(SESSION_HEADER)) return fetch(input, init);

  const request = new Request(input, init);
  if (request.redirect !== "follow") return fetch(request);

  // A streamed body can be sent only once, and a copy would hold the whole upload in memory.
  const streamed = init?.body != null && Symbol.asyncIterator in Object(init.body);
  const replay = streamed ? null : request.clone();
  const response = await fetch(new Request(request, { redirect: "manual" }));
  const location = response.headers.get("location");
  if (!location || ![301, 302, 303, 307, 308].includes(response.status)) {
    replay?.body?.cancel().catch(() => {});
    return response;
  }
  response.body?.cancel().catch(() => {});

  const target = new URL(location, request.url);
  const headers = new Headers(request.headers);
  headers.delete(SESSION_HEADER);
  if (target.origin !== new URL(request.url).origin) {
    for (const name of ["authorization", "cookie", "proxy-authorization"]) headers.delete(name);
  }
  let { method } = request;
  const { signal } = request;
  // As native fetch does: these redirects are followed with a GET.
  if (response.status === 303 ? method !== "HEAD" : response.status < 303 && method === "POST") {
    method = "GET";
    for (const name of ["content-type", "content-length", "content-encoding", "content-language", "content-location"]) {
      headers.delete(name);
    }
  }
  let body: ArrayBuffer | undefined;
  if (method !== "GET" && method !== "HEAD") {
    // Native fetch fails here too.
    if (!replay) throw new TypeError(`Can't follow a ${response.status} redirect with a streamed body`);
    body = await replay.arrayBuffer();
  }
  return fetch(target, { method, headers, signal, body });
}
