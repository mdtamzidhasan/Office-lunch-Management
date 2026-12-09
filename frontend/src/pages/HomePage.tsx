import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { Dashboard } from '../components/Dashboard';
import { Icon } from '../components/icons';
import { PageHeading } from '../components/ui';
import { useFocusHeading, usePageTitle } from '../lib/hooks';
import { usePendingCount } from '../lib/pending';

export default function HomePage() {
  usePageTitle('Home');
  const heading = useFocusHeading<HTMLHeadingElement>();
  const { user, can } = useAuth();
  const isAdmin = can('user.view');
  const pending = usePendingCount(isAdmin);

  return (
    <div className="flex flex-col gap-6">
      <PageHeading headingRef={heading}>Welcome, {user?.name}</PageHeading>

      {can('meal.view_all') ? <Dashboard /> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        {isAdmin && !can('meal.view_all') ? (
          <section aria-labelledby="admin-h" className="card card-sun flex items-start gap-4 p-5">
            <span aria-hidden="true" className="chip-sun grid size-10 shrink-0 place-items-center rounded-xl"><Icon name="pending" /></span>
            <div>
              <h2 id="admin-h" className="mb-1 text-lg font-bold">Account approvals</h2>
              <p className="mb-2">
                {pending === null
                  ? 'Checking for registrations that need approval...'
                  : pending === 0
                    ? 'No registrations are waiting for approval.'
                    : `${pending} ${pending === 1 ? 'registration is' : 'registrations are'} waiting for approval.`}
              </p>
              <Link className="font-semibold text-fern-700 underline" to="/admin/users?status=pending">
                Open the pending approvals
              </Link>
            </div>
          </section>
        ) : null}

        {can('meal.view_own') ? (
          <section aria-labelledby="meals-h" className="card card-fern flex items-start gap-4 p-5">
            <span aria-hidden="true" className="chip-fern grid size-10 shrink-0 place-items-center rounded-xl"><Icon name="meals" /></span>
            <div>
              <h2 id="meals-h" className="mb-1 text-lg font-bold">Lunch</h2>
              <Link className="font-semibold text-fern-700 underline" to="/meals">
                Open my lunch calendar
              </Link>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
