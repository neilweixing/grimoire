import { describe, expect, it } from "vitest";
import {
  matchSkillTrigger,
  SKILL_TRIGGER,
  skillCompletionAdapter,
  skillFormatter,
  insertSkillCommand,
  createSkillTriggerMatcher,
} from "../apps/grimoire-web/src/chat/composer/skill-completion";

describe("native Skill completion", () => {
  it.each([
    "HOME",
    "PATH",
    "1",
    "12",
    "-",
    "_",
    "?",
    "#",
    "@",
    "*",
    "$",
    "!",
    "{HOME}",
    "(pwd)",
  ])("does not open completion for shell syntax: $%s", (query) => {
    const text = `$${query}`;
    expect(matchSkillTrigger(text, SKILL_TRIGGER, text.length)).toBeNull();
    expect(matchSkillTrigger(`${text} Task`, SKILL_TRIGGER, 1)).toBeNull();
  });

  it("offers ambiguous queries only for enabled matching names", () => {
    const matcher = createSkillTriggerMatcher([
      {
        name: "1password",
        filePath: "/skills/1password/SKILL.md",
        description: "Secrets",
        enabled: true,
      },
      {
        name: "-review",
        filePath: "/skills/review/SKILL.md",
        description: "Review",
        enabled: false,
      },
    ]);
    expect(matcher("$1p", "$", 3)).toMatchObject({ query: "1p" });
    expect(matcher("$1z", "$", 3)).toBeNull();
    expect(matcher("$-r", "$", 3)).toBeNull();
    expect(matcher("$1", "$", 2)).toBeNull();
  });
  it("serializes a selected Skill with its path", () => {
    expect(SKILL_TRIGGER).toBe("$");
    expect(
      skillFormatter.serialize({
        id: "/skills/grilling/SKILL.md",
        type: "skill",
        label: "grilling",
      }),
    ).toBe("[$grilling](/skills/grilling/SKILL.md)");
  });
  it.each([
    ["$", 1, { query: "", offset: 0, endOffset: 1 }],
    ["$grilling Task", 1, { query: "", offset: 0, endOffset: 9 }],
    ["$gri", 4, { query: "gri", offset: 0, endOffset: 4 }],
    ["$grilling Task", 4, { query: "gri", offset: 0, endOffset: 9 }],
    ["$grilling Task", 9, { query: "grilling", offset: 0, endOffset: 9 }],
    ["$ grilling Task", 4, { query: "gr", offset: 0, endOffset: 10 }],
    ["$:grilling Task", 4, { query: "gr", offset: 0, endOffset: 10 }],
    ["$:", 2, { query: "", offset: 0, endOffset: 2 }],
    ["$ Explain the schema", 1, { query: "", offset: 0, endOffset: 1 }],
    ["$ Explain the schema", 2, { query: "", offset: 0, endOffset: 2 }],
  ])(
    "matches a Skill command without consuming following task text: %s",
    (text, cursor, expected) => {
      expect(matchSkillTrigger(text, SKILL_TRIGGER, cursor)).toEqual(expected);
    },
  );
  it.each([
    "",
    "$grilling Task",
    "Task $grilling",
    "$HOME/bin",
    "/skill:grilling Task",
    "$\nTask",
  ])("ignores plain text, paths and legacy commands: %s", (text) => {
    expect(matchSkillTrigger(text, SKILL_TRIGGER, text.length)).toBeNull();
  });
  it("stays closed when Escape moves the cursor before the trigger", () => {
    expect(matchSkillTrigger("$grilling", SKILL_TRIGGER, 0)).toBeNull();
  });
  it("searches enabled Skill names and descriptions while excluding disabled Skills", () => {
    const adapter = skillCompletionAdapter([
      {
        name: "grilling",
        filePath: "/skills/grilling/SKILL.md",
        description: "Refine a plan",
        enabled: true,
      },
      {
        name: "analysis",
        filePath: "/skills/analysis/SKILL.md",
        description: "分析数据",
        enabled: true,
      },
      {
        name: "disabled",
        filePath: "/skills/disabled/SKILL.md",
        description: "Refine a plan",
        enabled: false,
      },
    ]);
    expect(adapter.search("").map((item) => item.id)).toEqual([
      "/skills/grilling/SKILL.md",
      "/skills/analysis/SKILL.md",
    ]);
    expect(adapter.search("GRI").map((item) => item.label)).toEqual([
      "grilling",
    ]);
    expect(adapter.search("分析").map((item) => item.label)).toEqual([
      "analysis",
    ]);
  });
  it("preserves ordinary text when parsing the draft", () => {
    expect(
      skillFormatter.serialize({
        id: "/skills/grilling/SKILL.md",
        type: "skill",
        label: "grilling",
      }),
    ).toBe("[$grilling](/skills/grilling/SKILL.md)");
    expect(skillFormatter.parse("/skill:grilling Do the task")).toEqual([
      { kind: "text", text: "/skill:grilling Do the task" },
    ]);
  });

  it.each([
    [
      "$HOME/bin Explain this directory",
      "/skill:analysis $HOME/bin Explain this directory",
    ],
    ["$100 is the budget", "/skill:analysis $100 is the budget"],
    ["$\nExplain the schema", "/skill:analysis $\nExplain the schema"],
    [
      "$unknown Explain the schema",
      "/skill:analysis $unknown Explain the schema",
    ],
    [
      "$disabled Explain the schema",
      "/skill:analysis $disabled Explain the schema",
    ],
    ["$grilling Explain the schema", "/skill:analysis Explain the schema"],
    ["$ grilling Explain the schema", "/skill:analysis Explain the schema"],
    ["$:grilling Explain the schema", "/skill:analysis Explain the schema"],
    [
      "/skill:grilling Explain the schema",
      "/skill:analysis Explain the schema",
    ],
    ["$", "/skill:analysis"],
    ["$:", "/skill:analysis"],
  ])("inserts a Skill without losing draft content: %s", (draft, expected) => {
    expect(
      insertSkillCommand(
        draft,
        { name: "analysis", filePath: "/skills/analysis/SKILL.md" },
        [
          { name: "grilling", enabled: true },
          { name: "disabled", enabled: false },
        ],
      ),
    ).toBe(
      expected.replace(
        "/skill:analysis",
        "[$analysis](/skills/analysis/SKILL.md)",
      ),
    );
  });

  it("keeps same-named candidates distinct by path", () => {
    const adapter = skillCompletionAdapter([
      {
        name: "analysis",
        filePath: "/project/SKILL.md",
        description: "Project",
        enabled: true,
      },
      {
        name: "analysis",
        filePath: "/global/SKILL.md",
        description: "Global",
        enabled: true,
      },
    ]);
    expect(adapter.search("analysis").map(skillFormatter.serialize)).toEqual([
      "[$analysis](/project/SKILL.md)",
      "[$analysis](/global/SKILL.md)",
    ]);
  });
});
