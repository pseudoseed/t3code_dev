import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

export interface TerminalGridSize {
  readonly cols: number;
  readonly rows: number;
}

export interface TerminalUiStateTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly terminalId: string;
}

const terminalGridSizeCache = new Map<string, TerminalGridSize>();

// The full-screen route must close its suspended pane before popping on the last shell's exit.
const expandedPanes = new Map<string, () => void>();

export function registerExpandedPane(target: TerminalUiStateTarget, close: () => void) {
  const key = terminalUiStateKey(target);
  expandedPanes.set(key, close);
  return () => {
    if (expandedPanes.get(key) === close) expandedPanes.delete(key);
  };
}

export function closeExpandedPane(target: TerminalUiStateTarget) {
  expandedPanes.get(terminalUiStateKey(target))?.();
}

function terminalUiStateKey(target: TerminalUiStateTarget): string {
  return `${target.environmentId}:${target.threadId}:${target.terminalId}`;
}

export function getCachedTerminalGridSize(target: TerminalUiStateTarget): TerminalGridSize | null {
  return terminalGridSizeCache.get(terminalUiStateKey(target)) ?? null;
}

export function cacheTerminalGridSize(
  target: TerminalUiStateTarget,
  size: TerminalGridSize,
): TerminalGridSize {
  const normalized = {
    cols: Math.max(1, Math.floor(size.cols)),
    rows: Math.max(1, Math.floor(size.rows)),
  };
  terminalGridSizeCache.set(terminalUiStateKey(target), normalized);
  return normalized;
}
