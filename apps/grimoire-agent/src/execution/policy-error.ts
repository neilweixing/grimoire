export class PolicyError extends Error {}

export class SkillSelectionError extends PolicyError {
  readonly code = "skill_selection_changed" as const;
}
