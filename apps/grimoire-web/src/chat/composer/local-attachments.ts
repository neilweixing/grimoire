import type {
  AssistantRuntime,
  AttachmentAdapter,
  CompleteAttachment,
} from "@assistant-ui/react";
import {
  attachmentReference,
  splitAttachmentReferences,
  localAttachmentSchema,
  MAX_ATTACHMENT_BYTES,
} from "@grimoire/core";

export function localAttachmentAdapter(
  workspaceId: string,
  messages: { tooLarge: string; uploadFailed: string },
): AttachmentAdapter {
  const uploaded = new Map<string, CompleteAttachment>();
  return {
    accept: "*",
    async add({ file }) {
      return {
        id: crypto.randomUUID(),
        type: "document",
        name: file.name,
        file,
        contentType: file.type,
        status:
          file.size > MAX_ATTACHMENT_BYTES
            ? {
                type: "incomplete",
                reason: "error",
                message: messages.tooLarge,
              }
            : { type: "requires-action", reason: "composer-send" },
      };
    },
    async remove(attachment) {
      uploaded.delete(attachment.id);
    },
    async send(attachment, options) {
      options?.signal?.throwIfAborted();
      const existing = uploaded.get(attachment.id);
      if (existing) return existing;
      const form = new FormData();
      form.set("file", attachment.file);
      const response = await fetch("/api/pi/attachments", {
        method: "POST",
        headers: { "X-Grimoire-Workspace": workspaceId },
        body: form,
        signal: options?.signal,
      });
      if (!response.ok)
        throw new Error(
          response.status === 413 ? messages.tooLarge : messages.uploadFailed,
        );
      const record = localAttachmentSchema.parse(await response.json());
      const complete: CompleteAttachment = {
        ...attachment,
        status: { type: "complete" },
        content: [{ type: "text", text: attachmentReference(record) }],
      };
      uploaded.set(attachment.id, complete);
      return complete;
    },
  };
}

export async function restoreComposerDraft(
  composer: Pick<
    AssistantRuntime["thread"]["composer"],
    "getState" | "setText" | "addAttachment"
  >,
  content: string,
) {
  const { text, files } = splitAttachmentReferences(content);
  const draft = composer.getState().text;
  if (text) composer.setText(draft ? `${text}\n\n${draft}` : text);
  await Promise.all(
    files.map(async (file) => {
      if (composer.getState().attachments.some((item) => item.id === file.id))
        return;
      await composer.addAttachment({
        id: file.id,
        type: "document",
        name: file.name,
        contentType: file.contentType,
        content: [{ type: "text", text: attachmentReference(file) }],
      });
    }),
  );
  return Boolean(text || files.length);
}
