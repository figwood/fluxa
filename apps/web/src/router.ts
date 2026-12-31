export type AppRoute =
  | { page: 'releases' }
  | { page: 'release-new' }
  | { page: 'release-detail'; key: string }
  | { page: 'calendar' }
  | { page: 'statistics' }
  | { page: 'catalog' }
  | { page: 'workflows' }
  | { page: 'audit' };

export function parseRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const parts = clean.split('/').filter(Boolean);

  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'releases')) {
    return { page: 'releases' };
  }
  if (parts[0] === 'releases' && parts[1] === 'new') {
    return { page: 'release-new' };
  }
  if (parts[0] === 'releases' && parts[1]) {
    return { page: 'release-detail', key: decodeURIComponent(parts[1]) };
  }
  if (parts[0] === 'calendar') {
    return { page: 'calendar' };
  }
  if (parts[0] === 'statistics' || parts[0] === 'overview') {
    return { page: 'statistics' };
  }
  if (parts[0] === 'catalog') {
    return { page: 'catalog' };
  }
  if (parts[0] === 'workflows') {
    return { page: 'workflows' };
  }
  if (parts[0] === 'audit' || parts[0] === 'governance') {
    return { page: 'audit' };
  }

  return { page: 'releases' };
}

export function routeToPath(route: AppRoute): string {
  switch (route.page) {
    case 'releases':
      return '/releases';
    case 'release-new':
      return '/releases/new';
    case 'release-detail':
      return `/releases/${encodeURIComponent(route.key)}`;
    case 'calendar':
      return '/calendar';
    case 'statistics':
      return '/statistics';
    case 'catalog':
      return '/catalog';
    case 'workflows':
      return '/workflows';
    case 'audit':
      return '/audit';
  }
}

export function pushRoute(route: AppRoute, replace = false): void {
  const path = routeToPath(route);
  if (window.location.pathname === path) return;
  if (replace) {
    window.history.replaceState({}, '', path);
  } else {
    window.history.pushState({}, '', path);
  }
}
