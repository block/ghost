// Splits skill-bundle schema.md so each fact renders on one docs page:
// format sections on the package format page, command bullets on their CLI
// pages, and the embed API on the exports page.

export type SchemaSections = {
  packageFormat: string;
  commandBehavior: Record<string, string>;
  embedApi: string;
};

type Section = { heading: string; body: string };

function stripHead(markdown: string): string {
  return markdown
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/^\s*# .*\n/, "")
    .trim();
}

function splitSections(markdown: string): {
  intro: string;
  sections: Section[];
} {
  const [intro, ...rest] = markdown.split(/^## /m);
  const sections = rest.map((chunk) => {
    const newline = chunk.indexOf("\n");
    return {
      heading: chunk.slice(0, newline).trim(),
      body: chunk.slice(newline + 1).trim(),
    };
  });
  return { intro: intro.trim(), sections };
}

function splitBullets(list: string): string[] {
  return list
    .split(/^- /m)
    .map((bullet) => bullet.trim())
    .filter(Boolean);
}

function attribute(bullet: string, names: string[]): string {
  const match = /^`ghost ([a-z][a-z-]*)/.exec(bullet);
  if (!match || !names.includes(match[1])) {
    const preview = bullet.replace(/\s+/g, " ").slice(0, 60);
    throw new Error(`schema.md command bullet not attributable: ${preview}`);
  }
  return match[1];
}

export function splitSchema(
  markdown: string,
  commandNames: string[],
): SchemaSections {
  const { intro, sections } = splitSections(stripHead(markdown));
  const format: string[] = [intro];
  const commandBehavior: Record<string, string> = {};
  let embedApi = "";

  for (const { heading, body } of sections) {
    if (heading === "Embed API") {
      embedApi = body;
    } else if (heading === "Command behavior") {
      const [list, ...subsections] = body.split(/^### /m);
      for (const bullet of splitBullets(list)) {
        const name = attribute(bullet, commandNames);
        const text = bullet.replace(/\n\s+/g, "\n");
        commandBehavior[name] = commandBehavior[name]
          ? `${commandBehavior[name]}\n\n${text}`
          : text;
      }
      // Subsections such as Loading diagnostics describe the package, so
      // they stay on the format page, promoted to their own section.
      for (const sub of subsections) format.push(`## ${sub.trim()}`);
    } else {
      format.push(`## ${heading}\n\n${body}`);
    }
  }

  return { packageFormat: format.join("\n\n"), commandBehavior, embedApi };
}
