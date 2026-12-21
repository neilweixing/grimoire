import { SessionIntegrations } from "../integrations/session-integrations.js";
import { observeExtensionNotifications } from "../integrations/extension-notifications.js";
import { guardRetryCompaction } from "./retry-compaction.js";
import { InputSources } from "./input-sources.js";
import { GrimoireThreadSupervisor } from "./thread-supervisor.js";
import {
  SessionMetadataStore,
  type SessionTitleState,
} from "./metadata-store.js";
import { createHostedTools } from "../execution/hosted-tools.js";
import type { BrowserDataContext } from "@grimoire/core";
import { selectProviderModel } from "../providers/provider-catalog.js";
import { mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { defaultPiDataDir } from "../runtime-paths.js";
import {
  DefaultResourceLoader,
  ModelRuntime,
  SettingsManager,
  SessionManager,
  createMcpExtension,
  createCodemodeExtension,
  createToolSearchExtension,
  type ExtensionAPI,
  type ExtensionContext,
  type Skill,
} from "@earendil-works/pi-coding-agent";
import type { AgentEvent } from "@earendil-works/pi-agent-core";
import {
  EMPTY_TODO_STATE,
  configuredModelIds,
  thinkingLevelSchema,
  type TodoState,
} from "@grimoire/core";
import type {
  Conversation,
  PermissionMode,
  RunMetrics,
  ThinkingLevel,
} from "@grimoire/core";
import { SettingsStore } from "../providers/settings.js";
import { loadSystemPrompt } from "../prompts/index.js";
import {
  modelContextWindow,
  modelThinkingLevels,
  providerRuntime,
  toPiMessages,
} from "../providers/agent.js";
import { createDemoStream, demoModel } from "../demo/demo.js";
import {
  AuditLog,
  PermissionPolicy,
  PolicyError,
} from "../execution/permissions.js";
import {
  NativeSandboxExecutor,
  type SandboxExecutor,
} from "../execution/sandbox.js";
import type { BrowserBridge } from "../browser/browser-tools.js";
import { RunMetricsCollector } from "./metrics.js";
import {
  generateQueryTitle,
  provisionalTitle,
  isProvisionalTitle,
} from "./titles.js";
import { SkillCatalog } from "../integrations/skill-catalog.js";
import { IntegrationStore } from "../integrations/integrations.js";
import { AttachmentStore } from "../attachments/attachments.js";
import { attachTodoExtension } from "../todo/extension.js";
import { TodoStore } from "../todo/store.js";
import {
  readGlobalAgentsFile,
  resolveGlobalAgentsFile,
} from "../integrations/global-agents.js";

export type PiServiceOptions = {
  dataDir?: string;
  globalAgentsFile?: string;
  integrationDir?: string;
  workspace?: string;
  globalSkillRoot?: string;
  systemSkillRoot?: string;
  executor?: SandboxExecutor;
  allowFullAccess?: boolean;
  defaultPermissionMode?: () => PermissionMode;
  fullAccessEnvironment?: () => Promise<NodeJS.ProcessEnv>;
  browser?: BrowserBridge;
  clearBrowserData?: (context: BrowserDataContext) => Promise<void>;
  integrations?: IntegrationStore;
  integrationsUpdating?: () => boolean;
  /** Called after a session file or catalog-visible metadata changes. */
  onCatalogChanged?: () => void;
  /** Called when a live thread status changes without a data change. */
  onCatalogStateChanged?: () => void;
  /** Idle host TTL before an app-level sweep may evict it. */
  hostIdleTtlMs?: number;
  /** Called whenever a thread host becomes idle so quotas can be enforced. */
  onHostIdle?: () => void;
  /** Process-wide native host budget enforced by the workspace registry. */
  globalHostLimit?: number;
};

const skillSignature = (skills: readonly Skill[]) =>
  JSON.stringify(
    [...skills]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((skill) => [
        skill.name,
        skill.filePath,
        skill.baseDir,
        skill.description,
        Boolean(skill.disableModelInvocation),
      ]),
  );

const MAX_TITLE_ATTEMPTS = 2;
const TITLE_RETRY_DELAY_MS = 60_000;
const canAttemptTitle = (state: SessionTitleState) =>
  state.attempts < MAX_TITLE_ATTEMPTS &&
  (state.attemptedAt === undefined ||
    Date.now() - state.attemptedAt >= TITLE_RETRY_DELAY_MS);

export class PiService {
  readonly extensionFactories: ((
    pi: ExtensionAPI,
    isCurrent: () => boolean,
  ) => void | Promise<void>)[] = [];
  private readonly inputSources = new InputSources();
  readonly policy: PermissionPolicy;
  readonly workspace: string;
  readonly executor: SandboxExecutor;
  private readonly fullExecutor: SandboxExecutor;
  private readonly agentDir: string;
  private readonly dataDir: string;
  private readonly globalAgentsFile: string;
  private readonly audit: AuditLog;
  readonly integrations: IntegrationStore;
  readonly skills: SkillCatalog;
  readonly attachments: AttachmentStore;
  private readonly sessionIntegrations: SessionIntegrations;
  private updatingIntegrations = false;
  private initialized?: Promise<GrimoireThreadSupervisor>;
  private supervisorInstance?: GrimoireThreadSupervisor;
  private readonly locales = new Map<string, "en" | "zh">();
  /** First user text captured at input time so title generation never polls. */
  private readonly firstQueries = new Map<string, string>();
  private readonly catalogs = new Map<string, Set<string>>();
  private readonly collectors = new Map<string, RunMetricsCollector>();
  private readonly metadata: SessionMetadataStore;
  private readonly todoStore = new TodoStore();
  private readonly imports = new Map<string, Promise<string>>();
  private readonly titleTasks = new Map<string, Promise<string>>();
  private readonly titleWrites = new Map<string, Promise<unknown>>();
  private modelRuntime?: ModelRuntime;
  private authRuntime?: ModelRuntime;
  private closed = false;
  private readonly titleAbort = new AbortController();
  constructor(
    private readonly settings: SettingsStore,
    private readonly options: PiServiceOptions = {},
  ) {
    this.dataDir = resolve(options.dataDir ?? defaultPiDataDir);
    this.globalAgentsFile = options.globalAgentsFile
      ? resolve(options.globalAgentsFile)
      : resolveGlobalAgentsFile(this.dataDir);
    this.agentDir = join(this.dataDir, "agent");
    this.workspace = resolve(
      options.workspace ??
        process.env.GRIMOIRE_WORKSPACE ??
        join(this.dataDir, "workspace"),
    );
    mkdirSync(this.agentDir, { recursive: true, mode: 0o700 });
    this.metadata = new SessionMetadataStore(this.dataDir);
    this.executor =
      options.executor ??
      new NativeSandboxExecutor(
        this.workspace,
        false,
        () => this.skills?.readRoots() ?? [],
        join(this.dataDir, "shell"),
      );
    // Pi and the executor must use the same canonical path (not /var vs /private/var).
    this.workspace = this.executor.root;
    this.attachments = new AttachmentStore(this.dataDir, this.workspace);
    this.fullExecutor = new NativeSandboxExecutor(
      this.workspace,
      true,
      undefined,
      join(this.dataDir, "shell"),
      undefined,
      options.fullAccessEnvironment,
    );
    this.policy = new PermissionPolicy(
      options.allowFullAccess ??
        process.env.GRIMOIRE_ALLOW_FULL_ACCESS === "true",
      join(this.dataDir, "permissions.json"),
    );
    this.audit = new AuditLog(join(this.dataDir, "audit.jsonl"));
    this.integrations =
      options.integrations ??
      new IntegrationStore(
        this.workspace,
        options.integrationDir ?? this.agentDir,
        options.globalSkillRoot,
        options.systemSkillRoot,
      );
    this.skills = new SkillCatalog(this.integrations, this.workspace);
    this.sessionIntegrations = new SessionIntegrations(
      this.integrations,
      this.workspace,
      this.policy,
      this.audit,
    );
  }
  execution(threadId?: string) {
    const mode = threadId
      ? this.policy.mode(threadId)
      : this.defaultPermissionMode();
    const executor = this.executorFor(mode);
    return {
      mode,
      workspace: this.workspace,
      executor: executor.kind,
      shellAvailable: executor.shellAvailable(),
      fullAccessAvailable: this.policy.allowFullAccess,
    };
  }
  private defaultPermissionMode(): PermissionMode {
    const mode = this.options.defaultPermissionMode?.() ?? "workspace";
    return mode === "full" && !this.policy.allowFullAccess ? "workspace" : mode;
  }
  private executorFor = (mode: PermissionMode) =>
    mode === "full" ? this.fullExecutor : this.executor;
  private tools() {
    return createHostedTools({
      workspace: this.workspace,
      skills: this.skills,
      policy: this.policy,
      executorFor: this.executorFor,
      audit: this.audit,
      browser: this.options.browser,
    });
  }
  /** Expose an already-built supervisor without triggering initialization. */
  /** Synchronous handle for merging live state into catalog reads. */
  initializedSupervisor() {
    return this.supervisorInstance;
  }
  async supervisor(): Promise<GrimoireThreadSupervisor> {
    if (this.closed) throw new PolicyError("The project has been closed.");
    this.initialized ??= this.initialize().then(
      (supervisor) => {
        this.supervisorInstance = supervisor;
        return supervisor;
      },
      (error) => {
        this.initialized = undefined;
        throw error;
      },
    );
    return this.initialized;
  }
  async availableSkills() {
    const { snapshot } = await this.skills.scan();
    return snapshot
      .filter((skill) => skill.enabled)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async integrationSnapshot() {
    await this.skills.scan();
    const runtime = this.sessionIntegrations.snapshot();
    const globalAgents = readGlobalAgentsFile(this.globalAgentsFile);
    return {
      ...runtime,
      config: this.integrations.config(),
      skills: this.skills.skillSnapshot(),
      diagnostics: [
        ...(globalAgents.issue ? [globalAgents.issue] : []),
        // Session integrations tag their own origin: builtin plugin extension
        // load failures as "plugins" and MCP registration failures as "mcp";
        // other extension errors stay untagged and show on both tabs.
        ...runtime.diagnostics,
        ...this.skills
          .issues()
          .map((issue) => ({ ...issue, source: "skills" as const })),
        ...this.integrations.plugins
          .diagnostics()
          .map((issue) => ({ ...issue, source: "plugins" as const })),
      ],
      plugins: this.integrations.plugins.snapshot(),
    };
  }
  integrationBusy() {
    return this.sessionIntegrations.busy();
  }
  private async reloadIntegrationRuntimes() {
    await this.sessionIntegrations.reloadIdle(async (id) =>
      (await this.supervisor()).reloadThread(id),
    );
    this.syncProviders();
  }
  async prepareIntegrations(threadId?: string, valid = () => true) {
    if (!valid()) return;
    if (this.updatingIntegrations || this.options.integrationsUpdating?.())
      throw new PolicyError(
        "Project integrations are being updated. Please retry shortly.",
      );
    if (threadId) {
      const runtime = this.sessionIntegrations.runtime(threadId);
      if (runtime?.idle()) {
        const selected = await this.skills.scan();
        if (!valid() || this.sessionIntegrations.runtime(threadId) !== runtime)
          return;
        const globalAgents = readGlobalAgentsFile(this.globalAgentsFile);
        if (
          runtime.skills() !== skillSignature(selected.skills) ||
          runtime.agents() !== globalAgents.signature
        )
          this.sessionIntegrations.markForReload(threadId);
      }
    }
    if (
      threadId &&
      this.sessionIntegrations.needsReload(threadId) &&
      this.sessionIntegrations.runtime(threadId)?.idle()
    ) {
      await (await this.supervisor()).reloadThread(threadId);
      if (!valid()) return;
      this.syncProviders();
    }
    if (threadId && valid()) await this.refreshThreadModel(threadId, valid);
  }
  private async refreshThreadModel(threadId: string, valid = () => true) {
    const supervisor = await this.supervisor();
    if (!valid()) return;
    this.syncProviders();
    const runtime = this.sessionIntegrations.runtime(threadId);
    if (!runtime?.idle()) return;
    const current = runtime.model();
    if (!current) return;
    const latest = this.modelRuntime?.getModel(current.provider, current.id);
    if (!latest || JSON.stringify(current) === JSON.stringify(latest)) return;
    const previous = thinkingLevelSchema.safeParse(
      (await supervisor.getThread(threadId)).metadata.config?.thinkingLevel,
    );
    if (!valid() || this.sessionIntegrations.runtime(threadId) !== runtime)
      return;
    await supervisor.setModel(
      threadId,
      {
        provider: current.provider,
        modelId: current.id,
      },
      valid,
    );
    // Native Pi clamps the existing effort only when the updated model requires it.
    if (previous.success && valid())
      await supervisor.setThinkingLevel(threadId, previous.data);
  }
  async changeIntegrations(action: () => Promise<void> | void) {
    if (this.updatingIntegrations)
      throw new PolicyError("An integration update is already in progress.");
    this.updatingIntegrations = true;
    try {
      await action();
      await this.reloadIntegrationRuntimes();
      return await this.integrationSnapshot();
    } finally {
      this.updatingIntegrations = false;
    }
  }
  private async initialize() {
    this.authRuntime = await this.settings.auth.runtime();
    this.modelRuntime = await ModelRuntime.create({
      modelsPath: null,
      authPath: join(this.agentDir, "auth.json"),
      refreshOnCreate: false,
    });
    this.modelRuntime.registerProvider("demo", {
      api: demoModel.api,
      baseUrl: demoModel.baseUrl,
      apiKey: "demo",
      models: [demoModel],
      streamSimple: (model, context, options) =>
        createDemoStream(
          JSON.stringify(
            context.messages.filter((message) => message.role === "system"),
          ).includes("Respond in English")
            ? "en"
            : "zh",
        )(model, context, options),
    });
    this.syncProviders();
    const extension = (
      pi: ExtensionAPI,
      getSkills: () => Skill[],
      getAgents: () => string,
      isCurrent: () => boolean,
    ) => {
      this.inputSources.attach(pi, isCurrent, getSkills, (id) =>
        this.locales.get(id),
      );
      this.sessionIntegrations.attach(
        pi,
        () => skillSignature(getSkills()),
        getAgents,
        [...this.tools().map((tool) => tool.name)],
        isCurrent,
      );
      pi.on("before_agent_start", (event, ctx) => {
        if (!isCurrent()) {
          ctx.abort();
          return;
        }
        supervisor.abortIfCancelled(ctx.sessionManager.getSessionId(), () =>
          ctx.abort(),
        );
        return {
          systemPrompt: loadSystemPrompt({
            scene: "response",
            basePrompt: event.systemPrompt,
            locale: this.locales.get(ctx.sessionManager.getSessionId()) ?? "zh",
          }),
        };
      });
      pi.on("agent_start", (_event, ctx) => {
        if (!isCurrent()) return;
        const id = ctx.sessionManager.getSessionId();
        const provider = this.providerFor(ctx.model?.provider, ctx.model?.id);
        this.collectors.set(
          id,
          new RunMetricsCollector(
            ctx.model?.id ?? demoModel.id,
            ctx.model?.provider ?? "demo",
            modelContextWindow(provider),
          ),
        );
      });
      pi.on("provider_stream_event", (event, ctx) => {
        if (!isCurrent()) return;
        this.collectors
          .get(ctx.sessionManager.getSessionId())
          ?.observeProviderEvent(event.data);
      });
      const observe = (event: AgentEvent, ctx: ExtensionContext) => {
        if (!isCurrent()) return;
        const collector = this.collectors.get(
          ctx.sessionManager.getSessionId(),
        );
        if (!collector) return;
        if (
          (event.type === "message_start" || event.type === "message_end") &&
          event.message.role === "assistant"
        ) {
          const provider = this.providerFor(
            event.message.provider,
            event.message.model,
          );
          collector.setModel(
            event.message.model,
            event.message.provider,
            modelContextWindow(provider),
          );
        }
        collector.observe(event);
      };
      pi.on("turn_start", (event, ctx) => observe(event, ctx));
      pi.on("message_start", (event, ctx) => observe(event, ctx));
      pi.on("message_end", (event, ctx) => observe(event, ctx));
      pi.on("tool_execution_start", (event, ctx) => observe(event, ctx));
      pi.on("agent_end", (_event, ctx) => {
        if (!isCurrent()) return;
        const id = ctx.sessionManager.getSessionId();
        const collector = this.collectors.get(id);
        if (!collector) return;
        this.collectors.delete(id);
        this.metadata.appendRun(id, collector.snapshot());
      });
    };
    const supervisor = new GrimoireThreadSupervisor(
      {
        workspacePath: this.workspace,
        agentDir: this.agentDir,
        modelRuntime: this.modelRuntime,
        configureSession: async (
          { cwd, signal },
          isHostCurrent = () => true,
        ) => {
          const isCurrent = () => isHostCurrent() && !signal?.aborted;
          const provider = this.settings.active();
          const settingsManager = SettingsManager.inMemory({
            ...this.integrations.nativeSettings.getGlobalSettings(),
            packages: [],
            extensions: [],
            defaultProvider: provider?.id ?? "demo",
            defaultModel: provider?.model ?? demoModel.id,
            defaultThinkingLevel: "off",
            cacheWarming: "off",
            enableSkillCommands: true,
          });
          let loadedAgentsSignature = "missing";
          const resourceLoader: DefaultResourceLoader =
            new DefaultResourceLoader({
              cwd,
              agentDir: this.integrations.agentDir,
              additionalSkillPaths: [
                join(this.workspace, ".agents", "skills"),
                this.integrations.systemSkillRoot,
              ].filter(existsSync),
              settingsManager,
              noExtensions: true,
              additionalExtensionPaths: this.integrations.plugins.paths(),
              noSkills: false,
              noPromptTemplates: true,
              noThemes: true,
              noContextFiles: true,
              agentsFilesOverride: () => {
                const globalAgents = readGlobalAgentsFile(
                  this.globalAgentsFile,
                );
                loadedAgentsSignature = globalAgents.signature;
                return {
                  agentsFiles:
                    globalAgents.content === undefined
                      ? []
                      : [
                          {
                            path: globalAgents.path,
                            content: globalAgents.content,
                          },
                        ],
                };
              },
              packageCommandOutput: "capture",
              extensionsOverride: (base) => {
                if (isCurrent())
                  this.sessionIntegrations.setResourceIssues(
                    base.errors.map((issue) => ({
                      path: issue.path,
                      message: issue.error,
                    })),
                  );
                return observeExtensionNotifications(
                  base,
                  (id, message, type) =>
                    isCurrent() &&
                    this.sessionIntegrations.notify(id, message, type),
                );
              },
              skillsOverride: (base) => this.skills.selectSkills(base),
              extensionFactories: [
                guardRetryCompaction,
                ...this.extensionFactories.map(
                  (factory) => (pi: ExtensionAPI) => factory(pi, isCurrent),
                ),
                createCodemodeExtension({ mode: "on" }),
                createToolSearchExtension(),
                createMcpExtension({
                  loadConfig: () => ({
                    servers: [],
                    errors: [],
                    autoEnableCodemode:
                      this.integrations.config().mcp.autoEnableCodemode,
                  }),
                }),
                {
                  name: "grimoire-todo",
                  factory: (pi) =>
                    attachTodoExtension(pi, this.todoStore, isCurrent),
                },
                (pi) =>
                  extension(
                    pi,
                    () => resourceLoader.getSkills().skills,
                    () => loadedAgentsSignature,
                    isCurrent,
                  ),
              ],
              systemPrompt: loadSystemPrompt({ scene: "agent" }),
            });
          const reload = resourceLoader.reload.bind(resourceLoader);
          resourceLoader.reload = async (options) => {
            await this.integrations.nativeSettings.reload();
            settingsManager.setPackages([]);
            await settingsManager.flush();
            await reload(options);
          };
          await resourceLoader.reload();
          const tools = this.tools();
          return {
            settingsManager,
            resourceLoader,
            tools: tools.map((tool) => `+${tool.name}`),
            excludeTools:
              process.platform === "win32"
                ? ["grep", "find", "bash"]
                : ["grep", "find", "powershell"],
            customTools: tools,
            thinkingLevel: "off",
          };
        },
      },
      this.inputSources,
      this.sessionIntegrations.controlCommand,
      (id, checkpoint = true) => {
        if (checkpoint) this.sessionIntegrations.checkpoint(id);
        this.sessionIntegrations.detach(id);
        this.inputSources.detach(id);
        this.collectors.delete(id);
      },
      (id) => {
        const mode = this.defaultPermissionMode();
        // The saved default authorizes new chats without another confirmation.
        this.policy.setMode(id, mode, mode === "full");
      },
      () => this.options.onCatalogChanged?.(),
      () => this.options.onCatalogStateChanged?.(),
      {
        ...(this.options.hostIdleTtlMs !== undefined
          ? { hostIdleTtlMs: this.options.hostIdleTtlMs }
          : {}),
        ...(this.options.onHostIdle
          ? { onHostIdle: this.options.onHostIdle }
          : {}),
      },
    );
    return supervisor;
  }
  private providerFor(providerId?: string, model?: string) {
    const provider = providerId ? this.settings.get(providerId) : undefined;
    return provider
      ? selectProviderModel(provider, model ?? provider.model)
      : undefined;
  }
  syncProviders() {
    if (!this.modelRuntime) return;
    const providers = this.settings.publicSettings().providers;
    for (const id of this.catalogs.keys())
      if (!providers.some((provider) => provider.id === id)) {
        this.modelRuntime.unregisterProvider(id);
        this.catalogs.delete(id);
      }
    for (const entry of providers) {
      const provider = this.settings.get(entry.id)!;
      const ids = new Set(configuredModelIds(provider));
      this.catalogs.set(entry.id, ids);
      const models = [...ids].map((id) => {
        const selected = selectProviderModel(provider, id);
        const { model } = providerRuntime(
          selected,
          "zh",
          "off",
          undefined,
          this.authRuntime,
        );
        return {
          ...model,
          reasoning: modelThinkingLevels(selected).some(
            (level) => level !== "off",
          ),
          contextWindow: modelContextWindow(selected) ?? model.contextWindow,
        };
      });
      const { model, streamFn } = providerRuntime(
        provider,
        "zh",
        "off",
        undefined,
        this.authRuntime,
      );
      this.modelRuntime.registerProvider(provider.id, {
        api: model.api,
        baseUrl: model.baseUrl,
        apiKey: provider.apiKey || "local",
        models,
        streamSimple: streamFn,
      });
    }
  }
  async setModel(threadId: string, providerId: string, modelId: string) {
    if (providerId !== "demo" && !this.settings.has(providerId))
      throw new PolicyError("Provider not found.");
    const provider = this.settings.get(providerId);
    if (provider && !configuredModelIds(provider).includes(modelId))
      throw new PolicyError("Model is not configured for this provider.");
    const supervisor = await this.supervisor();
    this.syncProviders();
    await supervisor.setModel(threadId, { provider: providerId, modelId });
  }
  async setThinking(threadId: string, level: ThinkingLevel) {
    const supervisor = await this.supervisor();
    const snapshot = await supervisor.getThread(threadId);
    const provider = this.providerFor(
      snapshot.metadata.config?.provider,
      snapshot.metadata.config?.modelId,
    );
    if (!modelThinkingLevels(provider).includes(level))
      throw new PolicyError(
        "This reasoning effort is not supported by the adapter/model.",
      );
    // Rebind the latest capabilities before Pi clamps the requested level.
    this.syncProviders();
    const current = this.sessionIntegrations.runtime(threadId)?.model();
    const latest =
      provider && this.modelRuntime?.getModel(provider.id, provider.model);
    // Re-selecting an unchanged model emits a transcript snapshot, which drops
    // the client's in-flight text. Native thinking events update only metadata.
    if (provider && JSON.stringify(current) !== JSON.stringify(latest))
      await supervisor.setModel(threadId, {
        provider: provider.id,
        modelId: provider.model,
      });
    await supervisor.setThinkingLevel(threadId, level);
  }
  thinkingLevels(providerId: string, modelId: string) {
    if (providerId !== "demo" && !this.settings.has(providerId))
      throw new PolicyError("Provider not found.");
    return modelThinkingLevels(this.providerFor(providerId, modelId));
  }
  /** Remember the first user input text for title generation without polling. */
  rememberFirstInput(threadId: string, content: string) {
    const text = content.trim();
    if (!text || this.firstQueries.has(threadId)) return;
    this.firstQueries.set(threadId, content);
  }
  firstInput(threadId: string) {
    return this.firstQueries.get(threadId);
  }
  locale(threadId: string, locale: string | undefined) {
    this.locales.set(threadId, locale?.startsWith("en") ? "en" : "zh");
  }
  getMetrics(id: string): RunMetrics[] {
    const saved = this.metadata.runs(id);
    const running = this.collectors.get(id);
    return running ? [...saved, running.snapshot()] : saved;
  }
  metricsModel(providerId?: string, modelId?: string) {
    return {
      providerId: providerId ?? null,
      modelId: modelId ?? null,
      contextWindow: modelContextWindow(this.providerFor(providerId, modelId)),
    };
  }
  async getTodos(id: string): Promise<TodoState> {
    const supervisor = await this.supervisor();
    const snapshot = await supervisor.getThread(id);
    const live = this.todoStore.getIfPresent(id);
    if (live) return live;
    if (snapshot.metadata.sessionFile)
      return this.todoStore.readFromSessionFile(snapshot.metadata.sessionFile);
    return { tasks: [], nextId: EMPTY_TODO_STATE.nextId };
  }
  async importConversation(conversation: Conversation): Promise<string> {
    const existing = this.imports.get(conversation.id);
    if (existing) return existing;
    const task = (async () => {
      const imported = this.metadata.importedId(conversation.id);
      if (imported !== undefined) return imported;
      const manager = SessionManager.create(
        this.workspace,
        join(
          this.agentDir,
          "sessions",
          `--${this.workspace.replace(/^\//, "").replace(/[\\/:]/g, "-")}--`,
        ),
      );
      for (const message of toPiMessages(conversation.messages, demoModel)) {
        if (
          message.role === "user" ||
          message.role === "assistant" ||
          message.role === "toolResult"
        )
          manager.appendMessage(message);
      }
      manager.appendSessionInfo(conversation.title || "Imported chat");
      const id = manager.getSessionId();
      this.metadata.recordImport(conversation.id, id);
      this.options.onCatalogChanged?.();
      return id;
    })();
    this.imports.set(conversation.id, task);
    try {
      return await task;
    } catch (error) {
      this.imports.delete(conversation.id);
      throw error;
    }
  }
  private async writeTitle<T>(
    id: string,
    action: () => Promise<T>,
  ): Promise<T> {
    const previous = this.titleWrites.get(id) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(action);
    this.titleWrites.set(id, task);
    try {
      return await task;
    } finally {
      if (this.titleWrites.get(id) === task) this.titleWrites.delete(id);
    }
  }
  private titleState(
    id: string,
    title: string,
    query: string,
  ): SessionTitleState {
    const saved = this.metadata.titleState(id);
    if (saved?.title === title) return saved;
    // Infer ownership only for legacy sessions or changes outside the title API.
    return {
      ...saved,
      title,
      source: saved || !isProvisionalTitle(title, query) ? "custom" : "default",
      revision: (saved?.revision ?? -1) + 1,
      attempts: saved?.attempts ?? 0,
    };
  }
  async renameThread(id: string, title: string) {
    return this.writeTitle(id, async () => {
      const supervisor = await this.supervisor();
      await supervisor.getThread(id);
      const previous = this.metadata.titleState(id);
      this.metadata.recordTitle(id, {
        ...previous,
        title,
        source: "custom",
        revision: (previous?.revision ?? 0) + 1,
        attempts: previous?.attempts ?? 0,
      });
      await supervisor.renameThread(id, title);
      this.options.onCatalogChanged?.();
    });
  }
  async generateTitle(id: string): Promise<string | null> {
    const supervisor = await this.supervisor();
    const snapshot = await supervisor.getThread(id);
    const first = snapshot.messages.find((message) => message.role === "user");
    const content = first && "content" in first ? first.content : undefined;
    const fromMessages =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .join(" ")
          : "";
    const query = fromMessages || this.firstQueries.get(id) || "";
    if (!query) {
      // No input has been captured yet (for example a title request racing a
      // brand-new send). Wait briefly for the captured input rather than
      // re-reading the transcript in a fixed poll loop.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const retry = await supervisor.getThread(id);
      const retryFirst = retry.messages.find(
        (message) => message.role === "user",
      );
      const retryContent =
        retryFirst && "content" in retryFirst ? retryFirst.content : undefined;
      const retryText =
        typeof retryContent === "string"
          ? retryContent
          : Array.isArray(retryContent)
            ? retryContent
                .filter((part) => part.type === "text")
                .map((part) => part.text)
                .join(" ")
            : "";
      if (!retryText) return null;
      return this.generateTitleFromQuery(id, retry, retryText);
    }
    return this.generateTitleFromQuery(id, snapshot, query);
  }
  private async generateTitleFromQuery(
    id: string,
    snapshot: Awaited<ReturnType<GrimoireThreadSupervisor["getThread"]>>,
    query: string,
  ): Promise<string | null> {
    const supervisor = await this.supervisor();
    const fallback = provisionalTitle(query);
    const pending = this.titleTasks.get(id);
    if (pending) return pending;
    const state = this.titleState(
      id,
      snapshot.metadata.title || fallback,
      query,
    );
    if (state.source !== "default" || !canAttemptTitle(state))
      return state.title;
    const task = (async () => {
      const attempt = await this.writeTitle(id, async () => {
        const current = await supervisor.getThread(id);
        const state = this.titleState(
          id,
          current.metadata.title || fallback,
          query,
        );
        this.metadata.recordTitle(id, state);
        if (
          this.closed ||
          state.source !== "default" ||
          !canAttemptTitle(state)
        )
          return { state, start: false };
        const next = {
          ...state,
          attempts: state.attempts + 1,
          attemptedAt: Date.now(),
        };
        this.metadata.recordTitle(id, next);
        return { state: next, start: true };
      });
      if (!attempt.start) return attempt.state.title;
      const result = await generateQueryTitle(
        this.providerFor(
          snapshot.metadata.config?.provider,
          snapshot.metadata.config?.modelId,
        ),
        query,
        this.titleAbort.signal,
        this.authRuntime,
      );
      if (this.closed) return fallback;
      try {
        return await this.writeTitle(id, async () => {
          const current = await supervisor.getThread(id);
          const state = this.titleState(
            id,
            current.metadata.title || fallback,
            query,
          );
          const { title, ...lastAttempt } = result;
          if (
            state.source !== "default" ||
            state.revision !== attempt.state.revision ||
            state.title !== attempt.state.title ||
            result.outcome !== "generated"
          ) {
            this.metadata.recordTitle(id, { ...state, lastAttempt });
            return state.title;
          }
          await supervisor.renameThread(id, title);
          this.metadata.recordTitle(id, {
            ...state,
            title,
            source: "generated",
            revision: state.revision + 1,
            lastAttempt,
          });
          return title;
        });
      } catch {
        // A deleted chat must not be recreated by a late title response.
        return fallback;
      }
    })();
    this.titleTasks.set(id, task);
    try {
      return await task;
    } finally {
      this.titleTasks.delete(id);
    }
  }
  async deleteThread(id: string) {
    const client = await this.supervisor();
    await client.getThread(id);
    await client.cancelRun(id);
    await this.options.clearBrowserData?.({
      workspace: this.workspace,
      threadId: id,
    });
    await this.writeTitle(id, async () => {
      await client.deleteThread(id);
      this.forgetThread(id);
    });
  }
  forgetThread(id: string) {
    this.policy.forget(id);
    this.locales.delete(id);
    this.firstQueries.delete(id);
    this.metadata.forget(id);
    this.todoStore.delete(id);
  }
  async dispose() {
    if (this.closed) return;
    this.closed = true;
    this.titleAbort.abort();
    if (!this.initialized) return;
    const supervisor = await this.initialized;
    for (const thread of await supervisor.listThreads({
      includeArchived: true,
    }))
      await supervisor.cancelRun(thread.id);
    await supervisor.dispose();
  }
}
