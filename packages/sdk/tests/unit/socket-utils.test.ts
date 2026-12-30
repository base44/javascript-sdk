import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { io } from "socket.io-client";
import { inspect } from "node:util";
import { RoomsSocket } from "../../src/utils/socket-utils.ts";

const socketMock = vi.hoisted(() => ({
  disconnect: vi.fn(),
  emit: vi.fn(),
  listeners: {} as Record<string, (...args: any[]) => void>,
  on: vi.fn(),
}));

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => ({
    id: "socket-id",
    disconnect: socketMock.disconnect,
    emit: socketMock.emit,
    on: socketMock.on.mockImplementation((event: string, handler: any) => {
      socketMock.listeners[event] = handler;
    }),
  })),
}));

vi.mock("../../src/utils/auth-utils.ts", () => ({
  getAccessToken: vi.fn(() => null),
}));

vi.mock("../../src/modules/analytics.ts", () => ({
  getAnalyticsSessionId: vi.fn(() => "anon-session-123"),
}));

describe("RoomsSocket", () => {
  beforeEach(() => {
    socketMock.disconnect.mockClear();
    socketMock.emit.mockClear();
    socketMock.on.mockClear();
    socketMock.listeners = {};
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("handshake auth params", () => {
    const baseConfig = {
      serverUrl: "https://api.base44.test",
      mountPath: "/socket.io/",
      transports: ["websocket"],
      appId: "test-app-id",
    };

    function lastHandshakeQuery(): Record<string, unknown> {
      const opts = vi.mocked(io).mock.calls.at(-1)?.[1] as
        | { query?: Record<string, unknown> }
        | undefined;
      return opts?.query ?? {};
    }

    test("sends a stable anonymous_id and no token when unauthenticated", () => {
      RoomsSocket({ config: { ...baseConfig } });

      const query = lastHandshakeQuery();
      expect(query.app_id).toBe("test-app-id");
      expect(query.anonymous_id).toBe("anon-session-123");
      expect(query).not.toHaveProperty("token");
    });

    test("sends the token and no anonymous_id when authenticated", () => {
      RoomsSocket({ config: { ...baseConfig, token: "test-token" } });

      const query = lastHandshakeQuery();
      expect(query.token).toBe("test-token");
      expect(query.anonymous_id).toBeUndefined();
    });
  });

  function createRoomsSocket() {
    return RoomsSocket({
      config: {
        serverUrl: "https://api.base44.test",
        mountPath: "/socket.io/",
        transports: ["websocket"],
        appId: "test-app-id",
        token: "test-token",
      },
    });
  }

  test("keeps the token out of a logged connection error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    createRoomsSocket();
    const url = "wss://api.base44.test/socket.io/?app_id=test-app-id&token=test-token";
    const error = Object.assign(new Error(`websocket error: ${url}`), {
      context: { target: { _url: url } },
    });

    await socketMock.listeners.connect_error(error);

    const logged = inspect(consoleError.mock.calls, { depth: 10 });
    consoleError.mockRestore();
    expect(logged).toContain("token=[REDACTED]");
    expect(logged).not.toContain("test-token");
  });

  test("logs the message of an error the server sends as an object", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    createRoomsSocket();

    await socketMock.listeners.error({ message: "Access denied to this room" });

    const logged = inspect(consoleError.mock.calls, { depth: 10 });
    consoleError.mockRestore();
    expect(logged).toContain("Access denied to this room");
  });

  test("shares one room join across multiple listeners until the last unsubscribe", () => {
    vi.useFakeTimers();
    const socket = createRoomsSocket();
    const firstUnsubscribe = socket.subscribeToRoom("room-a", {});
    const secondUnsubscribe = socket.subscribeToRoom("room-a", {});

    expect(socketMock.emit).toHaveBeenCalledTimes(1);
    expect(socketMock.emit).toHaveBeenCalledWith("join", "room-a");

    firstUnsubscribe();

    expect(socketMock.emit).toHaveBeenCalledTimes(1);

    secondUnsubscribe();

    expect(socketMock.emit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(250);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
    expect(socketMock.emit).toHaveBeenLastCalledWith("leave", "room-a");
  });

  test("rejoins a room after its last listener unsubscribe grace elapses", () => {
    vi.useFakeTimers();
    const socket = createRoomsSocket();
    const firstUnsubscribe = socket.subscribeToRoom("room-a", {});

    firstUnsubscribe();
    vi.advanceTimersByTime(250);
    socket.subscribeToRoom("room-a", {});

    expect(socketMock.emit).toHaveBeenNthCalledWith(1, "join", "room-a");
    expect(socketMock.emit).toHaveBeenNthCalledWith(2, "leave", "room-a");
    expect(socketMock.emit).toHaveBeenNthCalledWith(3, "join", "room-a");
  });

  test("unsubscribe is idempotent after the room is left", () => {
    vi.useFakeTimers();
    const socket = createRoomsSocket();
    const unsubscribe = socket.subscribeToRoom("room-a", {});

    unsubscribe();
    unsubscribe();

    vi.advanceTimersByTime(250);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
    expect(socketMock.emit).toHaveBeenNthCalledWith(1, "join", "room-a");
    expect(socketMock.emit).toHaveBeenNthCalledWith(2, "leave", "room-a");
  });

  test("does not leave and rejoin during brief unsubscribe-resubscribe churn", () => {
    vi.useFakeTimers();
    const socket = createRoomsSocket();
    const firstUnsubscribe = socket.subscribeToRoom("room-a", {});

    firstUnsubscribe();

    expect(socketMock.emit).toHaveBeenCalledTimes(1);

    const secondUnsubscribe = socket.subscribeToRoom("room-a", {});

    vi.advanceTimersByTime(250);

    expect(socketMock.emit).toHaveBeenCalledTimes(1);
    expect(socketMock.emit).toHaveBeenCalledWith("join", "room-a");

    secondUnsubscribe();
    vi.advanceTimersByTime(250);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
    expect(socketMock.emit).toHaveBeenLastCalledWith("leave", "room-a");
  });

  test("clears pending room leaves when the socket is replaced", () => {
    vi.useFakeTimers();
    const socket = createRoomsSocket();
    const unsubscribe = socket.subscribeToRoom("room-a", {});

    unsubscribe();
    socket.updateConfig({ token: "next-token" });
    socket.subscribeToRoom("room-a", {});

    vi.advanceTimersByTime(250);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
    expect(socketMock.emit).toHaveBeenNthCalledWith(1, "join", "room-a");
    expect(socketMock.emit).toHaveBeenNthCalledWith(2, "join", "room-a");
  });
});
