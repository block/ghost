import type { GhostCatalogNode } from "#ghost-core";
import { formatLoadDiagnostics } from "../internal/load-diagnostics.js";
import type { LoadedGhostPackage } from "../scan/ghost-package.js";
import {
  neutralizeSentinels,
  untrustedBegin,
  untrustedEnd,
} from "../untrusted-framing.js";
import { type BaselineProse, resolveBaseline } from "./baseline.js";
import { parseTouchedFiles } from "./diff.js";
import { validateExplicitReviewNodes } from "./resolve.js";

export type { BaselineProse };

/** Guidance the host names for this review, such as the nodes it pulled. */
export interface PacketNode {
  id: string;
  kind?: string;
  for?: string;
  prose: string;
}

export interface PacketCheck {
  id: string;
  severity: string | undefined;
  references: string[];
  prose: string;
  baseline: BaselineProse[];
}

export interface ReviewPacket {
  packageId: string;
  /** Invalid guidance and check files skipped during loading. */
  diagnostics: ReadonlyArray<Readonly<{ file: string; message: string }>>;
  touchedFiles: string[];
  /** Present only when the host names guidance for this review. */
  nodes?: PacketNode[];
  checks: PacketCheck[];
  diff: string;
  untrusted: true;
}

export interface BuildReviewPacketOptions {
  nodeIds?: readonly string[];
}

/** Every check, with the prose it references, plus any nodes the host names. */
export function buildReviewPacket(
  ghostPackage: LoadedGhostPackage,
  diffText: string,
  options: BuildReviewPacketOptions = {},
): ReviewPacket {
  const nodeIds = validateExplicitReviewNodes(
    ghostPackage.catalog,
    options.nodeIds,
  );
  const nodes = nodeIds.map((id): PacketNode => {
    const node = ghostPackage.catalog.nodes.get(id) as GhostCatalogNode;
    return {
      id: node.id,
      ...(node.kind !== undefined ? { kind: node.kind } : {}),
      ...(node.for !== undefined ? { for: node.for } : {}),
      prose: node.body,
    };
  });

  const checks: PacketCheck[] = [...ghostPackage.checks.values()].map(
    (check) => ({
      id: check.id,
      severity: check.doc.frontmatter.severity,
      references: [...check.references],
      prose: check.doc.body.trim(),
      baseline: check.references
        .map((ref) => resolveBaseline(ref, ghostPackage.catalog))
        .filter((ref): ref is BaselineProse => ref !== null),
    }),
  );

  return {
    packageId: ghostPackage.manifest.id,
    diagnostics: [...ghostPackage.invalid, ...ghostPackage.invalidChecks],
    touchedFiles: parseTouchedFiles(diffText).map((file) => file.path),
    ...(nodes.length > 0 ? { nodes } : {}),
    checks,
    diff: diffText,
    untrusted: true,
  };
}

export function formatReviewPacket(packet: ReviewPacket): string {
  const out: string[] = [];
  out.push(`# ghost review — package \`${packet.packageId}\``, "");
  if (packet.diagnostics.length > 0) {
    out.push(formatLoadDiagnostics(packet.diagnostics), "");
  }
  out.push(
    "You are reviewing a diff against ghost package guidance. Weigh which",
    "checks apply to the change. Do not invent obligations that are not grounded",
    "in the ghost package guidance or check text.",
    "",
  );

  if (packet.touchedFiles.length > 0) {
    out.push("## Touched files");
    for (const file of packet.touchedFiles) out.push(`- \`${file}\``);
    out.push("");
  }

  const shownNodes = new Set<string>();
  if (packet.nodes?.length) {
    out.push(
      "## Named guidance",
      "",
      "The host named these nodes for this review. Weigh their applicability.",
      "",
    );
    for (const node of packet.nodes) {
      out.push(`### \`${node.id}\``, "");
      if (node.for) out.push(`Applies when: ${node.for}`, "");
      out.push(node.prose, "");
      shownNodes.add(node.id);
    }
  }

  const shownSections = new Set<string>();
  out.push("## Checks — weigh which apply");
  if (packet.checks.length === 0) {
    out.push("_The package has no checks._", "");
  } else {
    for (const check of packet.checks) {
      out.push(
        `### checks/${check.id}${check.severity ? ` · ${check.severity}` : ""}`,
      );
      out.push(
        `References: ${check.references.map((ref) => `\`${ref}\``).join(", ")}`,
        "",
      );
      if (check.baseline.length > 0) {
        out.push("Baseline prose:");
        for (const baseline of check.baseline) {
          out.push(`- ${baseline.ref}`);
          if (baseline.warning) out.push(`  - ⚠ ${baseline.warning}`);
          // A missing heading falls back to the whole node.
          const wholeNode =
            baseline.heading === undefined || baseline.warning !== undefined;
          const sectionKey = `${baseline.nodeId}\0${baseline.heading?.toLowerCase() ?? ""}`;
          if (
            shownNodes.has(baseline.nodeId) ||
            (!wholeNode && shownSections.has(sectionKey))
          ) {
            out.push("  - Baseline prose shown above.", "");
            continue;
          }
          if (baseline.for) out.push(`  - Applies when: ${baseline.for}`);
          out.push(
            "",
            ...baseline.body.split(/\r?\n/).map((line) => `> ${line}`),
            "",
          );
          if (wholeNode) shownNodes.add(baseline.nodeId);
          else shownSections.add(sectionKey);
        }
        out.push("");
      }
      out.push(check.prose, "");
    }
  }

  out.push(
    "## Diff",
    untrustedBegin("diff"),
    "```diff",
    neutralizeSentinels(packet.diff.trimEnd()),
    "```",
    untrustedEnd("diff"),
    "",
  );
  out.push("## Produce findings");
  out.push(
    "For each applicable check, emit findings with severity, location, baseline,",
    "observable, and smallest coherent fix. If nothing drifts, say so plainly.",
  );
  return `${out.join("\n")}\n`;
}
