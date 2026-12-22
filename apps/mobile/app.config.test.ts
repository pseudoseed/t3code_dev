import { afterEach, expect, it, vi } from "vite-plus/test";

const repoEnv = vi.hoisted(() => ({ overrides: {} as Record<string, string> }));

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT, ...repoEnv.overrides }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  for (const key of Object.keys(repoEnv.overrides)) delete process.env[key];
  repoEnv.overrides = {};
});

async function loadConfig(variant: string | undefined, overrides: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  repoEnv.overrides = overrides;
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.t3tools.t3code"],
  ["production", "com.t3tools.t3code"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  // Copied links open the server's own web app or the app scheme, never an upstream domain.
  expect(config.ios?.associatedDomains).toBeUndefined();
  expect(config.android?.intentFilters).toBeUndefined();
});

it.each([
  ["0", "com.t3tools.t3code"],
  ["1", "com.example.fork"],
])(
  "signs keychain access for a renamed bundle (personal team %s) with %s",
  async (personalTeam, group) => {
    const config = await loadConfig(undefined, {
      T3CODE_IOS_BUNDLE_ID: "com.example.fork",
      T3CODE_IOS_PERSONAL_TEAM: personalTeam,
    });
    expect(config.ios?.bundleIdentifier).toBe("com.example.fork");
    expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
      `$(AppIdentifierPrefix)${group}`,
    ]);
  },
);
