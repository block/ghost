/** Canonical directory for a ghost package. */
export const GHOST_PACKAGE_DIR = ".ghost";

/** ghost package manifest filename. */
export const GHOST_MANIFEST_FILENAME = "manifest.yml";

/** Retired glossary filename. Still reserved, so validate reports a leftover file instead of loading it as a node. */
export const GHOST_GLOSSARY_FILENAME = "glossary.md";

/** Reserved package-root directory for bundled materials. */
export const GHOST_MATERIALS_DIR = "materials";

/** Append-only events tape for gather/pull events. */
export const GHOST_EVENTS_FILENAME = ".events";

/** Legacy pull events tape, retained only so scaffolded .gitignore excludes it. */
export const LEGACY_PULL_HISTORY_FILENAME = ".pulls";
