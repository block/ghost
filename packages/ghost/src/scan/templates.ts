import { GHOST_PACKAGE_SCHEMA } from "#ghost-core";
import { GHOST_EVENTS_FILENAME } from "./constants.js";
import { loadPackedPayload } from "./packed-payloads.js";
/**
 * A single file the starter package writes, relative to the package dir.
 */
export interface TemplateFile {
  /** Path relative to the package directory (e.g. "principle.voice.md"). */
  relativePath: string;
  content: string | Uint8Array;
}
/** The starter package `ghost new` uses when no other package is given. */
export interface GhostInitTemplate {
  name: string;
  description: string;
  files(): TemplateFile[] | Promise<TemplateFile[]>;
}
function manifestFile(cover?: string): TemplateFile {
  return {
    relativePath: "manifest.yml",
    content: `schema: ${GHOST_PACKAGE_SCHEMA}\nid: local\n${cover ? `cover: ${cover}\n` : ""}`,
  };
}

/**
 * Keep events tapes out of version control: they are disposable
 * per-machine signals for authors iterating on the package, never canonical
 * state.
 */
function gitignoreFile(): TemplateFile {
  return {
    relativePath: ".gitignore",
    content: `${GHOST_EVENTS_FILENAME}\n`,
  };
}

const SKELETON_FILE_ORDER = new Map(
  [
    "brand.md",
    "standard.model-defaults.md",
    "foundation.composition.md",
    "foundation.color.md",
    "foundation.type.md",
    "foundation.controls.md",
    "foundation.layout.md",
    "foundation.motion.md",
    "foundation.voice.md",
    "context.conversation.md",
    "materials/values.css",
    "materials/example.html",
    "materials/conversation.html",
    "checks/median-tells.md",
    "checks/starter-holds.md",
  ].map((path, index) => [path, index]),
);

const SKELETON_TEMPLATE: GhostInitTemplate = {
  name: "skeleton",
  description:
    "Starter package: a brand cover, short foundations with open questions, provisional values, an annotated example, the model-defaults reset, and the review checks that reference them.",
  async files() {
    const skeletonFiles = await loadPackedPayload("skeleton");
    skeletonFiles.sort(
      (a, b) =>
        (SKELETON_FILE_ORDER.get(a.relativePath) ?? Number.MAX_SAFE_INTEGER) -
          (SKELETON_FILE_ORDER.get(b.relativePath) ??
            Number.MAX_SAFE_INTEGER) ||
        a.relativePath.localeCompare(b.relativePath),
    );
    return [manifestFile("brand"), gitignoreFile(), ...skeletonFiles];
  },
};

export function getDefaultInitTemplate(): GhostInitTemplate {
  return SKELETON_TEMPLATE;
}
