import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { PiService } from "../apps/grimoire-agent/src/sessions/pi-service";
import { piRoutes } from "../apps/grimoire-agent/src/sessions/pi-routes";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { formatSkillReference } from "../packages/grimoire-core/src/skill-commands";

it.each([
  "replacement",
  "disabled",
  "disabled-zh",
  "foreign",
  "same-name-global",
] as const)(
  "rejects a %s Skill reference before native model or tool execution",
  async (change) => {
    const root = mkdtempSync(join(tmpdir(), "grimoire-skill-reference-"));
    const workspace = join(root, "workspace");
    const project = join(workspace, ".agents", "skills", "fixture");
    const global = join(root, "global", "skills", "fixture");
    for (const [path, body] of [
      [project, "Selected project instructions"],
      [global, "Different global instructions"],
    ]) {
      mkdirSync(path!, { recursive: true });
      writeFileSync(
        join(path!, "SKILL.md"),
        `---\nname: fixture\ndescription: Reference fixture\n---\n${body}\n`,
      );
    }
    const service = new PiService(
      new SettingsStore(join(root, "providers.json")),
      {
        workspace,
        dataDir: join(root, "data"),
        systemSkillRoot: join(root, "system-skills"),
        globalSkillRoot: join(root, "global"),
      },
    );
    try {
      const selected = (await service.availableSkills())[0]!;
      expect(selected.filePath).toBe(realpathSync(join(project, "SKILL.md")));
      const supervisor = await service.supervisor();
      const { metadata } = await supervisor.createThread();
      const revoked = vi.fn();
      const onUserMessage = service.extensions.onUserMessage.bind(
        service.extensions,
      );
      vi.spyOn(service.extensions, "onUserMessage").mockImplementation((id) => {
        const undo = onUserMessage(id);
        return () => {
          revoked();
          undo();
        };
      });
      const tools: string[] = [];
      const unsubscribe = supervisor.subscribe(metadata.id, (event) => {
        if (event.type === "tool_execution_start") tools.push(event.toolName);
      });
      try {
        let reference = selected;
        if (change === "replacement") rmSync(project, { recursive: true });
        if (change.startsWith("disabled")) {
          await service.changeIntegrations(() =>
            service.integrations.save({
              ...service.integrations.config(),
              disabledSkills: ["fixture"],
            }),
          );
        }
        if (change === "foreign")
          reference = {
            ...selected,
            filePath: join(root, "unregistered", "SKILL.md"),
          };
        if (change === "same-name-global")
          reference = {
            ...selected,
            filePath: realpathSync(join(global, "SKILL.md")),
          };
        const response = await piRoutes(() => service).request(
          `/threads/${metadata.id}/messages`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Accept-Language": change === "disabled-zh" ? "zh" : "en",
            },
            body: JSON.stringify({
              input: {
                content: `${formatSkillReference(reference)} Inspect orders`,
              },
            }),
          },
        );
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({
          code: "skill_selection_changed",
          error: expect.stringContaining(
            change === "disabled-zh" ? "重新选择" : "Select it again",
          ),
        });
        const saved = await supervisor.getThread(metadata.id);
        expect(
          saved.messages.filter((message) => message.role === "user"),
        ).toHaveLength(0);
        expect(tools).toEqual([]);
        expect(service.getMetrics(metadata.id)).toHaveLength(0);
        expect(revoked).toHaveBeenCalledOnce();
      } finally {
        unsubscribe();
      }
    } finally {
      await service.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
