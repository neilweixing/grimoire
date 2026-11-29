import { z } from "zod";

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const localAttachmentSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(512),
  path: z.string().min(1).max(8192),
  contentType: z.string().max(200),
  size: z.number().int().nonnegative().max(MAX_ATTACHMENT_BYTES),
});
export type LocalAttachment = z.infer<typeof localAttachmentSchema>;

export function attachmentReference(file: LocalAttachment): string {
  const json = JSON.stringify(file)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e");
  return `<grimoire-file>${json}</grimoire-file>`;
}

export function splitAttachmentReferences(input: string) {
  const files: LocalAttachment[] = [];
  const text = input.replace(
    /(?:\n\n)?<grimoire-file>([^\n]*?)<\/grimoire-file>/g,
    (match, json) => {
      try {
        const file = localAttachmentSchema.safeParse(JSON.parse(json));
        if (file.success) {
          files.push(file.data);
          return "";
        }
      } catch {}
      return match;
    },
  );
  return { text, files };
}
