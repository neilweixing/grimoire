const normalize = (value: string) =>
  value.normalize("NFKC").toLowerCase().trim();

function matchRank(value: string, query: string) {
  if (value.includes(query)) return value.startsWith(query) ? 2 : 3;
  let index = 0;
  for (const char of value) {
    if (char === query[index]) index++;
    if (index === query.length) return 4;
  }
  return Infinity;
}

export function searchComposerCommands<
  T extends { id: string; keywords: readonly string[] },
>(commands: readonly T[], query: string): readonly T[] {
  const needle = normalize(query);
  if (!needle) return commands;
  return commands
    .map((command) => {
      const id = normalize(command.id);
      return {
        command,
        rank:
          id === needle
            ? 0
            : id.startsWith(needle)
              ? 1
              : Math.min(
                  ...[id, ...command.keywords].map((word) =>
                    matchRank(normalize(word), needle),
                  ),
                ),
      };
    })
    .filter(({ rank }) => Number.isFinite(rank))
    .sort((a, b) => a.rank - b.rank)
    .map(({ command }) => command);
}
