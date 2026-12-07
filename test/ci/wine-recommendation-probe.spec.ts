import { execFileSync } from "node:child_process";
import { coerce, gte } from "semver";
import { describe, expect, it, vi } from "vitest";

vi.mock("@platform/neutralino", () => ({
  stats: vi.fn(),
  fileOrDirExists: vi.fn(),
  resolve: (p: string) => p,
  execCommand: vi.fn(),
  spawnProcess: vi.fn(),
  onSpawnedProcess: vi.fn(),
  offSpawnedProcess: vi.fn(),
  updateSpawnedProcess: vi.fn(),
}));
vi.mock("@runtime/command-runner", () => ({ exec: vi.fn() }));
vi.mock("@runtime/storage", () => ({ getKey: vi.fn(), setKey: vi.fn() }));
vi.mock("@logging/logger", () => ({ warn: vi.fn(), log: vi.fn() }));
vi.mock("@wine/wine", () => ({
  ensureActiveWineCompatLink: vi.fn(),
  getWineInstallDir: (id: string) => `/wines/${id}`,
  isWineDistroInstalled: vi.fn(),
}));
vi.mock("@wine/system-wine", () => ({
  GPTK_WINE_ID: "gptk3-system",
  readCustomWineEntries: vi.fn(),
  findConfiguredWine: vi.fn(),
  getCustomWineId: (root: string) => root,
  registerSystemWineRoot: (_id: string, root: string) => root,
}));

import {
  ARM64_RECOMMENDED_WINE_DISTRO_ID,
  RECOMMENDED_WINE_DISTRO_ID,
  initRecommendedWineDistro,
  resolveRecommendedWineDistro,
} from "@wine/distro";
import { applyRecommendedWineProgram } from "@wine/recommended-settings-program";

type HostFacts = {
  architecture?: "arm64" | "x64";
  macOSVersion?: string;
};

/** Reads the real runner the way `detectWineHost()` does on macOS. */
function readRunnerHost(): HostFacts {
  const host: HostFacts = {};
  try {
    const machine = execFileSync("/usr/bin/uname", ["-m"], {
      encoding: "utf8",
    })
      .trim()
      .toLowerCase();
    if (machine === "arm64" || machine === "aarch64") host.architecture = "arm64";
    else if (machine === "x86_64" || machine === "amd64")
      host.architecture = "x64";
  } catch {
    // Non-macOS hosts: leave the architecture unset.
  }
  try {
    host.macOSVersion = execFileSync("/usr/bin/sw_vers", ["-productVersion"], {
      encoding: "utf8",
    }).trim();
  } catch {
    // Not macOS: leave the version unset.
  }
  return host;
}

function expectedDistroId(host: HostFacts): string {
  if (host.architecture !== "arm64" || !host.macOSVersion) {
    return RECOMMENDED_WINE_DISTRO_ID;
  }
  const version = coerce(host.macOSVersion);
  if (!version) return RECOMMENDED_WINE_DISTRO_ID;
  return gte(version, "26.4.0")
    ? ARM64_RECOMMENDED_WINE_DISTRO_ID
    : RECOMMENDED_WINE_DISTRO_ID;
}

describe("wine recommendation on the real runner", () => {
  it("selects the build this runner can actually use", async () => {
    const host = readRunnerHost();
    const distro = await initRecommendedWineDistro(async () => host);
    const summary = `RUNNER ${process.env.ImageOS ?? process.env.RUNNER_OS ?? "?"} arch=${
      host.architecture ?? "unknown"
    } macos=${host.macOSVersion ?? "unknown"} -> ${distro.id}`;
    console.log(summary);
    expect(distro.id).toBe(expectedDistroId(host));
  });

  it("apply recommended settings would download the same build", async () => {
    const host = readRunnerHost();
    await initRecommendedWineDistro(async () => host);
    const picked: string[] = [];
    const empty = () =>
      (async function* () {
        // no-op task program
      })();
    const program = applyRecommendedWineProgram({
      effectiveDistroId: undefined,
      sharesGlobalPrefix: false,
      installed: async () => false,
      download: distro => {
        picked.push(distro.id);
        return empty();
      },
      enable: distro => {
        picked.push(`enable:${distro.id}`);
        return empty();
      },
    });
    for await (const step of program) {
      void step;
    }
    console.log(`APPLY RECOMMENDED -> ${picked.join(" -> ")}`);
    expect(picked[0]).toBe(resolveRecommendedWineDistro().id);
  });
});
