const PARENT_SEGMENT = /^(?:\.|%2e){2}$/i;

/** Encodes a caller-supplied value as exactly one URL path segment. @internal */
export function pathSegment(value: string): string {
  const segment = String(value);
  // Refused, not encoded: servers and proxies may decode "%2F" before routing,
  // and URL parsing resolves "." and ".." even when they are percent-encoded.
  if (/[\\/]/.test(segment) || segment === "." || segment === "..") {
    throw new Error(`Invalid path segment: ${JSON.stringify(segment)}`);
  }
  return encodeURIComponent(segment);
}

/** Returns a path that may hold slashes, after refusing ".." segments. @internal */
export function relativePath(value: string): string {
  // URL parsing drops tabs, newlines and trailing spaces, and reads "\" as "/".
  const [pathname] = String(value).replace(/[\t\n\r]|[\0- ]+$/g, "").split(/[?#]/);
  if (pathname.split(/[\\/]/).some((segment) => PARENT_SEGMENT.test(segment))) {
    throw new Error('Path must not contain ".." segments');
  }
  return value;
}
