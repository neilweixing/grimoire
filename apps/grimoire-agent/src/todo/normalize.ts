import type { TodoAction, TodoTask } from "@grimoire/core";

/**
 * Adapted from juicesharp/rpiv-todo (MIT License, Copyright (c) 2026 juicesharp).
 * Undoes double-encoded `tasks[]` arguments emitted by some model tool-call parsers
 * and sanitizes terminal control/bidi characters from model-supplied task text.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function decodeArray(value: unknown): unknown {
  const parsed = typeof value === "string" ? parseJson(value) : value;
  return Array.isArray(parsed) ? parsed : value;
}

function decodeObject(value: unknown): unknown {
  const parsed = typeof value === "string" ? parseJson(value) : value;
  return isRecord(parsed) ? parsed : value;
}

export function prepareTodoArguments<T>(args: unknown): T {
  if (!isRecord(args) || args.tasks === undefined) return args as T;
  const tasks = decodeArray(args.tasks);
  if (!Array.isArray(tasks)) return args as T;
  const decoded = tasks.map(decodeObject);
  if (
    tasks === args.tasks &&
    decoded.every((item, index) => item === tasks[index])
  )
    return args as T;
  return { ...args, tasks: decoded } as T;
}

export function sanitizeTodoText(value: string): string {
  return value
    .replace(/(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g, "")
    .replace(
      /(?:\u001b\]|\u009d)[^\u0007\u009c\u001b]*(?:\u0007|\u009c|\u001b\\)?/g,
      "",
    )
    .replace(/\u001b./g, "")
    .replace(/[\u2028\u2029]/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, (character) =>
      character === "\n" || character === "\r" || character === "\t" ? " " : "",
    )
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
}

export type TodoCreateInput = {
  subject: string;
  description?: string;
  activeForm?: string;
  blockedBy?: number[];
  owner?: string;
  metadata?: Record<string, unknown>;
};

export type TodoMutationParams = {
  [key: string]: unknown;
  action?: TodoAction;
  subject?: string;
  description?: string;
  activeForm?: string;
  status?: TodoTask["status"];
  blockedBy?: number[];
  addBlockedBy?: number[];
  removeBlockedBy?: number[];
  owner?: string;
  metadata?: Record<string, unknown>;
  id?: number;
  includeDeleted?: boolean;
  tasks?: TodoCreateInput[];
};
