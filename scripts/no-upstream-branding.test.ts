// oxlint-disable effecttsgo/node-builtin-import -- scans the checked-in source tree.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import ts from "typescript-legacy";
import { describe, expect, it } from "vite-plus/test";

// PseudoCode ships as "PseudoCode" and calls T3 Connect "Cloud Connect". Upstream syncs bring new
// copy with the old names; this fails CI when shipped text says them again. Comments may keep them.
const repoRoot = NodePath.resolve(__dirname, "..");
const SHIPPED_ROOTS = [
  "apps/server",
  "apps/web",
  "apps/desktop",
  "apps/mobile",
  "apps/mobile-nitro",
  "packages",
];
const CATALOGS = ["apps/web", "apps/mobile", "apps/desktop"].map(
  (app) => `${app}/src/i18n/translations/en.json`,
);
const OLD_NAME = /T3 Co(?:de|nnect)/;

// Tests, test harnesses, dev and build tooling, and recorded provider traffic.
const NOT_SHIPPED = [
  /\.(?:test|integration|fixture)\.[cm]?[jt]sx?$/,
  /TestHarness\.[cm]?[jt]sx?$/,
  /\.d\.ts$/,
  /(?:^|\/)(?:scripts|integration)\//,
  /^packages\/provider-testing\//,
];

// Text that keeps the old name on purpose, as [file, text it contains].
const ALLOWED: ReadonlyArray<readonly [string, string]> = [
  // License notice that names upstream's contributors.
  [
    "apps/mobile-nitro/src/features/settings/licenses.ts",
    "Software Mansion and T3 Code contributors",
  ],
  // Profile folders older releases created; the app finds and migrates them by these names.
  ["apps/desktop/src/app/DesktopLegacyLocalStorage.ts", "T3 Code (Alpha)"],
  ["apps/desktop/src/app/DesktopUserData.ts", "T3 Code (Dev)"],
  ["apps/desktop/src/app/DesktopUserData.ts", "T3 Code (Alpha)"],
  // Launchers written before the rename carry this marker, and the app still updates them.
  ["apps/desktop/src/app/DesktopCliShim.ts", "Written by T3 Code"],
  // The GitHub App's registered name, which GitHub shows on its approval page.
  ["packages/source-control-github/src/shared/definition.ts", "T3 Code for GitHub"],
  // Upstream relay's API contract and OpenAPI title; the fork does not host the relay.
  ["packages/contracts/src/relay.ts", "T3 Code Relay API"],
  ["packages/contracts/src/relay.ts", "signed-in T3 Connect user"],
];

const LITERALS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.JsxText,
]);

const trackedFiles = NodeChildProcess.execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...SHIPPED_ROOTS],
  { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)
  .split("\n")
  .filter(
    (file) =>
      file !== "" &&
      !NOT_SHIPPED.some((pattern) => pattern.test(file)) &&
      NodeFS.existsSync(NodePath.join(repoRoot, file)),
  );

const read = (file: string) => NodeFS.readFileSync(NodePath.join(repoRoot, file), "utf8");
const allowed = (file: string, text: string) =>
  ALLOWED.some(([allowedFile, kept]) => allowedFile === file && text.includes(kept));
const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

/** One `file:line: text` per line of a literal that names the old product. */
const literalHits = (file: string, text: string, start: number, literal: string) =>
  !OLD_NAME.test(literal) || allowed(file, literal)
    ? []
    : literal
        .split("\n")
        .flatMap((line, offset) =>
          OLD_NAME.test(line) ? [`${file}:${lineAt(text, start) + offset}: ${line.trim()}`] : [],
        );

const scriptKind = (file: string) =>
  file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : /\.[cm]?ts$/.test(file)
      ? ts.ScriptKind.TS
      : file.endsWith(".jsx")
        ? ts.ScriptKind.JSX
        : ts.ScriptKind.JS;

/** String, template and JSX text that names the old product. */
function sourceHits(file: string): string[] {
  const text = read(file);
  if (!OLD_NAME.test(text)) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (LITERALS.has(node.kind)) {
      const start = node.getStart(source);
      hits.push(...literalHits(file, text, start, text.slice(start, node.end)));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

/** Offset just past the string that opens at `start`, with `"` or a `"""` block. */
function stringEnd(text: string, start: number): number {
  const fence = text.startsWith('"""', start) ? '"""' : '"';
  for (let index = start + fence.length; index < text.length; index += 1) {
    if (text[index] === "\\") index += 1;
    else if (text.startsWith(fence, index)) return index + fence.length;
    else if (fence === '"' && text[index] === "\n") return index;
  }
  return text.length;
}

/** Quoted strings in Kotlin, Swift, Java and Objective-C, skipping comments. */
function nativeSourceHits(file: string): string[] {
  const text = read(file);
  if (!OLD_NAME.test(text)) return [];
  const hits: string[] = [];
  let index = 0;
  while (index < text.length) {
    if (text.startsWith("//", index)) {
      const end = text.indexOf("\n", index);
      index = end < 0 ? text.length : end;
    } else if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      index = end < 0 ? text.length : end + 2;
    } else if (text[index] === "'") {
      index += /^'(?:\\.|[^'\\\n])'/.exec(text.slice(index, index + 8))?.[0].length ?? 1;
    } else if (text[index] === '"') {
      const end = stringEnd(text, index);
      hits.push(...literalHits(file, text, index, text.slice(index, end)));
      index = end;
    } else {
      index += 1;
    }
  }
  return hits;
}

/** Lines of plist, XML, HTML and manifest files, outside XML comments. */
function markupHits(file: string): string[] {
  const text = read(file);
  if (!OLD_NAME.test(text)) return [];
  const withoutComments = text.replace(/<!--[\s\S]*?-->/g, (comment) =>
    comment.replace(/[^\n]/g, " "),
  );
  return withoutComments
    .split("\n")
    .flatMap((line, index) =>
      OLD_NAME.test(line) && !allowed(file, line) ? [`${file}:${index + 1}: ${line.trim()}`] : [],
    );
}

const strings = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(strings)
      : value !== null && typeof value === "object"
        ? Object.values(value).flatMap(strings)
        : [];

describe("upstream product names stay out of shipped text", () => {
  it("English catalogs say PseudoCode and Cloud Connect", () => {
    const hits = CATALOGS.flatMap((catalog) =>
      Object.entries(JSON.parse(read(catalog)) as Record<string, unknown>).flatMap(
        ([key, message]) =>
          strings(message).some((text) => OLD_NAME.test(text))
            ? [`${catalog} ${key}: ${JSON.stringify(message)}`]
            : [],
      ),
    );
    expect(hits).toEqual([]);
  });

  it("shipped source text says PseudoCode and Cloud Connect", () => {
    const sources = trackedFiles.filter((file) => /\.[cm]?[jt]sx?$/.test(file));
    expect(sources.length).toBeGreaterThan(500);
    expect(sources.flatMap(sourceHits)).toEqual([]);
  });

  it("native strings say PseudoCode and Cloud Connect", () => {
    const native = trackedFiles.filter((file) => /\.(?:kt|swift|java|m|mm)$/.test(file));
    const markup = trackedFiles.filter((file) =>
      /\.(?:plist|xml|strings|xcstrings|html|webmanifest)$/.test(file),
    );
    expect(native.length).toBeGreaterThan(100);
    expect(markup.length).toBeGreaterThan(20);
    expect([...native.flatMap(nativeSourceHits), ...markup.flatMap(markupHits)]).toEqual([]);
  });
});
