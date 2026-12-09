import { afterEach, describe, expect, it, vi } from "vitest";

import { useAuthStore } from "@/stores/auth-store";
import { useDashboardStore } from "@/stores/dashboard-store";

describe("fetchTransactions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useDashboardStore.getState().resetTransactions();
  });

  it("keeps the error when the API fails, and a retry clears it", async () => {
    useAuthStore.setState({ user: { id: "u", email: "u@example.com", role: "regular" } });
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Bad gateway" }), { status: 502 }));
    vi.stubGlobal("fetch", fetch);

    await useDashboardStore.getState().fetchTransactions();
    expect(useDashboardStore.getState()).toMatchObject({ error: "Bad gateway", fetched: false, loading: false });

    fetch.mockImplementation(async () => new Response("[]", { status: 200 }));
    await useDashboardStore.getState().fetchTransactions();
    expect(useDashboardStore.getState()).toMatchObject({ error: null, fetched: true });
  });

  it("an unreachable server is an error too, not an exception", async () => {
    useAuthStore.setState({ user: { id: "u", email: "u@example.com", role: "regular" } });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    await expect(useDashboardStore.getState().fetchTransactions()).resolves.toBeUndefined();
    expect(useDashboardStore.getState().error).toBe("The server did not answer");
  });
});
