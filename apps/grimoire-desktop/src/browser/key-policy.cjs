// Browser key validation and shortcut policy.
const ALLOWED_TOOLS = new Set([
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
]);

const MODIFIER_BITS = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: 8,
};

const NAMED_KEYS = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  " ": { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: {
    key: "ArrowRight",
    code: "ArrowRight",
    windowsVirtualKeyCode: 39,
  },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
};

const SAFE_PRIMARY_SHORTCUT_KEYS = new Set([
  "enter",
  "backspace",
  "delete",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "home",
  "end",
  "escape",
  "space",
  " ",
  "a",
  "z",
  "y",
  "k",
  "/",
]);

function resolveKeyPress(key, modifiers = []) {
  if (typeof key !== "string" || key.length === 0 || key.length > 32)
    throw new Error("Invalid browser key.");
  if (!Array.isArray(modifiers) || modifiers.length > 4)
    throw new Error("Invalid browser key modifiers.");
  let modifierMask = 0;
  const seen = new Set();
  for (const mod of modifiers) {
    if (
      typeof mod !== "string" ||
      !Object.prototype.hasOwnProperty.call(MODIFIER_BITS, mod) ||
      seen.has(mod)
    )
      throw new Error("Invalid browser key modifiers.");
    seen.add(mod);
    modifierMask |= MODIFIER_BITS[mod];
  }
  const hasPrimaryModifier = seen.has("Control") || seen.has("Meta");
  const hasNonShiftModifier = hasPrimaryModifier || seen.has("Alt");
  const named = NAMED_KEYS[key];
  let spec;
  if (named) {
    spec = { ...named };
  } else {
    const chars = [...key];
    const codePoint = chars[0]?.codePointAt(0) ?? 0;
    if (chars.length !== 1 || codePoint < 0x20 || codePoint === 0x7f)
      throw new Error("Unsupported browser key.");
    const ch = chars[0];
    const upper = ch.toUpperCase();
    spec = { key: ch, text: ch };
    if (/^[A-Z]$/.test(upper)) {
      spec.code = `Key${upper}`;
      spec.windowsVirtualKeyCode = upper.charCodeAt(0);
    } else if (/^[0-9]$/.test(ch)) {
      spec.code = `Digit${ch}`;
      spec.windowsVirtualKeyCode = ch.charCodeAt(0);
    }
  }
  if (hasPrimaryModifier) {
    const normalized = key === " " ? " " : key.toLowerCase();
    if (!SAFE_PRIMARY_SHORTCUT_KEYS.has(normalized))
      throw new Error("That key shortcut is blocked in the built-in browser.");
  }
  if (hasNonShiftModifier) delete spec.text;
  return { ...spec, modifiers: modifierMask };
}

module.exports = { ALLOWED_TOOLS, resolveKeyPress };
