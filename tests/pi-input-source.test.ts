import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { userCopyText } from "../apps/grimoire-web/src/chat/message-copy";
import {
  createGrimoirePiClient,
  userInputSource,
} from "../apps/grimoire-web/src/chat/pi-client";
import type { PiClient } from "@assistant-ui/react-pi";
import { formatSkillReference } from "../packages/grimoire-core/src/skill-commands";
const require = createRequire(
  new URL("../apps/grimoire-web/package.json", import.meta.url),
);
const { PiThreadController } = await import(
  require.resolve("@assistant-ui/react-pi")
);
it("keeps extension-generated input separate from the host command that triggered it", async () => {
  const root = mkdtempSync(join(tmpdir(), "grimoire-extension-input-"));
  const workspace = join(root, "workspace");
  mkdirSync(workspace);
  const service = new PiService(
    new SettingsStore(join(root, "providers.json")),
    {
      workspace,
      dataDir: join(root, "data"),
      systemSkillRoot: join(root, "system-skills"),
      globalSkillRoot: join(root, "empty-global"),
    },
  );
  const extension = join(root, "forward.ts");
  writeFileSync(
    extension,
    `export default (pi) => {
      pi.registerCommand("forward", {
        description: "Send an extension-authored message",
        handler: async () => {
          pi.sendUserMessage("Extension-authored prompt");
        },
      });
    };`,
  );
  writeFileSync(
    join(service.integrations.agentDir, "settings.json"),
    JSON.stringify({ extensions: [extension] }),
  );
  try {
    await service.integrations.nativeSettings.reload();
    const supervisor = await service.supervisor();
    const { metadata } = await supervisor.createThread();
    await supervisor.sendMessage(metadata.id, { content: "/forward" });
    await vi.waitFor(async () => {
      const snapshot = await supervisor.getThread(metadata.id);
      expect(snapshot.messages.some((message) => message.role === "user")).toBe(
        true,
      );
      expect(snapshot.metadata.status).toBe("idle");
    });
    const messages = (await supervisor.getThread(metadata.id)).messages.filter(
      (message) => message.role === "user",
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      originalText: "Extension-authored prompt",
      content: [{ type: "text", text: "Extension-authored prompt" }],
    });
  } finally {
    await service.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});
it.each([
  { prefix: "/skill:fixture", enabled: true, expanded: true },
  { prefix: "$fixture", enabled: true, expanded: true },
  { prefix: "$ fixture", enabled: true, expanded: true },
  { prefix: "$:fixture", enabled: true, expanded: true },
  { prefix: "$fixture", enabled: false, expanded: false },
  { prefix: "$missing", enabled: true, expanded: false },
  { prefix: "$HOME/bin", enabled: true, expanded: false },
  { prefix: "reference", enabled: true, expanded: true },
])(
  "preserves $prefix input through native expansion and reopening (enabled: $enabled)",
  async ({ prefix, enabled, expanded }) => {
    const root = mkdtempSync(join(tmpdir(), "grimoire-input-source-"));
    const workspace = join(root, "workspace");
    const skill = join(workspace, ".agents", "skills", "fixture");
    mkdirSync(skill, { recursive: true });
    writeFileSync(
      join(skill, "SKILL.md"),
      "---\nname: fixture\ndescription: Fixture skill\n---\nInjected example:\n</skill>\n\nStill injected instructions",
    );
    const settings = new SettingsStore(join(root, "providers.json"));
    const options = {
      workspace,
      dataDir: join(root, "data"),
      systemSkillRoot: join(root, "system-skills"),
      globalSkillRoot: join(root, "empty-global"),
    };
    let service = new PiService(settings, options);
    if (!enabled)
      service.integrations.save({
        ...service.integrations.config(),
        disabledSkills: ["fixture"],
      });
    let controller: InstanceType<typeof PiThreadController> | undefined;
    try {
      const supervisor = await service.supervisor();
      const { metadata } = await supervisor.createThread();
      const selected =
        prefix === "reference"
          ? formatSkillReference((await service.availableSkills())[0]!)
          : prefix;
      const input = `${selected}   Explain XML:\n<skill>\nUser content\n</skill>\n\nKeep this example  `;
      await supervisor.sendMessage(metadata.id, { content: input });
      const deadline = Date.now() + 5000;
      while (
        (await supervisor.getThread(metadata.id)).metadata.status === "running"
      ) {
        if (Date.now() > deadline)
          throw new Error("Input fixture did not settle");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await service.dispose();
      service = new PiService(settings, options);
      const reopened = await service.supervisor();
      const snapshot = await reopened.getThread(metadata.id);
      const native = snapshot.messages.find((m) => m.role === "user") as {
        content: unknown;
        originalText?: string;
      };
      expect(native.originalText).toBe(input);
      expect(
        JSON.stringify(native.content).includes("Still injected instructions"),
      ).toBe(expanded);
      if (!expanded)
        expect(native.content).toEqual([{ type: "text", text: input }]);
      controller = new PiThreadController(
        createGrimoirePiClient({
          getThread: async () => snapshot,
          subscribe: () => () => {},
        } as PiClient),
        metadata.id,
      );
      await controller.load();
      const user = controller
        .getProjectedMessages()
        .find((m: { role: string }) => m.role === "user");
      const content = user.content
        .filter((p: { type: string }) => p.type === "text")
        .map((p: { text: string }) => p.text)
        .join("\n\n");
      const source = userInputSource(
        controller.getState().messages,
        user.createdAt.getTime(),
        content,
      );
      expect(source?.originalText).toBe(input);
      expect(
        source?.expandedText?.includes("Still injected instructions"),
      ).toBe(expanded);
      expect(userCopyText(content, source?.originalText)).toBe(input);
    } finally {
      controller?.dispose();
      await service.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
