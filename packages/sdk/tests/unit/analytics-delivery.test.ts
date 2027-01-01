import axios from "axios";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createClient } from "../../src/client.js";
import { getSharedInstance } from "../../src/utils/sharedInstance.js";
import type { AnalyticsModuleOptions } from "../../src/modules/analytics.types.js";

vi.mock("partysocket", () => ({ WebSocket: class {} }));

const experiments = (appId = "app") => ({
  config: { v: 1 as const, app_id: appId, flags: [], experiments: [{
    id: "exp", flag_key: "checkout", run_version: 1, assign_by: "visitor" as const, traffic_allocation: 100,
    variants: [{ key: "control", value: false, weight: 0 }, { key: "treatment", value: true, weight: 100 }],
  }] },
  identity: { visitorId: "visitor", userId: null, status: "anonymous" as const },
});
const withAndWithoutExperiments = [["without experiments", {}], ["with experiments", { experiments: experiments() }]] as const;

describe("analytics delivery", () => {
  let client: ReturnType<typeof createClient>;
  let adapter: ReturnType<typeof vi.fn>;
  let config: AnalyticsModuleOptions;
  const clients: ReturnType<typeof createClient>[] = [];
  const events = () => batches().flatMap((request) => JSON.parse(request.data).events);
  const batches = () => adapter.mock.calls.map(([request]) => request)
    .filter((request) => request.url.endsWith("/analytics/track/batch"));
  const makeClient = (options = {}) => {
    const result = createClient({ appId: "app", ...options });
    clients.push(result);
    return result;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    const stored = new Map<string, string>();
    const storage = { getItem: vi.fn((key) => stored.get(key) ?? null),
      setItem: vi.fn((key, value) => stored.set(key, value)), removeItem: vi.fn((key) => stored.delete(key)) };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("document", { referrer: "", visibilityState: "visible" });
    vi.stubGlobal("window", {
      location: { origin: "https://example.com", pathname: "/", search: "" },
      localStorage: storage, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    });
    const shared = getSharedInstance("analytics", () => ({ config: {} }));
    config = shared.config;
    Object.assign(config, { enabled: true, maxQueueSize: 1000, throttleTime: 1000, batchSize: 2, heartBeatInterval: 0 });
    Object.assign(shared, { requestsQueue: [], isProcessing: false, sessionContext: null, sessionContextPromise: null,
      wasInitializationTracked: true, isHeartBeatProcessing: false, sessionStartTime: null });
    Object.assign(getSharedInstance("analytics-consent", () => ({})), { analyticsMode: null, consentGranted: true });
    const create = axios.create.bind(axios);
    adapter = vi.fn(async (request) => ({
      data: request.url.endsWith("/entities/User/me")
        ? { id: request.headers.get("Authorization").replace("Bearer token-", "user-") }
        : { accepted: 1 },
      status: 200, statusText: "OK", headers: {}, config: request,
    }));
    vi.spyOn(axios, "create").mockImplementation((options) => {
      const api = create(options);
      api.defaults.adapter = adapter;
      return api;
    });
    client = makeClient();
  });

  afterEach(() => {
    for (const client of clients.splice(0)) client.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("experiment clients capture an event's time and properties when it is tracked", async () => {
    const user = makeClient({ experiments: experiments() });
    const properties = { amount: 42 };
    const timestamp = new Date().toISOString();
    user.analytics.track({ eventName: "purchase", properties });
    properties.amount = 99;
    await vi.advanceTimersByTimeAsync(0);
    expect(events()).toEqual([expect.objectContaining({
      event_name: "purchase", timestamp, session_id: "visitor", properties: { amount: 42 },
    })]);
  });

  test.each(withAndWithoutExperiments)("%s, the first event is sent at once and the rest in throttled batches", async (_, options) => {
    const user = makeClient(options);
    for (let index = 0; index < 5; index++) user.analytics.track({ eventName: `event_${index}` });
    await vi.advanceTimersByTimeAsync(0);
    expect(events().map((event) => event.event_name)).toEqual(["event_0"]);
    await vi.advanceTimersByTimeAsync(999);
    expect(batches()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    user.analytics.track({ eventName: "event_5" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(batches().map((request) => JSON.parse(request.data).events.length)).toEqual([1, 2, 2, 1]);
    expect(events().map((event) => event.event_name)).toEqual(Array.from({ length: 6 }, (_, index) => `event_${index}`));
  });

  test.each(withAndWithoutExperiments)("%s, overflow is dropped without replacing the first queued events", async (_, options) => {
    config.maxQueueSize = 2;
    const user = makeClient(options);
    for (const eventName of ["sent", "first", "second", "overflow"]) user.analytics.track({ eventName });
    await user.experiments.flush();
    expect(events().map((event) => event.event_name)).toEqual(["sent", "first", "second"]);
  });

  test.each(withAndWithoutExperiments)("%s, ordinary Analytics failures remain best effort without new retries", async (_, options) => {
    adapter.mockRejectedValue(new Error("offline"));
    const user = makeClient(options);
    user.analytics.track({ eventName: "purchase" });
    await user.experiments.flush();
    await vi.advanceTimersByTimeAsync(10000);
    expect(batches()).toHaveLength(1);
  });

  test("disabled clients do not track or register automatic browser work", async () => {
    const addListener = vi.mocked(window.addEventListener);
    addListener.mockClear();
    const disabled = makeClient({ analytics: { enabled: false } });
    disabled.analytics.track({ eventName: "not_tracked" });
    await disabled.experiments.flush();
    expect(adapter).not.toHaveBeenCalled();
    expect(addListener).not.toHaveBeenCalled();
  });

  test("experiment goals keep the identity and credentials they were tracked with across a login and logout", async () => {
    const user = makeClient({ experiments: experiments() });
    user.analytics.track({ eventName: "anonymous" });
    user.setToken("token-a");
    user.analytics.track({ eventName: "authenticated" });
    user.auth.logout();
    user.analytics.track({ eventName: "logged_out" });
    await user.experiments.flush();
    expect(events()).toEqual([
      expect.objectContaining({ event_name: "anonymous", user_id: null, session_id: "visitor" }),
      expect.objectContaining({ event_name: "authenticated", user_id: "user-a", session_id: "visitor" }),
      expect.objectContaining({ event_name: "logged_out", user_id: null, session_id: "visitor" }),
    ]);
    expect(batches().map((request) => request.headers.get("Authorization"))).toEqual([null, "Bearer token-a", null]);
    expect(adapter.mock.calls.filter(([request]) => request.url.endsWith("/entities/User/me"))).toHaveLength(1);
  });

  test("different experiment clients on a page cannot share credentials, identities, or queued events", async () => {
    const a = makeClient({ appId: "app-a", token: "token-a", experiments: experiments("app-a") });
    const b = makeClient({ appId: "app-b", token: "token-b", experiments: experiments("app-b") });
    for (const eventName of ["goal_a", "queued_a"]) a.analytics.track({ eventName });
    for (const eventName of ["goal_b", "queued_b"]) b.analytics.track({ eventName });
    a.cleanup();
    await b.experiments.flush();
    const sent = (appId: string) => batches().filter((request) => request.url === `/apps/${appId}/analytics/track/batch`);
    expect(sent("app-a").flatMap((request) => JSON.parse(request.data).events)).toEqual([
      expect.objectContaining({ event_name: "goal_a", user_id: "user-a" }),
    ]);
    expect(sent("app-b").flatMap((request) => JSON.parse(request.data).events)).toEqual([
      expect.objectContaining({ event_name: "goal_b", user_id: "user-b" }),
      expect.objectContaining({ event_name: "queued_b", user_id: "user-b" }),
    ]);
    expect(sent("app-b").every((request) => request.headers.get("Authorization") === "Bearer token-b")).toBe(true);
  });

  test("a late old identity lookup cannot replace the new token's cached goal identity", async () => {
    const user = makeClient({ token: "token-a", experiments: experiments() });
    let releaseOld: () => void;
    const normalAdapter = adapter.getMockImplementation()!;
    adapter.mockImplementation((request) => request.url.endsWith("/entities/User/me") &&
      request.headers.get("Authorization") === "Bearer token-a"
      ? new Promise((resolve) => { releaseOld = async () => resolve(await normalAdapter(request)); })
      : normalAdapter(request));
    user.analytics.track({ eventName: "old_user" });
    await vi.advanceTimersByTimeAsync(0);
    user.setToken("token-b");
    user.analytics.track({ eventName: "new_user" });
    await vi.advanceTimersByTimeAsync(0);
    releaseOld!();
    await user.experiments.flush();
    user.analytics.track({ eventName: "new_user_again" });
    await user.experiments.flush();
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ event_name: "old_user", user_id: "user-a" }),
      expect.objectContaining({ event_name: "new_user", user_id: "user-b" }),
      expect.objectContaining({ event_name: "new_user_again", user_id: "user-b" }),
    ]));
    expect(adapter.mock.calls.filter(([request]) => request.url.endsWith("/entities/User/me"))).toHaveLength(2);
  });

  test.each(withAndWithoutExperiments)("%s, hiding the page hands events still waiting to a beacon", async (_, options) => {
    const sendBeacon = vi.fn((_url: string, _body: Blob) => true);
    vi.stubGlobal("navigator", { sendBeacon });
    vi.mocked(window.addEventListener).mockClear();
    const user = makeClient({ serverUrl: "https://api.example", ...options });
    user.analytics.track({ eventName: "sent" });
    user.analytics.track({ eventName: "waiting" });
    await vi.advanceTimersByTimeAsync(0);
    expect(events().map((event) => event.event_name)).toEqual(["sent"]);

    Object.assign(document, { visibilityState: "hidden" });
    const listener = vi.mocked(window.addEventListener).mock.calls.find(([name]) => name === "visibilitychange")![1] as () => void;
    listener();
    await vi.advanceTimersByTimeAsync(0);
    expect(sendBeacon).toHaveBeenCalledOnce();
    expect(sendBeacon.mock.calls[0][0]).toBe("https://api.example/api/apps/app/analytics/track/batch");
    expect(JSON.parse(await sendBeacon.mock.calls[0][1].text()).events.map((event) => event.event_name)).toEqual(["waiting"]);
  });

  test("hiding the page sends queued exposures without waiting for their timer", async () => {
    vi.mocked(window.addEventListener).mockClear();
    const user = makeClient({ experiments: experiments() });
    expect(user.experiments.isEnabled("checkout")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(batches()).toHaveLength(0);

    Object.assign(document, { visibilityState: "hidden" });
    const listener = vi.mocked(window.addEventListener).mock.calls.find(([name]) => name === "visibilitychange")![1] as () => void;
    listener();
    await vi.advanceTimersByTimeAsync(1);
    expect(events()).toEqual([expect.objectContaining({ event_name: "__experiment_exposure__", session_id: "visitor" })]);
  });

  test("browser goals and exposures share the visitor and one flush settles both", async () => {
    const user = makeClient({ experiments: experiments() });
    expect(user.experiments.isEnabled("checkout")).toBe(true);
    user.analytics.track({ eventName: "purchase" });
    user.analytics.track({ eventName: "upsell" });
    const delivery = user.experiments.flush();
    await vi.advanceTimersByTimeAsync(1);
    await delivery;
    expect(events().map((event) => event.event_name).sort()).toEqual(["__experiment_exposure__", "purchase", "upsell"]);
    expect(events().every((event) => event.session_id === "visitor")).toBe(true);
  });

  test("an exposure dropped by a full queue is recorded by a later read", async () => {
    config.maxQueueSize = 1;
    const two = experiments();
    two.config.experiments.push({ ...two.config.experiments[0], id: "exp-2", flag_key: "pricing" });
    const user = makeClient({ experiments: two });
    for (let round = 0; round < 2; round++) {
      user.experiments.isEnabled("checkout");
      user.experiments.isEnabled("pricing");
      const delivery = user.experiments.flush();
      await vi.advanceTimersByTimeAsync(1);
      await delivery;
    }
    expect(events().map((event) => event.properties.experiment_id)).toEqual(["exp", "exp-2"]);
  });

  test("exposures follow the visitor's analytics consent", async () => {
    const consent = getSharedInstance("analytics-consent", () => ({})) as { analyticsMode: string; consentGranted: boolean };
    Object.assign(consent, { analyticsMode: "consent", consentGranted: false });
    const user = makeClient({ experiments: experiments() });
    expect(user.experiments.isEnabled("checkout")).toBe(true);
    await user.experiments.flush();
    expect(batches()).toHaveLength(0);

    consent.consentGranted = true;
    expect(user.experiments.isEnabled("checkout")).toBe(true);
    consent.consentGranted = false;
    const withdrawn = user.experiments.flush();
    await vi.advanceTimersByTimeAsync(1);
    await withdrawn;
    expect(batches()).toHaveLength(0);

    consent.analyticsMode = "off";
    const off = makeClient({ experiments: experiments() });
    expect(off.experiments.isEnabled("checkout")).toBe(true);
    await off.experiments.flush();
    expect(batches()).toHaveLength(0);
  });

  test.each(withAndWithoutExperiments)("%s, multiple browser clients retain a single initialization and heartbeat stream", async (_, options) => {
    const shared = getSharedInstance("analytics", () => ({ config: {} }));
    Object.assign(shared, { wasInitializationTracked: false });
    config.heartBeatInterval = 2000;
    const a = makeClient(options);
    const b = makeClient(options);
    await vi.advanceTimersByTimeAsync(3000);
    expect(events().filter((event) => event.event_name === "__initialization_event__")).toHaveLength(1);
    expect(events().filter((event) => event.event_name === "__user_heartbeat_event__")).toHaveLength(1);
    a.cleanup();
    b.cleanup();
  });

  test.each(withAndWithoutExperiments)("%s, a hanging identity lookup cannot keep a Worker flush pending beyond five seconds", async (_, options) => {
    vi.stubGlobal("window", undefined);
    const worker = makeClient({ token: "token-a", ...options });
    adapter.mockReturnValue(new Promise(() => {}));
    worker.analytics.track({ eventName: "purchase" });
    const settled = vi.fn();
    const delivery = worker.experiments.flush().then(settled);
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await delivery;
    expect(settled).toHaveBeenCalledOnce();
    await worker.experiments.flush();
    expect(batches()).toHaveLength(0);
  });

  test("server clients never start automatic heartbeat timers", () => {
    vi.stubGlobal("window", undefined);
    const setInterval = vi.spyOn(globalThis, "setInterval");
    makeClient({ token: "token-a" });
    expect(setInterval).not.toHaveBeenCalled();
  });

  test("ready exposures are delivered while an unrelated goal's old identity lookup hangs", async () => {
    vi.stubGlobal("window", undefined);
    const worker = makeClient({ token: "token-a", experiments: { ...experiments(),
      identity: { visitorId: "visitor", userId: "user-a", status: "authenticated" as const } } });
    const normalAdapter = adapter.getMockImplementation()!;
    adapter.mockImplementation((request) => request.url.endsWith("/entities/User/me")
      ? new Promise(() => {}) : normalAdapter(request));
    worker.analytics.track({ eventName: "blocked_goal" });
    worker.auth.logout();
    expect(worker.experiments.isEnabled("checkout")).toBe(true);
    const delivery = worker.experiments.flush();
    await vi.advanceTimersByTimeAsync(1);
    expect(events()).toEqual([expect.objectContaining({ event_name: "__experiment_exposure__", session_id: "visitor" })]);
    expect(batches()[0].headers.get("Authorization")).toBeNull();
    await vi.advanceTimersByTimeAsync(4999);
    await delivery;
    expect(batches()).toHaveLength(1);
  });
});
