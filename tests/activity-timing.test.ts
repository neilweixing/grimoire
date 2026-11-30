import { expect, it } from "vitest";
import {
  activityDurations,
  formatActivityDuration,
} from "../apps/grimoire-web/src/chat/activity-timing";

it("includes tool and approval gaps while keeping separate runs independent", () => {
  const durations = activityDurations([
    { role: "user", timestamp: 0 },
    { role: "assistant", timestamp: 1000, durationMs: 1000 },
    { role: "toolResult", timestamp: 8000 },
    { role: "assistant", timestamp: 10_000, durationMs: 23_000 },
    { role: "user", timestamp: 40_000 },
    { role: "assistant", timestamp: 41_000, durationMs: 500 },
  ]);
  expect(durations.get(10_000)).toBe(32_000);
  expect(durations.get(41_000)).toBe(500);
});

it("does not invent a duration for missing, invalid, or streaming timing data", () => {
  expect(
    activityDurations([
      { role: "assistant", timestamp: 1000 },
      { role: "assistant", timestamp: 2000, durationMs: -1 },
      { role: "assistant", timestamp: 3000, durationMs: NaN },
    ]).size,
  ).toBe(0);
  expect(
    activityDurations([
      { role: "assistant", timestamp: 1000, durationMs: 0 },
    ]).get(1000),
  ).toBe(0);
});

it("formats elapsed time in both languages without losing minutes", () => {
  expect(formatActivityDuration(512_000, "zh")).toContain("8");
  expect(formatActivityDuration(512_000, "zh")).toContain("32");
  expect(formatActivityDuration(512_000, "en")).toContain("8");
  expect(formatActivityDuration(512_000, "en")).toContain("32");
  expect(formatActivityDuration(59_900, "en")).toContain("1 min");
});
