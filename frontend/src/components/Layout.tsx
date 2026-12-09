import { useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { usePendingCount } from '../lib/pending';
import { BackdropHaze, PaperLeaves } from './PaperLeaves';
import { Icon, type IconName } from './icons';
import { useUnreadNotifications } from '../lib/notifications';
import { LoadingState, PageHeading } from './ui';
import { usePageTitle } from '../lib/hooks';

function SkipLink() {
  return (
    <a
      href="#main"
      className="absolute left-2 top-2 z-50 -translate-y-20 rounded-md bg-white px-4 py-2 font-semibold text-fern-950 focus:translate-y-0"
    >
      Skip to main content
    </a>
  );
}

const PREF_KEY = 'office-meal.sidebar-expanded';

/** Remembered per browser; never required (private windows can refuse storage). */
function readExpanded(): boolean {
  try {
    return window.localStorage.getItem(PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

/**
 * One sidebar entry. The active entry becomes a white tab that runs into the white page area,
 * with concave curves above and below (CSS in index.css, `.side-link`). Colour is not the only
 * cue: the active entry is also bold, and `aria-current="page"` is set for screen readers.
 * Below the `md` breakpoint (or when collapsed) only the icon shows; the label stays in the
 * accessibility tree as hidden text so every control keeps its name.
 */
function SideLink({
  to,
  icon,
  label,
  expanded,
  end,
  active,
  badge,
  badgeLabel,
}: {
  to: string;
  icon: IconName;
  label: string;
  expanded: boolean;
  end?: boolean;
  /** set by hand for links that share a path (they differ only by query string) */
  active?: boolean;
  badge?: number | null;
  badgeLabel?: string;
}) {
  const labelClass = expanded ? 'sr-only md:not-sr-only' : 'sr-only';
  const body = (
    <>
      <span className="relative">
        <Icon name={icon} />
        {badge ? (
          <span aria-hidden="true" className={`absolute -right-2 -top-2 rounded-full bg-fern-100 px-1.5 text-xs font-bold text-fern-950 ${expanded ? 'md:hidden' : ''}`}>
            {badge}
          </span>
        ) : null}
      </span>
      <span className={labelClass}>{label}</span>
      {badge ? (
        <>
          <span aria-hidden="true" className={`ml-auto rounded-full bg-fern-100 px-2 text-sm font-bold text-fern-950 ${expanded ? 'hidden md:inline' : 'hidden'}`}>
            {badge}
          </span>
          <span className="sr-only">{badgeLabel ?? 'waiting'}</span>
        </>
      ) : null}
    </>
  );
  const cls = `side-link flex min-h-12 items-center gap-3 px-4 ${expanded ? 'md:px-5' : ''}`;

  if (active !== undefined) {
    return (
      <Link to={to} title={label} aria-current={active ? 'page' : undefined} className={cls}>
        {body}
      </Link>
    );
  }
  return (
    <NavLink to={to} end={end} title={label} className={cls}>
      {body}
    </NavLink>
  );
}

/** Signed-in shell: skip link, green sidebar (collapsible), white main area. */
export function AppLayout() {
  const { user, can, logout } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [expanded, setExpanded] = useState(readExpanded);
  const isAdmin = can('user.view');
  const unread = useUnreadNotifications();
  const pending = usePendingCount(isAdmin);
  const location = useLocation();
  const onUsers = location.pathname === '/admin/users';
  const statusParam = new URLSearchParams(location.search).get('status');
  const tier = can('role.manage') ? 'admin' : can('meal.view_all') ? 'manager' : null;
  const initials = (user?.name ?? '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  function toggle() {
    setExpanded((v) => {
      try {
        window.localStorage.setItem(PREF_KEY, String(!v));
      } catch {
        /* the preference just is not remembered */
      }
      return !v;
    });
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
      navigate('/login', { replace: true });
    }
  }

  const labelClass = expanded ? 'sr-only md:not-sr-only' : 'sr-only';

  return (
    <>
      <SkipLink />
      <div className="flex min-h-screen bg-white">
        <aside
          className={`on-dark print:hidden sticky top-0 flex h-screen shrink-0 flex-col sidebar-bg text-fern-100 transition-[width] duration-200 ease-out ${expanded ? 'w-16 md:w-64' : 'w-16'}`}
        >
          {/* decoration only: faint cutlery line-art behind the lower menu, fading upwards */}
          <div aria-hidden="true" className="sidebar-art pointer-events-none absolute inset-x-0 bottom-0 h-64" />

          {/* profile + collapse icon: one row when expanded, stacked in the narrow rail */}
          <div className={`relative flex flex-col items-center gap-1 px-2 py-3 md:px-3 ${expanded ? 'md:flex-row md:gap-2' : ''}`}>
            <NavLink
              to="/profile"
              title="My profile"
              className={`flex min-h-12 items-center gap-3 rounded-full px-2 text-fern-100 hover:bg-fern-900/50 focus-visible:outline-white ${expanded ? 'md:min-w-0 md:flex-1' : ''}`}
            >
              <span aria-hidden="true" className="relative grid size-9 shrink-0 place-items-center rounded-full bg-fern-100 text-sm font-bold text-fern-900">
                {initials}
                {/* a small dot for people who run things: amber = can manage access, light green = manages lunches. The role is also written out. */}
                {tier ? <span data-tier={tier} className={`absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full ring-2 ring-[#2c5c54] ${tier === 'admin' ? 'bg-sun-500' : 'bg-fern-300'}`} /> : null}
              </span>
              <span className="sr-only">My profile, signed in as</span>{' '}
              <span aria-hidden="true" className={expanded ? 'hidden min-w-0 md:block' : 'hidden'}>
                <span className="block truncate text-sm font-semibold">{user?.name}</span>
                <span className="block truncate text-xs">{user?.role?.label}</span>
              </span>
              <span className="sr-only">{user?.name} ({user?.role?.label})</span>
            </NavLink>
            <button
              type="button"
              onClick={toggle}
              aria-expanded={expanded}
              title={expanded ? 'Collapse menu' : 'Expand menu'}
              className="hidden size-11 shrink-0 place-items-center rounded-full text-fern-100 hover:bg-fern-900/50 md:grid"
            >
              <Icon name={expanded ? 'chevronLeft' : 'chevronRight'} />
              <span className="sr-only">{expanded ? 'Collapse menu' : 'Expand menu'}</span>
            </button>
          </div>

          <div className="relative flex-1 overflow-y-auto overflow-x-hidden">
          <nav aria-label="Main" className="py-2 pl-2 md:pl-3">
            <ul className="flex flex-col gap-1">
              <li><SideLink to="/" end icon="home" label="Home" expanded={expanded} /></li>
              {can('meal.view_own') ? <li><SideLink to="/meals" end icon="meals" label="My lunches" expanded={expanded} /></li> : null}
              {can('meal.view_all') ? <li><SideLink to="/meals/sheet" icon="sheet" label="Lunch sheet" expanded={expanded} /></li> : null}
              <li><SideLink to="/notifications" icon="bell" label="Notifications" expanded={expanded} badge={unread} badgeLabel="unread" /></li>
              {can('report.view') ? <li><SideLink to="/reports" icon="chart" label="Lunch reports" expanded={expanded} /></li> : null}
              {can('order.manage') ? <li><SideLink to="/orders" icon="orders" label="Restaurant orders" expanded={expanded} /></li> : null}
              {can('restaurant.manage') ? <li><SideLink to="/admin/restaurants" icon="store" label="Restaurants and prices" expanded={expanded} /></li> : null}
              {isAdmin ? (
                <>
                  <li>
                    <SideLink to="/admin/users?status=pending" icon="pending" label="Pending approvals" expanded={expanded}
                      active={onUsers && statusParam === 'pending'} badge={pending} badgeLabel="waiting" />
                  </li>
                  <li>
                    <SideLink to="/admin/users" icon="users" label="Employees" expanded={expanded}
                      active={onUsers && statusParam !== 'pending'} />
                  </li>
                </>
              ) : null}
              {can('user.create') ? <li><SideLink to="/admin/users/new" icon="userPlus" label="Add employee" expanded={expanded} /></li> : null}
              {can('department.manage') ? <li><SideLink to="/admin/departments" icon="building" label="Departments" expanded={expanded} /></li> : null}
              {can('role.manage') ? <li><SideLink to="/admin/access" icon="shield" label="Roles and access" expanded={expanded} /></li> : null}
              {can('calendar.manage') ? <li><SideLink to="/admin/calendar" icon="flag" label="Holidays" expanded={expanded} /></li> : null}
              {can('audit.view') ? <li><SideLink to="/admin/audit" icon="audit" label="Audit log" expanded={expanded} /></li> : null}
              {can('settings.manage') ? <li><SideLink to="/admin/settings" icon="settings" label="Settings" expanded={expanded} /></li> : null}
            </ul>
          </nav>

          {/* the only separator: menu above, Sign out below */}
          <div className="mx-4 border-t border-fern-500" />

          <div className="flex flex-col gap-1 px-2 py-3 md:px-3">
            <button
              type="button"
              onClick={signOut}
              disabled={signingOut}
              aria-busy={signingOut || undefined}
              title="Sign out"
              className="flex min-h-12 items-center gap-3 rounded-full px-4 text-fern-100 hover:bg-fern-900/50 disabled:opacity-70"
            >
              <Icon name="logout" />
              <span className={labelClass}>{signingOut ? 'Signing out...' : 'Sign out'}</span>
            </button>
          </div>
          </div>
        </aside>

        <main id="main" tabIndex={-1} className="lunch-bg min-w-0 flex-1 px-4 py-8 md:px-8">
          <div className="mx-auto max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </>
  );
}

/**
 * Signed-out pages. Desktop: one big rounded card, form on the white left side and the layered
 * paper-cut leaves on the right. Mobile: the leaves fill the card and the form sits in a
 * frosted-glass panel. The same panel markup is meant to carry over to the future mobile app.
 */
export function PublicLayout() {
  return (
    <>
      <SkipLink />
      <div className="relative isolate min-h-screen overflow-hidden px-4 py-8 sm:py-12">
        <BackdropHaze />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-4xl focus:outline-none">
          <div className="relative overflow-hidden rounded-[2rem] bg-white shadow-2xl shadow-fern-950/20 md:min-h-[36rem]">
            <PaperLeaves variant="wave" className="absolute inset-y-0 right-0 hidden h-full w-[66%] md:block" />
            <PaperLeaves variant="full" className="absolute inset-0 h-full w-full md:hidden" />

            <div className="relative z-10 flex min-h-[34rem] items-center p-4 md:min-h-[36rem] md:w-[48%] md:p-0">
              {/* >= 90% white even over the darkest leaves, so text keeps AA contrast (checked in contrast.test.ts) */}
              <div className="w-full rounded-[1.75rem] bg-white/90 p-6 shadow-lg backdrop-blur-md sm:p-8 md:rounded-none md:bg-transparent md:p-12 md:shadow-none md:backdrop-blur-none [&_h1]:text-center">
                <p className="mb-5 text-center text-sm font-bold uppercase tracking-wide text-fern-700">
                  Office Lunch Management
                </p>
                <Outlet />
              </div>
            </div>
          </div>
        </main>
      </div>
    </>
  );
}

/* ---------- route guards (UI convenience only; the server enforces everything) ---------- */

export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingState label="Checking your session..." />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

export function GuestOnly() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingState label="Checking your session..." />;
  if (user) return <Navigate to="/" replace />;
  return <Outlet />;
}

export function RequirePermission({ permission }: { permission: string }) {
  const { can } = useAuth();
  return can(permission) ? <Outlet /> : <ForbiddenPage />;
}

export function ForbiddenPage() {
  usePageTitle('No access');
  return (
    <div className="flex flex-col gap-3">
      <PageHeading>You do not have access to this page</PageHeading>
      <p>Your role does not include this area. If you think this is a mistake, contact an administrator.</p>
      <Link className="font-semibold text-fern-700 underline" to="/">
        Go to the home page
      </Link>
    </div>
  );
}

export function NotFoundPage() {
  usePageTitle('Page not found');
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-3 px-4 py-10">
      <PageHeading>Page not found</PageHeading>
      <p>The page you asked for does not exist.</p>
      <Link className="font-semibold text-fern-700 underline" to="/">
        Go to the home page
      </Link>
    </div>
  );
}
