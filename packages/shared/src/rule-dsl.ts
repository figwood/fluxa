/**
 * Safe, declarative JSON Rule & Action DSL replacing Go's Tengo scripting engine.
 * Designed specifically for Cloudflare Workers (zero `eval` / `new Function`).
 */

export type RuleCondition =
  | { all: RuleCondition[] }
  | { any: RuleCondition[] }
  | { not: RuleCondition }
  | { eq: [string, string] }
  | { neq: [string, string] }
  | { in: [string, string[]] }
  | { isSysAdmin: true }
  | { isReporter: true }
  | { isOwner: true }
  | { inGlobalRole: string }
  | { inSystemRole: string };

export type RuleAction =
  | { type: 'assign'; target: string }
  | { type: 'notify'; channel?: string; template: string; recipients?: string[]; notifyGroupId?: string }
  | { type: 'transit'; transitionKey: string }
  | { type: 'deploy'; env?: string }
  | { type: 'rollback'; env?: string };

export interface RuleContext {
  operator: string;
  reporter: string;
  owner: string;
  isSysAdmin: boolean;
  globalRoles: string[];
  systemRoles: string[];
  vars: Record<string, string>;
}

/**
 * Resolve `$`-prefixed context references (e.g. `$operator`, `$issue.reporter`, `$var.env`).
 */
export function resolveValue(token: string, ctx: RuleContext): string {
  if (!token.startsWith('$')) {
    return token;
  }
  switch (token) {
    case '$operator':
      return ctx.operator;
    case '$reporter':
    case '$issue.reporter':
    case '$release.reporter':
      return ctx.reporter;
    case '$owner':
    case '$system.owner':
      return ctx.owner;
    default: {
      if (token.startsWith('$var.')) {
        return ctx.vars[token.slice(5)] ?? '';
      }
      return '';
    }
  }
}

/**
 * Evaluate a guard condition. `null` / `undefined` means "allow" (matching empty Tengo script semantics).
 * System admins automatically pass guard checks, matching the original engine behavior.
 */
export function evaluateCondition(
  condition: RuleCondition | null | undefined,
  ctx: RuleContext,
): boolean {
  if (!condition) {
    return true;
  }
  if (ctx.isSysAdmin) {
    return true;
  }

  return evalNode(condition, ctx);
}

function evalNode(node: RuleCondition, ctx: RuleContext): boolean {
  if ('all' in node) {
    return node.all.every((child) => evalNode(child, ctx));
  }
  if ('any' in node) {
    return node.any.some((child) => evalNode(child, ctx));
  }
  if ('not' in node) {
    return !evalNode(node.not, ctx);
  }
  if ('eq' in node) {
    return resolveValue(node.eq[0], ctx) === resolveValue(node.eq[1], ctx);
  }
  if ('neq' in node) {
    return resolveValue(node.neq[0], ctx) !== resolveValue(node.neq[1], ctx);
  }
  if ('in' in node) {
    const val = resolveValue(node.in[0], ctx);
    const list = node.in[1].map((item) => resolveValue(item, ctx));
    return list.includes(val);
  }
  if ('isSysAdmin' in node) {
    return ctx.isSysAdmin;
  }
  if ('isReporter' in node) {
    return ctx.operator !== '' && ctx.operator === ctx.reporter;
  }
  if ('isOwner' in node) {
    return ctx.operator !== '' && ctx.operator === ctx.owner;
  }
  if ('inGlobalRole' in node) {
    return ctx.globalRoles.includes(node.inGlobalRole);
  }
  if ('inSystemRole' in node) {
    return ctx.systemRoles.includes(node.inSystemRole);
  }

  return false;
}
