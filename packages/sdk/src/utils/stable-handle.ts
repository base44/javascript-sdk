const MAX_HANDLES = 1_000;

export function stableHandle<T>(handles: Map<string, T>, name: string, create: () => T): T {
  let handle = handles.get(name);
  if (!handle) {
    if (handles.size >= MAX_HANDLES) handles.clear();
    handle = create();
    handles.set(name, handle);
  }
  return handle;
}
