import { vi } from "vitest";

// Outside Raycast, @raycast/api has no runtime. These stand-ins cover what the
// pure modules under test touch: enum-like values, preferences, deeplinks.
export const prefs: { ycPath?: string; verboseLogging?: boolean; strictRedaction?: boolean } = {};

vi.mock("@raycast/api", () => ({
  Color: new Proxy({}, { get: (_t, key) => `color:${String(key)}` }),
  Icon: new Proxy({}, { get: (_t, key) => `icon:${String(key)}` }),
  Image: { Mask: { Circle: "circle" } },
  getPreferenceValues: () => prefs,
}));

vi.mock("@raycast/utils", () => ({
  createDeeplink: (options: { command: string; context?: unknown }) =>
    `raycast://extensions/test/bookface/${options.command}?context=${encodeURIComponent(JSON.stringify(options.context))}`,
}));

// Every debug line, so a test can assert what was logged. Kept on globalThis
// because the logger mock below is hoisted above this module's declarations.
type DebugLine = { message: string; data?: unknown };
const store = globalThis as { __debugLog?: DebugLine[] };
export const debugLog: DebugLine[] = (store.__debugLog ??= []);

vi.mock("@chrismessina/raycast-logger", () => {
  const quiet = {
    debug: (message: string, data?: unknown) => {
      ((globalThis as { __debugLog?: unknown[] }).__debugLog ??= []).push({ message, data });
    },
    info() {},
    warn() {},
    error() {},
    log() {},
  };
  return { logger: { ...quiet, child: () => quiet } };
});
