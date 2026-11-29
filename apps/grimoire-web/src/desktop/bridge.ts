import type { DesktopBridge } from "@grimoire/core";

declare global {
  interface Window {
    grimoireDesktop?: DesktopBridge;
  }
}
