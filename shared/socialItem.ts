// Explicit export allowlist shared by published snapshots and the signed-in picker.
export function socialItem(row: Record<string, unknown>) {
  const field = (key: string) =>
    typeof row[key] === "string" ? row[key].trim() : "";
  const name = field("display_name") || field("name");
  return {
    id: String(row.id),
    universe: !!row.is_universe,
    name,
    handle: field("name") || name,
    bio: field("short_description"),
    lore: [
      "appearance",
      "personality",
      "backstory",
      "situation",
      "description",
      "lore",
    ]
      .map(field)
      .filter(Boolean)
      .join("\n\n"),
  };
}
