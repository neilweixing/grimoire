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
