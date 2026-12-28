// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { attachmentReference, type LocalAttachment } from "@grimoire/core";
import { I18nProvider } from "../i18n/i18n";
import { ComposerQueue } from "./composer/composer-send-controls";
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

async function fixture(
  initial: "new" | "existing",
  queue?: Promise<{ steering: string[]; followUp: string[] }>,
  status = "idle",
  sendResponse?: Promise<void>,
) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const metadata = {
    id: "remote",
    status,
    title: "Fixture",
  };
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
    if (url.endsWith("/queue/insert"))
      return Response.json({ status: "failed", recovered: await queue });
    if (url.endsWith("/messages")) {
      if (sendResponse) await sendResponse;
      if (queue) return Response.json({});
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
        {queue && chat.currentRemoteId === "remote" && (
          <ComposerQueue
            key={chat.currentRemoteId}
            actions={chat.queueActions}
            controls={{
              queue: { steering: [], followUp: ["Queued"] },
              clearQueue: () => queue,
              refresh: async () => {},
            }}
          />
        )}
      </AssistantRuntimeProvider>
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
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
    container,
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
    async reject(expectVisible = true) {
      await act(async () => rejectSend());
      if (expectVisible)
        await flush(() => expect(chat.notice?.message).toBe("Select it again"));
      else
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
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
      await flush(() => expect(chat.notice?.message).toBe("Select it again"));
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
    await current.reject(false);
    expect(current.chat().notice).toBeNull();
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
    await current.reject(false);
    expect(current.chat().notice).toBeNull();
    expect(runtime.thread.composer.getState().text).toBe("Replacement draft");
    expect(runtime.thread.composer.getState().attachments).toHaveLength(0);
  } finally {
    await current.close();
  }
});

it.each(["insert", "edit", "delete"])(
  "keeps delayed queue recovery scoped to its owner (%s)",
  async (action) => {
    let release!: () => void;
    const queue = new Promise<{ steering: string[]; followUp: string[] }>(
      (resolve) => {
        release = () =>
          resolve({
            steering: [],
            followUp: ["Queued\n\n" + attachmentReference(file)],
          });
      },
    );
    const current = await fixture("existing", queue);
    try {
      const { runtime } = current.chat();
      await current.flush(() =>
        expect(current.container.querySelectorAll("button")).toHaveLength(2),
      );
      await act(async () => {
        runtime.thread.composer.setText("New draft");
        current.container
          .querySelectorAll("button")
          [action === "insert" ? 0 : 1]!.click();
      });
      await act(async () => {
        if (action === "delete")
          void runtime.threads.getItemById("remote").delete();
        else void runtime.threads.switchToNewThread();
      });
      await current.flush(() =>
        expect(current.container.querySelector(".composer-queue")).toBeNull(),
      );
      await act(async () => runtime.thread.composer.setText("Other draft"));
      await act(async () => release());
      expect(runtime.thread.composer.getState().text).toBe("Other draft");
      expect(runtime.thread.composer.getState().attachments).toHaveLength(0);
      if (action === "delete") {
        expect(runtime.threads.getState().threadIds).not.toContain("remote");
        return;
      }
      await act(async () => {
        void runtime.threads.switchToThread("remote");
      });
      await current.flush(() =>
        expect(current.chat().currentRemoteId).toBe("remote"),
      );
      const draft = runtime.thread.composer.getState();
      expect(draft.text).toBe("Queued\n\nNew draft");
      expect(draft.attachments.map((a) => a.id)).toEqual([file.id]);
    } finally {
      await current.close();
    }
  },
);

async function switchDuringInsert(content: string, status = "idle") {
  let release!: () => void;
  const current = await fixture(
    "existing",
    new Promise((resolve) => {
      release = () => resolve({ steering: [], followUp: [content] });
    }),
    status,
  );
  const { runtime } = current.chat();
  await current.flush(() =>
    expect(current.container.querySelector("button")).not.toBeNull(),
  );
  await act(async () => current.container.querySelector("button")!.click());
  await act(async () => {
    void runtime.threads.switchToNewThread();
  });
  await current.flush(() =>
    expect(current.container.querySelector(".composer-queue")).toBeNull(),
  );
  return { ...current, runtime, release };
}

it.each([
  ["running", "Queued", "Queued\n\nKeep me"],
  ["idle", "Other", "Queued\n\nKeep me"],
])(
  "restores the returned draft in the %s thread even after sending %s",
  async (status, input, expected) => {
    const current = await switchDuringInsert("Queued", status);
    const { runtime } = current;
    try {
      await act(async () => {
        void runtime.threads.switchToThread("remote");
      });
      await current.flush(() =>
        expect(current.chat().currentRemoteId).toBe("remote"),
      );
      await act(async () => {
        runtime.thread.composer.setText(input);
        runtime.thread.composer.send({ steer: false });
        runtime.thread.composer.setText("Keep me");
      });
      await current.flush(() => {
        if (status === "running")
          expect(runtime.thread.composer.getState().queue).toHaveLength(1);
        else
          expect(
            runtime.thread.getState().messages.some((m) => m.role === "user"),
          ).toBe(true);
      });
      await act(async () => current.release());
      expect(runtime.thread.composer.getState().text).toBe(expected);
    } finally {
      await current.close();
    }
  },
);

it("reports failed attachment recovery while the original composer is unmounted", async () => {
  const current = await switchDuringInsert(attachmentReference(file));
  const { runtime } = current;
  try {
    const owner = runtime.threads.getById("remote");
    vi.spyOn(owner.composer, "addAttachment").mockRejectedValueOnce(
      new Error("Cannot recover file"),
    );
    vi.spyOn(runtime.threads, "getById").mockReturnValueOnce(owner);
    await act(async () => current.release());
    expect(current.container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => {
      void runtime.threads.switchToThread("remote");
    });
    await current.flush(() =>
      expect(current.container.querySelector('[role="alert"]')).not.toBeNull(),
    );
    expect(current.chat().queueActions.notice).toBe("queueRecoveryFailed");
    expect(runtime.thread.composer.getState().attachments).toHaveLength(0);
  } finally {
    vi.restoreAllMocks();
    await current.close();
  }
});

it.each(["edit", "insert"])(
  "protects the owning workspace during %s even after switching chats",
  async (action) => {
    let release!: () => void;
    const current = await fixture(
      "existing",
      new Promise((resolve) => {
        release = () => resolve({ steering: [], followUp: ["Queued"] });
      }),
    );
    try {
      const { runtime } = current.chat();
      await act(async () =>
        current.container
          .querySelectorAll("button")
          [action === "edit" ? 1 : 0]!.click(),
      );
      await act(async () => {
        void runtime.threads.switchToNewThread();
      });
      await current.flush(() =>
        expect(current.chat().currentRemoteId).not.toBe("remote"),
      );
      await act(async () => {
        expect(current.chat().canSelectWorkspace("fixture")).toBe(true);
        expect(current.chat().canSelectWorkspace("other")).toBe(false);
      });
      expect(current.chat().notice?.message).toBeTruthy();
      await act(async () => release());
      expect(runtime.threads.getById("remote").composer.getState().text).toBe(
        "Queued",
      );
      expect(current.chat().notice).toBeNull();
      expect(current.chat().canSelectWorkspace("other")).toBe(true);
    } finally {
      await current.close();
    }
  },
);

it("restores a failed insert when the original queue POST completes during insertion", async () => {
  let acknowledge!: () => void;
  let recover!: () => void;
  const current = await fixture(
    "existing",
    new Promise((resolve) => {
      recover = () => resolve({ steering: [], followUp: ["Queued"] });
    }),
    "running",
    new Promise<void>((resolve) => {
      acknowledge = resolve;
    }),
  );
  try {
    const { runtime } = current.chat();
    await act(async () => {
      runtime.thread.composer.setText("Queued");
      runtime.thread.composer.send({ steer: false });
    });
    await current.flush(() =>
      expect(
        current.fetch.mock.calls.some(([url]) =>
          String(url).endsWith("/messages"),
        ),
      ).toBe(true),
    );
    await act(async () => current.container.querySelector("button")!.click());
    await act(async () => acknowledge());
    await act(async () => recover());
    expect(runtime.thread.composer.getState().text).toBe("Queued");
    expect(current.container.querySelector('[role="status"]')).not.toBeNull();
    await act(async () => runtime.thread.composer.setText("Updated draft"));
    expect(current.chat().queueActions.notice).toBeUndefined();
  } finally {
    await current.close();
  }
});

it("attributes an asynchronous 500 send error to its originating thread after switching away", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const threads = [
    { id: "thread-a", status: "idle", title: "Thread A" },
    { id: "thread-b", status: "idle", title: "Thread B" },
  ];
  vi.stubGlobal("localStorage", {
    getItem: () => "thread-a",
    setItem: vi.fn(),
    removeItem: vi.fn(),
  });
  let rejectSend!: () => void;
  const gate = new Promise<void>((resolve) => {
    rejectSend = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/events"))
        return new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener(
                "abort",
                () => controller.close(),
                {
                  once: true,
                },
              );
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      if (url.endsWith("/thread-a/messages")) {
        await gate;
        return Response.json(
          { error: "Pi request failed. Check the Agent service logs." },
          { status: 500 },
        );
      }
      if (url.endsWith("/threads")) return Response.json(threads);
      if (url.endsWith("/models")) return Response.json([]);
      const match = threads.find((thread) => url.endsWith(`/${thread.id}`));
      return Response.json({ metadata: match ?? threads[0], messages: [] });
    }),
  );
  let chat!: ReturnType<typeof useGrimoireChat>;
  function Fixture() {
    chat = useGrimoireChat("fixture", "/fixture");
    return (
      <AssistantRuntimeProvider runtime={chat.runtime}>
        <div />
      </AssistantRuntimeProvider>
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  const flush = async (check: () => void) => {
    await vi.waitFor(async () => {
      await act(async () => {});
      check();
    });
  };
  try {
    await act(async () =>
      root.render(
        <I18nProvider>
          <Fixture />
        </I18nProvider>,
      ),
    );
    await flush(() => expect(chat.currentRemoteId).toBe("thread-a"));
    await act(async () => {
      chat.runtime.thread.composer.setText("Hello A");
      chat.runtime.thread.composer.send({ steer: false });
    });
    await act(async () => {
      void chat.runtime.threads.switchToThread("thread-b");
    });
    await flush(() => expect(chat.currentRemoteId).toBe("thread-b"));
    await act(async () => rejectSend());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(chat.notice).toBeNull();
    await act(async () => {
      void chat.runtime.threads.switchToThread("thread-a");
    });
    await flush(() => expect(chat.currentRemoteId).toBe("thread-a"));
    expect(chat.notice?.details).toContain("500");
    await act(async () => chat.dismissNotice());
    expect(chat.notice).toBeNull();
  } finally {
    rejectSend();
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
