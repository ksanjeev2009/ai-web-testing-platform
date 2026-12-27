/**
 * Real TypeScript Compiler AST static analyzer (`ts.createSourceFile`).
 *
 * Security guarantees:
 * - Parses source strictly into an AST in memory; NEVER executes target code.
 * - Redacts secrets and truncates evidence snippets safely.
 * - Distinguishes confirmed AST matches from heuristic/suspected findings.
 */

import ts from "typescript";
import { sanitizeText } from "../../../browser-testing/src/index.js";
import type { CodeFinding, ResolvedCodeAnalysisLimits } from "../types.js";

function scriptKindForExt(ext: string): ts.ScriptKind {
  switch (ext) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".js":
    case ".mjs":
    case ".cjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

function getLineCol(sf: ts.SourceFile, pos: number): { line: number; column: number } {
  const lc = sf.getLineAndCharacterOfPosition(Math.max(0, Math.min(pos, sf.end)));
  return { line: lc.line + 1, column: lc.character + 1 };
}

function snippet(sf: ts.SourceFile, node: ts.Node): string {
  return sanitizeText(node.getText(sf).replace(/\s+/g, " "), 140);
}

function isSqlConcat(text: string): boolean {
  return /\b(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,80}\b(FROM|INTO|SET|WHERE)\b/i.test(text);
}

export function analyzeTypeScriptAst(params: {
  filePath: string;
  extension: string;
  content: string;
  limits: ResolvedCodeAnalysisLimits;
  includeTodoMarkers: boolean;
}): CodeFinding[] {
  const { filePath, extension, content, limits, includeTodoMarkers } = params;
  const findings: CodeFinding[] = [];
  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKindForExt(extension));

  const push = (item: Omit<CodeFinding, "id" | "analyzer" | "isAiAdvisory">): void => {
    findings.push({
      id: `ast-${findings.length + 1}-${item.line}`,
      analyzer: "ts-ast",
      isAiAdvisory: false,
      ...item,
    });
  };

  // 1. Real syntax parse diagnostics from TypeScript parser
  const parseDiagnostics = (sf as ts.SourceFile & { parseDiagnostics?: ts.DiagnosticWithLocation[] })
    .parseDiagnostics ?? [];
  for (const diag of parseDiagnostics.slice(0, 10)) {
    const lc = getLineCol(sf, diag.start ?? 0);
    const msg = ts.flattenDiagnosticMessageText(diag.messageText, " ");
    push({
      ruleId: "syntax-error",
      title: "Syntax error detected by parser",
      category: "syntax",
      severity: "high",
      confidence: "high",
      disposition: "confirmed",
      status: "FAIL",
      filePath,
      line: lc.line,
      column: lc.column,
      evidence: sanitizeText(msg, 180),
      explanation: "The TypeScript/JavaScript parser reported a syntax diagnostic.",
      conditions: "Prevents clean compilation or runtime execution.",
      remediation: "Fix the reported syntax error at the indicated line and column.",
    });
  }

  // 2. File length maintainability signal
  const lineCount = content.split(/\r?\n/).length;
  if (lineCount > limits.maxFileLines) {
    push({
      ruleId: "long-file",
      title: `Source file exceeds ${limits.maxFileLines} lines (${lineCount} lines)`,
      category: "maintainability",
      severity: "low",
      confidence: "high",
      disposition: "info",
      status: "PASS",
      filePath,
      line: 1,
      column: 1,
      evidence: `${lineCount} lines (threshold: ${limits.maxFileLines})`,
      explanation: "Large files are harder to review, test, and maintain safely.",
      conditions: "Maintainability advisory only; not a runtime defect.",
      remediation: "Consider splitting cohesive responsibilities into smaller modules.",
    });
  }

  // 3. Optional TODO/FIXME/HACK inventory
  if (includeTodoMarkers) {
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = /\b(TODO|FIXME|HACK)\b/.exec(lines[i] ?? "");
      if (!m) continue;
      push({
        ruleId: "todo-marker",
        title: `Code marker found: ${m[1]}`,
        category: "maintainability",
        severity: "info",
        confidence: "high",
        disposition: "info",
        status: "PASS",
        filePath,
        line: i + 1,
        column: m.index + 1,
        evidence: sanitizeText((lines[i] ?? "").trim(), 120),
        explanation: `Unresolved ${m[1]} comment recorded for tracking.`,
        conditions: "Informational only; comment text is treated strictly as untrusted data.",
        remediation: "Track follow-up work in an issue or resolve before release.",
      });
    }
  }

  // 4. AST walk with nesting depth tracking
  function visit(node: ts.Node, nestingDepth: number): void {
    // Dangerous dynamic eval() / new Function()
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "eval") {
        const lc = getLineCol(sf, node.getStart(sf));
        push({
          ruleId: "unsafe-dynamic-eval",
          title: "Dynamic code evaluation via eval()",
          category: "security",
          severity: "high",
          confidence: "high",
          disposition: "confirmed",
          status: "FAIL",
          filePath,
          line: lc.line,
          column: lc.column,
          evidence: snippet(sf, node),
          explanation: "eval() executes arbitrary JavaScript strings in the current scope.",
          conditions: "Critical if any untrusted or user-derived input can reach the argument.",
          remediation: "Replace with JSON.parse() or an explicit safe dispatch map.",
        });
      }

      // child_process exec / execSync with dynamic template or concatenation
      const callee = ts.isIdentifier(node.expression)
        ? node.expression.text
        : ts.isPropertyAccessExpression(node.expression)
          ? node.expression.name.text
          : "";
      if ((callee === "exec" || callee === "execSync") && node.arguments.length > 0) {
        const firstArg = node.arguments[0]!;
        if (ts.isTemplateExpression(firstArg) || ts.isBinaryExpression(firstArg)) {
          const lc = getLineCol(sf, node.getStart(sf));
          push({
            ruleId: "unsafe-command-interpolation",
            title: `Dynamic command string passed to ${callee}()`,
            category: "security",
            severity: "high",
            confidence: "medium",
            disposition: "suspected",
            status: "FAIL",
            filePath,
            line: lc.line,
            column: lc.column,
            evidence: snippet(sf, node),
            explanation: "Interpolating variables into a shell command string risks command injection.",
            conditions: "Occurs when dynamic arguments contain shell metacharacters.",
            remediation: "Use execFile/spawn with an explicit argument array instead of a shell string.",
          });
        }
      }

      // document.write(...)
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "document" &&
        node.expression.name.text === "write"
      ) {
        const lc = getLineCol(sf, node.getStart(sf));
        push({
          ruleId: "unsafe-html-sink",
          title: "Unsafe DOM sink document.write()",
          category: "security",
          severity: "high",
          confidence: "medium",
          disposition: "suspected",
          status: "FAIL",
          filePath,
          line: lc.line,
          column: lc.column,
          evidence: snippet(sf, node),
          explanation: "document.write() inserts raw HTML into the document stream.",
          conditions: "May enable XSS if untrusted input is included.",
          remediation: "Use safe DOM APIs such as textContent or createElement().",
        });
      }
    }

    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Function"
    ) {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "unsafe-dynamic-eval",
        title: "Dynamic code creation via new Function()",
        category: "security",
        severity: "high",
        confidence: "high",
        disposition: "confirmed",
        status: "FAIL",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: snippet(sf, node),
        explanation: "new Function() compiles and executes strings as JavaScript.",
        conditions: "Risky whenever input strings are not strictly hardcoded constants.",
        remediation: "Replace with structured logic or an explicit allowlist.",
      });
    }

    // JSX dangerouslySetInnerHTML
    if (ts.isJsxAttribute(node) && node.name.getText(sf) === "dangerouslySetInnerHTML") {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "unsafe-html-sink",
        title: "React dangerouslySetInnerHTML usage",
        category: "security",
        severity: "high",
        confidence: "medium",
        disposition: "suspected",
        status: "FAIL",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: snippet(sf, node),
        explanation: "Bypasses React's automatic HTML escaping.",
        conditions: "Introduces XSS if untrusted markup is passed without strict sanitization.",
        remediation: "Prefer standard JSX text rendering or strictly sanitize markup first.",
      });
    }

    // .innerHTML = ... / .outerHTML = ...
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      (node.left.name.text === "innerHTML" || node.left.name.text === "outerHTML")
    ) {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "unsafe-html-sink",
        title: `Direct assignment to ${node.left.name.text}`,
        category: "security",
        severity: "high",
        confidence: "medium",
        disposition: "suspected",
        status: "FAIL",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: snippet(sf, node),
        explanation: `Assigning strings directly to ${node.left.name.text} parses raw HTML.`,
        conditions: "Risky if assigned content includes untrusted data.",
        remediation: "Use textContent or an allowlist HTML sanitizer.",
      });
    }

    // rejectUnauthorized: false
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(sf).replace(/["']/g, "") === "rejectUnauthorized" &&
      node.initializer.kind === ts.SyntaxKind.FalseKeyword
    ) {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "tls-verification-disabled",
        title: "TLS certificate verification disabled (rejectUnauthorized: false)",
        category: "security",
        severity: "critical",
        confidence: "high",
        disposition: "confirmed",
        status: "FAIL",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: snippet(sf, node),
        explanation: "Disabling certificate verification accepts forged or expired TLS certificates.",
        conditions: "Exposes network traffic to man-in-the-middle interception.",
        remediation: "Remove rejectUnauthorized: false and configure proper CA trust.",
      });
    }

    // Wildcard CORS + credentials in same object literal
    if (ts.isObjectLiteralExpression(node)) {
      let hasWildcardOrigin = false;
      let hasCredentialsTrue = false;
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = prop.name.getText(sf).replace(/["']/g, "").toLowerCase();
        if (
          (key === "access-control-allow-origin" || key === "origin") &&
          ts.isStringLiteral(prop.initializer) &&
          prop.initializer.text === "*"
        ) {
          hasWildcardOrigin = true;
        }
        if (
          (key === "access-control-allow-credentials" || key === "credentials") &&
          (prop.initializer.kind === ts.SyntaxKind.TrueKeyword ||
            (ts.isStringLiteral(prop.initializer) && prop.initializer.text.toLowerCase() === "true"))
        ) {
          hasCredentialsTrue = true;
        }
      }
      if (hasWildcardOrigin && hasCredentialsTrue) {
        const lc = getLineCol(sf, node.getStart(sf));
        push({
          ruleId: "cors-wildcard-credentials",
          title: "Wildcard CORS origin combined with credentials",
          category: "security",
          severity: "critical",
          confidence: "high",
          disposition: "confirmed",
          status: "FAIL",
          filePath,
          line: lc.line,
          column: lc.column,
          evidence: snippet(sf, node),
          explanation: "Combining origin '*' with credentials enabled is an unsafe CORS configuration.",
          conditions: "Applies when these headers/options are returned on credentialed responses.",
          remediation: "Use an explicit server-side origin allowlist.",
        });
      }
    }

    // SQL string concatenation / template literal heuristic
    if (ts.isTemplateExpression(node)) {
      const staticText = node.head.text + node.templateSpans.map((s) => s.literal.text).join(" ");
      if (isSqlConcat(staticText)) {
        const lc = getLineCol(sf, node.getStart(sf));
        push({
          ruleId: "sql-string-concatenation",
          title: "Possible interpolated SQL query string",
          category: "security",
          severity: "high",
          confidence: "medium",
          disposition: "suspected",
          status: "FAIL",
          filePath,
          line: lc.line,
          column: lc.column,
          evidence: snippet(sf, node),
          explanation: "A template literal appears to interpolate expressions directly into a SQL statement.",
          conditions: "Potential SQL injection risk if executed with untrusted inputs.",
          remediation: "Use parameterized queries with bound placeholders.",
        });
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      ts.isStringLiteral(node.left) &&
      isSqlConcat(node.left.text)
    ) {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "sql-string-concatenation",
        title: "Possible concatenated SQL query string",
        category: "security",
        severity: "high",
        confidence: "medium",
        disposition: "suspected",
        status: "FAIL",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: snippet(sf, node),
        explanation: "String concatenation appears to build a SQL query dynamically.",
        conditions: "Potential SQL injection risk if dynamic values are untrusted.",
        remediation: "Use parameterized queries instead of string concatenation.",
      });
    }

    // Empty catch block swallowing errors
    if (ts.isCatchClause(node) && node.block.statements.length === 0) {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "empty-catch-block",
        title: "Empty catch block silently swallows errors",
        category: "reliability",
        severity: "medium",
        confidence: "high",
        disposition: "confirmed",
        status: "FAIL",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: snippet(sf, node),
        explanation: "An empty catch block hides runtime errors, making failures hard to diagnose.",
        conditions: "Triggers whenever the preceding try block throws.",
        remediation: "Handle, log (sanitized), or rethrow the caught error.",
      });
    }

    // Leftover debugger; statement
    if (node.kind === ts.SyntaxKind.DebuggerStatement) {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "leftover-debugger",
        title: "Leftover debugger statement",
        category: "bug",
        severity: "low",
        confidence: "high",
        disposition: "confirmed",
        status: "FAIL",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: "debugger;",
        explanation: "debugger statements halt execution whenever debugging tools are attached.",
        conditions: "Affects developer and browser debugging sessions.",
        remediation: "Remove the debugger statement before committing.",
      });
    }

    // Loose equality (== / !=), excluding idiomatic null checks
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken)
    ) {
      const isNullCheck =
        node.left.kind === ts.SyntaxKind.NullKeyword ||
        node.right.kind === ts.SyntaxKind.NullKeyword;
      if (!isNullCheck) {
        const lc = getLineCol(sf, node.getStart(sf));
        push({
          ruleId: "loose-equality",
          title: `Loose equality operator "${node.operatorToken.getText(sf)}" used`,
          category: "bug",
          severity: "low",
          confidence: "medium",
          disposition: "suspected",
          status: "PASS",
          filePath,
          line: lc.line,
          column: lc.column,
          evidence: snippet(sf, node),
          explanation: "Loose equality performs implicit type coercion, which can cause subtle bugs.",
          conditions: "When operands may have different runtime types.",
          remediation: "Prefer strict equality (=== / !==).",
        });
      }
    }

    // Function length check
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node)
    ) {
      const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
      const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line;
      const fnLines = end - start + 1;
      if (fnLines > limits.maxFunctionLines) {
        const lc = getLineCol(sf, node.getStart(sf));
        push({
          ruleId: "long-function",
          title: `Function spans ${fnLines} lines (threshold: ${limits.maxFunctionLines})`,
          category: "maintainability",
          severity: "low",
          confidence: "high",
          disposition: "info",
          status: "PASS",
          filePath,
          line: lc.line,
          column: lc.column,
          evidence: `Function length: ${fnLines} lines`,
          explanation: "Long functions are harder to reason about and unit test cleanly.",
          conditions: "Maintainability advisory only.",
          remediation: "Extract cohesive helper functions.",
        });
      }
    }

    // Nesting depth heuristic
    const increasesNesting =
      ts.isIfStatement(node) ||
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isTryStatement(node);

    const nextDepth = increasesNesting ? nestingDepth + 1 : nestingDepth;
    if (increasesNesting && nextDepth === limits.maxNestingDepth + 1) {
      const lc = getLineCol(sf, node.getStart(sf));
      push({
        ruleId: "excessive-nesting",
        title: `Control-flow nesting depth exceeds ${limits.maxNestingDepth}`,
        category: "maintainability",
        severity: "low",
        confidence: "medium",
        disposition: "info",
        status: "PASS",
        filePath,
        line: lc.line,
        column: lc.column,
        evidence: `Nesting depth: ${nextDepth}`,
        explanation: "Deeply nested conditionals and loops increase cognitive load.",
        conditions: "Maintainability advisory only.",
        remediation: "Use early returns or extract inner blocks into helper functions.",
      });
    }

    ts.forEachChild(node, (child) => visit(child, nextDepth));
  }

  visit(sf, 0);
  return findings;
}
