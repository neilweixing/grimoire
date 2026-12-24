import { z } from "zod";

export const browserDataContextSchema = z
  .object({
    workspace: z.string().min(1).max(4096),
    threadId: z.string().min(1).max(200).optional(),
    threadIds: z.array(z.string().min(1).max(200)).optional(),
  })
  .strict();
export type BrowserDataContext = z.infer<typeof browserDataContextSchema>;

export type DesktopUpdateState = {
  currentVersion: string;
  availableVersion: string | null;
  releaseNotes: string;
  phase:
    | "idle"
    | "checking"
    | "available"
    | "up-to-date"
    | "downloading"
    | "downloaded"
    | "error"
    | "installing";
  percent: number;
  capability:
    | "automatic"
    | "development"
    | "macos-unsigned"
    | "macos-local"
    | "windows-msi"
    | "unsupported";
  error: "failed" | "not-published" | null;
};
export type DesktopUpdateCommand = {
  action:
    "state" | "check" | "download" | "quit" | "open-installer" | "releases";
};
export type DesktopUpdateBridge = {
  command(command: DesktopUpdateCommand): Promise<DesktopUpdateState>;
  onCheck(listener: () => void): () => void;
  onState(listener: (state: DesktopUpdateState) => void): () => void;
};
export type BrowserLayout = {
  open: boolean;
  tabs: string[];
  activeTabId: string | null;
};
export type BrowserState = {
  layout?: BrowserLayout & { urls: Record<string, string> };
  tabId?: string;
  agentTabId?: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: boolean;
  errorCode: string;
  ignoreCertificateErrors: boolean;
};
export type BrowserCommand = {
  action:
    | "state"
    | "navigate"
    | "back"
    | "forward"
    | "reload"
    | "clear"
    | "bounds"
    | "settings"
    | "bind"
    | "save-layout"
    | "select-tab"
    | "close-tab";
  tabId?: string;
  layout?: BrowserLayout;
  context?: { workspace: string; threadId: string | null };
  ignoreCertificateErrors?: boolean;
  url?: string;
  visible?: boolean;
  bounds?: { x: number; y: number; width: number; height: number };
};
export type DesktopBridge = {
  app?: {
    quit(): Promise<void>;
    clearCache?(): Promise<void>;
    openWebUrl?(url: string): Promise<void>;
    openAuthUrl?(url: string): Promise<void>;
  };
  clipboard?: { writeText(text: string): Promise<void> };
  updates?: DesktopUpdateBridge;
  browser: {
    command(command: BrowserCommand): Promise<BrowserState>;
    onState(listener: (state: BrowserState) => void): () => void;
    onOpen(listener: () => void): () => void;
  };
};
export const BROWSER_TOOL_NAMES = [
  "browser_navigate",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_scroll",
  "browser_press_key",
  "browser_select",
  "browser_hover",
  "browser_page_action",
  "browser_wait",
  "browser_screenshot",
  "browser_console",
  "browser_network",
] as const;
export type BrowserToolName = (typeof BROWSER_TOOL_NAMES)[number];

export type BrowserRequest = {
  tool: string;
  args: Record<string, unknown>;
  workspace: string;
  threadId: string;
};

export const utilityToMainMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), url: z.string() }),
  z.object({
    type: z.literal("select-folder"),
    id: z.number(),
    initialPath: z.string().optional(),
    locale: z.string().optional(),
    multiple: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("preferences-change"),
    id: z.number(),
    preferences: z.unknown(),
  }),
  z.object({
    type: z.literal("browser-request"),
    id: z.number(),
    request: z.unknown(),
  }),
  z.object({ type: z.literal("browser-cancel"), id: z.number() }),
  z.object({
    type: z.literal("browser-data-clear"),
    id: z.number(),
    context: browserDataContextSchema,
  }),
  z.object({ type: z.literal("smoke-sandbox"), path: z.string() }),
  z.object({ type: z.literal("secrets-available"), id: z.number() }),
  z.object({
    type: z.literal("secrets-encrypt"),
    id: z.number(),
    plain: z.string(),
  }),
  z.object({
    type: z.literal("secrets-decrypt"),
    id: z.number(),
    ciphertext: z.string(),
  }),
  z.object({
    type: z.literal("sandbox-result"),
    executor: z.string().optional(),
    exitCode: z.number().nullable().optional(),
    output: z.string().optional(),
    error: z.string().optional(),
  }),
]);
export type UtilityToMainMessage = z.infer<typeof utilityToMainMessageSchema>;

export const mainToUtilityMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("shutdown") }),
  z.object({
    type: z.literal("preferences-result"),
    id: z.number(),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("browser-result"),
    id: z.number(),
    result: z.unknown().optional(),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("folder-result"),
    id: z.number(),
    path: z.string().nullable(),
    paths: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("secrets-result"),
    id: z.number(),
    value: z.union([z.string(), z.boolean()]).optional(),
    error: z.string().optional(),
  }),
]);
export type MainToUtilityMessage = z.infer<typeof mainToUtilityMessageSchema>;
