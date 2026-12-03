import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

export type BuiltinExtensionFactory = (
  ...args: [...Parameters<ExtensionFactory>, isCurrent?: () => boolean]
) => ReturnType<ExtensionFactory>;

/** Host-owned boundaries and ordered notifications for native Pi extensions. */
export interface BuiltinExtension {
  factory: BuiltinExtensionFactory;
  toolNames: readonly string[];
  onUserMessage?(threadId: string): void | (() => void);
  onCancel?(threadId: string): void;
  onModelChange?(threadId: string): void;
  /** Return true when this denial pauses an active task. */
  onPermissionDenied?(threadId: string): boolean;
  onReload?(threadId: string, preserveTask?: boolean): void;
  onQueueCleared?(threadId: string): void;
  onSettled?(threadId: string): void;
  onClose?(threadId: string): void;
}

export type ExtensionLifecycle = Pick<
  BuiltinExtension,
  | "onUserMessage"
  | "onCancel"
  | "onModelChange"
  | "onPermissionDenied"
  | "onReload"
  | "onQueueCleared"
  | "onSettled"
  | "onClose"
>;
