/**
 * Scoped RBAC matching ported and generalized from the original Go `access.go`.
 *
 * Rules:
 * - userPerm === "*"                -> matches anything
 * - userPerm === requiredPerm       -> exact match
 * - requiredPerm ends with ":*"     -> accepts any action under that group
 * - userPerm ends with ":*"         -> grants any action under that group
 * - userPerm is "group:a,b,c"       -> multi-action shorthand
 */
export function scopeMatches(userPerm: string, requiredPerm: string): boolean {
  if (userPerm === '*' || userPerm === requiredPerm) {
    return true;
  }

  if (requiredPerm.endsWith(':*')) {
    const prefix = requiredPerm.slice(0, -1); // keeps trailing ':'
    if (userPerm.startsWith(prefix)) {
      return true;
    }
  }

  if (userPerm.endsWith(':*')) {
    const prefix = userPerm.slice(0, -1); // keeps trailing ':'
    if (requiredPerm.startsWith(prefix)) {
      return true;
    }
  }

  const colonIdx = userPerm.indexOf(':');
  if (colonIdx !== -1) {
    const group = userPerm.slice(0, colonIdx);
    const actions = userPerm
      .slice(colonIdx + 1)
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);
    if (actions.length > 1) {
      return actions.some((action) => `${group}:${action}` === requiredPerm);
    }
  }

  return false;
}

export interface AccessContext {
  isSysAdmin: boolean;
  /** Effective permissions from global and system-scoped roles. */
  permissions: string[];
  /** Whether the user belongs to the target system (for system:/release: scopes). */
  isSystemMember?: boolean;
}

/**
 * Evaluate whether an actor satisfies `requiredPerm` under `ctx`.
 */
export function checkPermission(requiredPerm: string, ctx: AccessContext): boolean {
  if (requiredPerm === '*') {
    return true;
  }
  if (ctx.isSysAdmin) {
    return true;
  }

  const matched = ctx.permissions.some((perm) => scopeMatches(perm, requiredPerm));
  if (!matched) {
    return false;
  }

  if (requiredPerm.startsWith('system:') || requiredPerm.startsWith('release:')) {
    if (ctx.isSystemMember === false) {
      return false;
    }
  }

  return true;
}
