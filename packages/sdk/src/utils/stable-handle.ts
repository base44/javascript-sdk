/** Far more than any app defines; only names that come from outside the app can exceed it. */
const MAX_HANDLES = 1_000;

/**
 * Returns the handle kept under `name`, creating it the first time, so that every access to
 * something like `base44.entities.Task` gives the same value.
 *
 * @internal
 */
export function stableHandle<T>(handles: Map<string, T>, name: string, create: () => T): T {
  let handle = handles.get(name);
  if (!handle) {
    if (handles.size >= MAX_HANDLES) handles.clear();
    handle = create();
    handles.set(name, handle);
  }
  return handle;
}
