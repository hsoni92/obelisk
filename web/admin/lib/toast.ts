"use client";

export type ToastVariant = "default" | "success" | "error" | "info" | "warning";

export type ToastRecord = {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  open: boolean;
  duration: number;
  /** Number of times this exact toast was triggered while visible. */
  count: number;
  /** Updated on every deduplicated trigger so timers/progress bars restart. */
  updatedAt: number;
};

export type ToastInput = {
  title: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
};

const TOAST_LIMIT = 3;
const DEFAULT_DURATION = 4000;
const ERROR_DURATION = 7000;

let memoryState: ToastRecord[] = [];
const listeners = new Set<(state: ToastRecord[]) => void>();

function dispatch(next: ToastRecord[]) {
  memoryState = next;
  listeners.forEach((listener) => listener(memoryState));
}

function genId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function toastKey(variant: ToastVariant, title: string, description?: string) {
  return `${variant}::${title.trim()}::${(description ?? "").trim()}`;
}

const serverToastsSnapshot: ToastRecord[] = [];

export function getToasts() {
  return memoryState;
}

/** Stable empty snapshot for useSyncExternalStore during SSR. */
export function getToastsServerSnapshot() {
  return serverToastsSnapshot;
}

export function subscribe(listener: (state: ToastRecord[]) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dismiss(id: string) {
  dispatch(
    memoryState.map((t) => (t.id === id ? { ...t, open: false } : t)),
  );
}

export function remove(id: string) {
  dispatch(memoryState.filter((t) => t.id !== id));
}

export function dismissAll() {
  if (memoryState.length === 0) return;
  const ids = memoryState.map((t) => t.id);
  dispatch(memoryState.map((t) => ({ ...t, open: false })));
  window.setTimeout(() => {
    const idSet = new Set(ids);
    dispatch(memoryState.filter((t) => !idSet.has(t.id)));
  }, 260);
}

function durationFor(input: ToastInput) {
  if (input.duration != null) return input.duration;
  return input.variant === "error" ? ERROR_DURATION : DEFAULT_DURATION;
}

export function push(input: ToastInput) {
  const variant = input.variant ?? "default";
  const key = toastKey(variant, input.title, input.description);
  const now = Date.now();
  const duration = durationFor(input);

  // Deduplicate identical open toasts: bump count & restart timer instead of stacking.
  const existing = memoryState.find(
    (t) => t.open && toastKey(t.variant, t.title, t.description) === key,
  );
  if (existing) {
    const updated: ToastRecord = {
      ...existing,
      count: existing.count + 1,
      duration,
      updatedAt: now,
    };
    dispatch([updated, ...memoryState.filter((t) => t.id !== existing.id)]);
    return;
  }

  const record: ToastRecord = {
    id: genId(),
    title: input.title,
    description: input.description,
    variant,
    open: true,
    duration,
    count: 1,
    updatedAt: now,
  };
  dispatch([record, ...memoryState].slice(0, TOAST_LIMIT));
}

export const toast = {
  show: (input: ToastInput) => push(input),
  success: (title: string, description?: string) =>
    push({ title, description, variant: "success" }),
  error: (title: string, description?: string) =>
    push({ title, description, variant: "error" }),
  info: (title: string, description?: string) =>
    push({ title, description, variant: "info" }),
  warning: (title: string, description?: string) =>
    push({ title, description, variant: "warning" }),
  dismissAll,
};
