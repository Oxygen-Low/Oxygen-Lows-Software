import { describe, expect, it, vi } from "vitest";
import { DefenderClient } from "./webdefender.js";

describe("offline mode configuration", () => {
  it("applies the in-code offline config instead of the API config", async () => {
    const client = new DefenderClient({
      apiKey: "",
      offlineMode: true,
      offlineConfig: {
        id: "offline",
        block_mode_enabled: true,
        config: { block_tor: false, ddos_threshold_rpm: 4242, block_countries: ["RU"] },
        routes: [],
      },
    } as any);

    await client.init();

    const config = client.getAppConfig();
    expect(config).not.toBeNull();
    expect(config!.blockModeEnabled).toBe(true);
    expect(config!.blockTor).toBe(false);
    expect(config!.ddosThresholdRpm).toBe(4242);
    expect(config!.blockCountries).toEqual(["RU"]);

    client.destroy();
  });

  it("keeps the historical offline defaults when no offline config is given", async () => {
    const client = new DefenderClient({ apiKey: "", offlineMode: true });

    await client.init();

    const config = client.getAppConfig();
    expect(config!.blockModeEnabled).toBe(true);
    expect(config!.blockTor).toBe(true);
    expect(config!.routes).toEqual([]);

    client.destroy();
  });

  it("never calls the Oxygen Low API in offline mode", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = new DefenderClient({ apiKey: "", offlineMode: true });

    await client.init();
    await client.handleRequest({
      ip: "203.0.113.10",
      method: "GET",
      path: "/",
      query: {},
      body: "",
      headers: {},
      userAgent: "vitest",
    });

    const calledPaths = fetchSpy.mock.calls.map(([url]) => String(url));
    expect(calledPaths.every((url) => !url.includes("/api/webdefender"))).toBe(true);

    fetchSpy.mockRestore();
    client.destroy();
  });
});
