import { expect, it } from "vitest";
import { formatChatError } from "./chat-error";

const messages: Record<string, string> = {
  requestFailed: "Request failed.",
  serviceRequestFailed: "Service request failed.",
  networkError: "Network error.",
  agentBusy: "Agent is busy.",
};
const t = (key: string) => messages[key] ?? key;

it("maps Pi HTTP 500 JSON errors to a friendly message with collapsible details", () => {
  const raw =
    'Pi HTTP request failed: 500 Internal Server Error — {"error":"Pi request failed. Check the Agent service logs."}';
  expect(formatChatError(raw, t)).toEqual({
    message: "Service request failed.",
    details: raw,
  });
});

it("maps Pi HTTP 409 agent_busy responses to a friendly busy message with details", () => {
  const raw =
    'Pi HTTP request failed: 409 Conflict — {"error":"A task is already running.","code":"agent_busy"}';
  expect(formatChatError(raw, t)).toEqual({
    message: "A task is already running.",
    details: raw,
  });
});

it("maps raw Pi SDK streamingBehavior conflict errors to the busy message", () => {
  const raw =
    "Agent is already processing. Specify streamingBehavior ('steer' or 'followUp') to queue the message.";
  expect(formatChatError(raw, t)).toEqual({
    message: "Agent is busy.",
    details: raw,
  });
});

it("extracts readable 4xx JSON error messages without noisy details", () => {
  const raw =
    'Pi HTTP request failed: 403 Forbidden — {"error":"Select it again","code":"skill_selection_changed"}';
  expect(formatChatError(raw, t)).toEqual({
    message: "Select it again",
  });
});

it("maps network fetch failures to a friendly network message", () => {
  expect(formatChatError(new TypeError("Failed to fetch"), t)).toEqual({
    message: "Network error.",
    details: "Failed to fetch",
  });
});
