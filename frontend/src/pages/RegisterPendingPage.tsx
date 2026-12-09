import { Link } from 'react-router-dom';
import { Alert, PageHeading } from '../components/ui';
import { useFocusHeading, usePageTitle } from '../lib/hooks';

/** Shown after a successful self-registration. The account exists but cannot sign in yet. */
export default function RegisterPendingPage() {
  usePageTitle('Registration received');
  const heading = useFocusHeading<HTMLHeadingElement>();

  return (
    <div className="flex flex-col gap-5">
      <PageHeading headingRef={heading}>Registration received</PageHeading>
      <Alert kind="success" title="Waiting for approval">
        Thank you. An administrator will review your registration. You cannot sign in until it is approved.
      </Alert>
      <h2 className="text-lg font-bold">What happens next</h2>
      <ol className="list-decimal pl-6">
        <li>An administrator checks your details.</li>
        <li>Once approved, you can sign in with the email and password you just chose.</li>
        <li>If you are not approved, contact your office administrator.</li>
      </ol>
      <Link className="font-semibold text-fern-700 underline" to="/login">
        Go to the sign-in page
      </Link>
    </div>
  );
}
