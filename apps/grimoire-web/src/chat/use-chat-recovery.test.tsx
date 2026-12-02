// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { attachmentReference, type LocalAttachment } from "@grimoire/core";
import { I18nProvider } from "../i18n/i18n";
import { useGrimoireChat } from "./use-chat";

const task = "[$fixture](/missing/SKILL.md) Keep this task";
const file: LocalAttachment = {
  id: "d079a4e4-fd13-48e3-a511-cbe87add2032",
  name: "notes.txt",
  path: "/private/data/notes.txt",
  contentType: "text/plain",
  size: 3,
};
const asAttachment = (record: LocalAttachment) => ({
  id: record.id,
  type: "document" as const,
  name: record.name,
  contentType: record.contentType,
  content: [{ type: "text" as const, text: attachmentReference(record) }],
});

async function fixture(initial: "new" | "existing") {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const metadata = { id: "remote", status: "idle", title: "Fixture" };
  const snapshot = { metadata, messages: [] };
  vi.stubGlobal("localStorage", {
    getItem: () => (initial === "new" ? null : "remote"),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  let rejectSend!: () => void;
  const rejection = new Promise<void>((resolve) => {
    rejectSend = resolve;
  });
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/events"))
      return new Response(
        new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener("abort", () => controller.close(), {
              once: true,
            });
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    if (url.endsWith("/messages")) {
      await rejection;
      return Response.json(
        { code: "skill_selection_changed", error: "Select it again" },
        { status: 403 },
      );
    }
    if (url.endsWith("/threads"))
      return Response.json(
        init?.method === "POST"
          ? snapshot
          : initial === "new"
            ? []
            : [metadata],
      );
    if (url.endsWith("/models")) return Response.json([]);
    return Response.json(snapshot);
  });
  vi.stubGlobal("fetch", fetch);
  let chat!: ReturnType<typeof useGrimoireChat>;
  function Fixture() {
    chat = useGrimoireChat("fixture", "/fixture");
    return (
      <AssistantRuntimeProvider runtime={chat.runtime}>
        <div />
      </AssistantRuntimeProvider>
    );
  }
  const root = createRoot(document.createElement("div"));
  const flush = async (check: () => void) => {
    await vi.waitFor(async () => {
      await act(async () => {});
      check();
    });
  };
  await act(async () =>
    root.render(
      <React.StrictMode>
        <I18nProvider>
          <Fixture />
        </I18nProvider>
      </React.StrictMode>,
    ),
  );
  await flush(() =>
    expect(chat.runtime.threads.getState().isLoading).toBe(false),
  );
  return {
    chat: () => chat,
    fetch,
    flush,
    async start(attachment?: LocalAttachment) {
      await act(async () => {
        chat.runtime.thread.composer.setText(task);
        if (attachment)
          await chat.runtime.thread.composer.addAttachment(
            asAttachment(attachment),
          );
        chat.runtime.thread.composer.send({ steer: false });
      });
    },
    async reject() {
      await act(async () => rejectSend());
      await flush(() => expect(chat.storageError).toBe("Select it again"));
    },
    async send(attachment?: LocalAttachment) {
      await act(async () => {
        chat.runtime.thread.composer.setText(task);
        if (attachment)
          await chat.runtime.thread.composer.addAttachment(
            asAttachment(attachment),
          );
        chat.runtime.thread.composer.send({ steer: false });
        // Reject in the same turn as initialization, before the legacy list bridge commits.
        rejectSend();
      });
      await flush(() => expect(chat.storageError).toBe("Select it again"));
    },
    async close() {
      rejectSend();
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("restores the first rejected send after the new thread receives its remote ID", async () => {
  const current = await fixture("new");
  try {
    await current.send();
    const draft = current.chat().runtime.thread.composer.getState();
    expect(draft.text).toBe(task);
    expect(current.chat().runtime.threads.getState().threadIds).toHaveLength(1);
  } finally {
    await current.close();
  }
});

it.each(["new", "existing"] as const)(
  "restores rejected local files as removable attachments in a %s thread",
  async (initial) => {
    const current = await fixture(initial);
    try {
      await current.send(file);
      const composer = current.chat().runtime.thread.composer;
      expect(composer.getState().text).toBe(task);
      expect(composer.getState().attachments).toMatchObject([
        { id: file.id, name: file.name, status: { type: "complete" } },
      ]);
      await act(async () => composer.getAttachmentByIndex(0).remove());
      expect(composer.getState().attachments).toHaveLength(0);
      expect(composer.getState().text).toBe(task);
    } finally {
      await current.close();
    }
  },
);

it("retains newer text and files without duplicating an already restored attachment", async () => {
  const current = await fixture("existing");
  const otherFile = {
    ...file,
    id: "34a38642-bf02-41b0-84e4-5851976d8203",
    name: "new.txt",
  };
  try {
    await current.start(file);
    await act(async () => {
      const composer = current.chat().runtime.thread.composer;
      composer.setText("New draft");
      await composer.addAttachment(asAttachment(file));
      await composer.addAttachment(asAttachment(otherFile));
    });
    await current.reject();
    const draft = current.chat().runtime.thread.composer.getState();
    expect(draft.text).toBe(`${task}\n\nNew draft`);
    expect(draft.attachments.map((item) => item.id)).toEqual([
      file.id,
      otherFile.id,
    ]);
  } finally {
    await current.close();
  }
});

it("restores only the sending thread after switching to another composer", async () => {
  const current = await fixture("existing");
  try {
    await current.start(file);
    const runtime = current.chat().runtime;
    await act(async () => {
      void runtime.threads.switchToNewThread();
    });
    await current.flush(() =>
      expect(runtime.threads.getState().mainThreadId).not.toBe("remote"),
    );
    await act(async () =>
      runtime.thread.composer.setText("Other thread draft"),
    );
    await current.reject();
    expect(runtime.thread.composer.getState().text).toBe("Other thread draft");
    expect(runtime.thread.composer.getState().attachments).toHaveLength(0);
    const original = runtime.threads.getById("remote").composer.getState();
    expect(original.text).toBe(task);
    expect(original.attachments.map((item) => item.id)).toEqual([file.id]);
  } finally {
    await current.close();
  }
});

it("does not restore a rejected send into the replacement composer after deletion", async () => {
  const current = await fixture("existing");
  try {
    await current.start(file);
    const runtime = current.chat().runtime;
    await act(async () => {
      void runtime.threads.getItemById("remote").delete();
    });
    await current.flush(() =>
      expect(runtime.threads.getState().threadIds).not.toContain("remote"),
    );
    await act(async () => runtime.thread.composer.setText("Replacement draft"));
    await current.reject();
    expect(runtime.thread.composer.getState().text).toBe("Replacement draft");
    expect(runtime.thread.composer.getState().attachments).toHaveLength(0);
  } finally {
    await current.close();
  }
});
