// Prefix root-relative links in markdown and MDX with the deploy base, so
// `[nodes](/docs/concepts/nodes/)` works under DEPLOY_BASE=/ghost/.

/** @param {{ base: string }} options */
export function rehypeBaseLinks({ base }) {
  const prefix = base.replace(/\/$/, "");
  /** @param {any} node */
  const visit = (node) => {
    const href = node.properties?.href;
    if (
      prefix &&
      node.tagName === "a" &&
      typeof href === "string" &&
      href.startsWith("/") &&
      !href.startsWith("//") &&
      !href.startsWith(`${prefix}/`)
    ) {
      node.properties.href = `${prefix}${href}`;
    }
    for (const child of node.children ?? []) visit(child);
  };
  return visit;
}
