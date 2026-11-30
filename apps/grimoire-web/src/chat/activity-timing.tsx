import {
  createContext,
  useContext,
  useMemo,
  type PropsWithChildren,
} from "react";
import { useAuiState } from "@assistant-ui/react";

type TimedMessage = { role: string; timestamp?: unknown; durationMs?: unknown };

/** Match Pi's contiguous assistant/tool-result groups by the last assistant timestamp. */
export function activityDurations(messages: readonly TimedMessage[]) {
  const durations = new Map<number, number>();
  let startedAt: number | undefined;
  for (const message of messages) {
    if (message.role === "toolResult") continue;
    if (message.role !== "assistant") {
      startedAt = undefined;
      continue;
    }
    const { timestamp, durationMs } = message;
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) {
      startedAt = undefined;
      continue;
    }
    startedAt ??= timestamp;
    if (
      typeof durationMs === "number" &&
      Number.isFinite(durationMs) &&
      durationMs >= 0 &&
      timestamp >= startedAt
    )
      durations.set(timestamp, timestamp + durationMs - startedAt);
  }
  return durations;
}

export function formatActivityDuration(durationMs: number, locale: string) {
  const total = Math.max(1, Math.round(durationMs / 1000));
  const values = [
    [Math.floor(total / 3600), "hour"],
    [Math.floor((total % 3600) / 60), "minute"],
    [total % 60, "second"],
  ] as const;
  return values
    .filter(([value]) => value > 0)
    .map(([value, unit]) =>
      new Intl.NumberFormat(locale, {
        style: "unit",
        unit,
        unitDisplay: "short",
      }).format(value),
    )
    .join(locale.startsWith("zh") ? "" : " ");
}

const Context = createContext<ReadonlyMap<number, number>>(new Map());
export function ActivityTimingProvider({
  messages,
  children,
}: PropsWithChildren<{ messages: readonly TimedMessage[] }>) {
  const durations = useMemo(() => activityDurations(messages), [messages]);
  return <Context.Provider value={durations}>{children}</Context.Provider>;
}

export function useActivityDuration() {
  const timestamp = useAuiState((state) => state.message.createdAt?.getTime());
  return useContext(Context).get(timestamp ?? NaN);
}
