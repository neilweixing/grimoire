import type {
  BuiltinExtension,
  BuiltinExtensionFactory,
  ExtensionLifecycle,
} from "./lifecycle.js";
import { PlanningExtension } from "./planning/extension.js";

/** Application-owned extensions share registration, never conversation state. */
export class BuiltinExtensions implements ExtensionLifecycle {
  readonly planning = new PlanningExtension();
  private readonly extensions: BuiltinExtension[] = [this.planning];
  readonly factories: BuiltinExtensionFactory[] = this.extensions.map(
    (extension) => extension.factory,
  );
  readonly toolNames = this.extensions.flatMap(
    (extension) => extension.toolNames,
  );
  onUserMessage(threadId: string) {
    const retract: (() => void)[] = [];
    for (const extension of this.extensions) {
      const undo = extension.onUserMessage?.(threadId);
      if (undo) retract.push(undo);
    }
    return () => {
      for (const undo of retract.reverse()) undo();
    };
  }
  onCancel(threadId: string) {
    for (const extension of this.extensions) extension.onCancel?.(threadId);
  }
  onPermissionDenied(threadId: string) {
    let paused = false;
    for (const extension of this.extensions)
      paused = extension.onPermissionDenied?.(threadId) === true || paused;
    return paused;
  }
  onModelChange(threadId: string) {
    for (const extension of this.extensions)
      extension.onModelChange?.(threadId);
  }
  onClose(threadId: string) {
    for (const extension of this.extensions) extension.onClose?.(threadId);
  }
  onReload(threadId: string, preserveTask = false) {
    for (const extension of this.extensions)
      extension.onReload?.(threadId, preserveTask);
  }
  onQueueCleared(threadId: string) {
    for (const extension of this.extensions)
      extension.onQueueCleared?.(threadId);
  }
  onSettled(threadId: string) {
    for (const extension of this.extensions) extension.onSettled?.(threadId);
  }
}
