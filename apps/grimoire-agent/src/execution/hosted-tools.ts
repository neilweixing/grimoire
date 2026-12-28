import { access, lstat, readdir } from "node:fs/promises";
import { Type } from "typebox";
import { askUserTool } from "./ask-user.js";
import {
  createReadToolDefinition,
  createWriteToolDefinition,
  createEditToolDefinition,
  createBashToolDefinition,
  createPowerShellToolDefinition,
  createLsToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { PermissionMode } from "@grimoire/core";
import { inspectDatasetTool } from "../demo/tools.js";
import {
  createBrowserTools,
  type BrowserBridge,
} from "../browser/browser-tools.js";
import {
  AuditLog,
  executionContext,
  PermissionPolicy,
  PolicyError,
  protectTool,
  type HostedTool,
} from "./permissions.js";
import {
  createGuardedFindTool,
  createGuardedGrepTool,
} from "./search-operations.js";
import type { SandboxExecutor } from "./sandbox.js";
import { ToolExecutionGate } from "./tool-execution-gate.js";
import type { SkillCatalog } from "../integrations/skill-catalog.js";

type HostedToolsOptions = {
  workspace: string;
  skills: SkillCatalog;
  policy: PermissionPolicy;
  executorFor: (mode: PermissionMode) => SandboxExecutor;
  audit: AuditLog;
  browser?: BrowserBridge;
  gate?: ToolExecutionGate;
};

export function createHostedTools({
  workspace,
  skills,
  policy,
  executorFor,
  audit,
  browser,
  gate,
}: HostedToolsOptions): HostedTool[] {
  const executionGate = gate ?? new ToolExecutionGate();
  const current = () => {
    const executor = executionContext.getStore();
    if (!executor)
      throw new PolicyError(
        "Tool execution is missing its permission context.",
      );
    return executor;
  };
  const definitions: HostedTool[] = [
    askUserTool,
    createReadToolDefinition(workspace, {
      autoResizeImages: false,
      operations: {
        readFile: async (path) =>
          (await skills.readSkill(path)) ?? current().readFile(path),
        access: async (path) => {
          const skill = await skills.skillPath(path);
          return skill ? access(skill) : current().access(path);
        },
      },
    }),
    createWriteToolDefinition(workspace, {
      operations: {
        writeFile: (path, content) => current().writeFile(path, content),
        mkdir: (path) => current().mkdir(path),
      },
    }),
    createEditToolDefinition(workspace, {
      operations: {
        readFile: (path) => current().readFile(path),
        writeFile: (path, content) => current().writeFile(path, content),
        access: (path) => current().access(path),
      },
    }),
    createLsToolDefinition(workspace, {
      operations: {
        exists: async (path) => {
          try {
            const skill = await skills.skillPath(path);
            if (skill) await access(skill);
            else await current().access(path);
            return true;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT")
              return false;
            throw error;
          }
        },
        stat: async (path) => {
          const skill = await skills.skillPath(path);
          return skill ? lstat(skill) : current().stat(path);
        },
        readdir: async (path) => {
          const skill = await skills.skillPath(path);
          return skill ? readdir(skill) : current().readdir(path);
        },
      },
    }),
    createGuardedFindTool(
      workspace,
      async (path) =>
        (await skills.skillPath(path)) ?? current().checkPath(path),
      async (path) => {
        try {
          const skill = await skills.skillPath(path);
          if (skill) await access(skill);
          else await current().access(path);
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
          throw error;
        }
      },
    ),
    createGuardedGrepTool(
      workspace,
      async (path) =>
        (await skills.skillPath(path)) ?? current().checkPath(path),
    ),
    (process.platform === "win32"
      ? createPowerShellToolDefinition
      : createBashToolDefinition)(workspace, {
      exposeSessionEnvironment: false,
      operations: {
        exec: (command, cwd, options) => current().exec(command, cwd, options),
      },
    }),
    {
      name: inspectDatasetTool.name,
      label: inspectDatasetTool.label,
      description: inspectDatasetTool.description,
      parameters: Type.Object({ dataset: Type.String() }),
      execute: (id, args) =>
        inspectDatasetTool.execute(id, args as { dataset: string }),
    },
  ];
  if (browser) definitions.push(...createBrowserTools(browser, workspace));
  for (const tool of definitions) {
    if (!["bash", "powershell"].includes(tool.name)) continue;
    tool.description +=
      " Commands run in an OS sandbox. In read-only mode commands cannot change project files. In Ask for approval mode, networking is allowed without approval or networkDomains. Use writePaths to request writes outside the project. Approval applies only to this call.";
    tool.parameters = Type.Object({
      ...(tool.parameters as { properties: Record<string, any> }).properties,
      networkDomains: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Optional network destinations for this command, such as registry.npmjs.org or *.github.com. Networking requires no approval in Ask for approval or Full access modes; read-only mode blocks command networking.",
        }),
      ),
      writePaths: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Additional paths outside the project this command must write. Requires approval.",
        }),
      ),
    });
  }
  return definitions.map((tool) =>
    protectTool(
      tool,
      policy,
      executorFor,
      audit,
      (path) => skills.skillPath(path),
      executionGate,
    ),
  );
}
