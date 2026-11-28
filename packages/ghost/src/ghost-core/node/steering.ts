import type { GhostMaterial } from "../materials.js";

const FENCED_BLOCK_PATTERN =
  /(^|\n)(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g;

export interface FencedBlock {
  fence: string;
  info?: string;
  content: string;
}

export function carriesConcreteMaterial(input: {
  materials?: GhostMaterial[];
  body: string;
}): boolean {
  return (
    (input.materials?.length ?? 0) > 0 ||
    hasSubstantialFencedExample(input.body)
  );
}

export function hasSubstantialFencedExample(body: string): boolean {
  return hasThreeLineFence(body);
}

export function hasThreeLineFence(body: string): boolean {
  for (const block of extractFencedBlocks(body)) {
    if (block.content.split(/\r?\n/).length >= 3) return true;
  }
  return false;
}

function extractFencedBlocks(body: string): FencedBlock[] {
  const blocks: FencedBlock[] = [];
  for (const match of body.matchAll(FENCED_BLOCK_PATTERN)) {
    const openingLine = body
      .slice((match.index ?? 0) + (match[1]?.length ?? 0))
      .split(/\r?\n/, 1)[0];
    const open = /^(?<fence>`{3,}|~{3,})(?<info>.*)$/.exec(openingLine);
    const fence = open?.groups?.fence ?? match[2] ?? "```";
    const info = open?.groups?.info?.trim();
    blocks.push({
      fence,
      ...(info ? { info } : {}),
      content: match[3] ?? "",
    });
  }
  return blocks;
}
