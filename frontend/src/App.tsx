import { Route, Routes } from 'react-router-dom';
import { AppLayout, ForbiddenPage, GuestOnly, NotFoundPage, PublicLayout, RequireAuth, RequirePermission } from './components/Layout';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import RegisterPendingPage from './pages/RegisterPendingPage';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/PasswordPages';
import UsersPage from './pages/admin/UsersPage';
import UserDetailPage from './pages/admin/UserDetailPage';
import CreateUserPage from './pages/admin/CreateUserPage';
import EditUserPage from './pages/admin/EditUserPage';
import DepartmentsPage from './pages/admin/DepartmentsPage';
import AccessPage from './pages/admin/AccessPage';
import ProfilePage from './pages/ProfilePage';
import MealsPage from './pages/MealsPage';
import MealSheetPage from './pages/MealSheetPage';
import CalendarAdminPage from './pages/admin/CalendarAdminPage';
import SettingsPage from './pages/admin/SettingsPage';
import OrdersPage from './pages/OrdersPage';
import OrderDetailPage from './pages/OrderDetailPage';
import RestaurantsPage from './pages/admin/RestaurantsPage';
import ReportsPage from './pages/ReportsPage';
import NotificationsPage from './pages/NotificationsPage';
import AuditPage from './pages/admin/AuditPage';

export default function App() {
  return (
    <Routes>
      {/* Signed-out pages */}
      <Route element={<PublicLayout />}>
        <Route element={<GuestOnly />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        </Route>
        {/* These two are reachable whether or not someone is signed in (links come from email / after sign-up). */}
        <Route path="/register/pending" element={<RegisterPendingPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Route>

      {/* Signed-in pages. The server enforces every permission; these guards only choose what to show. */}
      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/forbidden" element={<ForbiddenPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route element={<RequirePermission permission="audit.view" />}>
            <Route path="/admin/audit" element={<AuditPage />} />
          </Route>
          <Route element={<RequirePermission permission="meal.view_own" />}>
            <Route path="/meals" element={<MealsPage />} />
          </Route>
          <Route element={<RequirePermission permission="meal.view_all" />}>
            <Route path="/meals/sheet" element={<MealSheetPage />} />
          </Route>
          <Route element={<RequirePermission permission="report.view" />}>
            <Route path="/reports" element={<ReportsPage />} />
          </Route>
          <Route element={<RequirePermission permission="order.manage" />}>
            <Route path="/orders" element={<OrdersPage />} />
            <Route path="/orders/:id" element={<OrderDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="restaurant.manage" />}>
            <Route path="/admin/restaurants" element={<RestaurantsPage />} />
          </Route>
          <Route element={<RequirePermission permission="calendar.manage" />}>
            <Route path="/admin/calendar" element={<CalendarAdminPage />} />
          </Route>
          <Route element={<RequirePermission permission="settings.manage" />}>
            <Route path="/admin/settings" element={<SettingsPage />} />
          </Route>
          <Route element={<RequirePermission permission="user.view" />}>
            <Route path="/admin/users" element={<UsersPage />} />
            <Route path="/admin/users/:id" element={<UserDetailPage />} />
          </Route>
          <Route element={<RequirePermission permission="user.update" />}>
            <Route path="/admin/users/:id/edit" element={<EditUserPage />} />
          </Route>
          <Route element={<RequirePermission permission="department.manage" />}>
            <Route path="/admin/departments" element={<DepartmentsPage />} />
          </Route>
          <Route element={<RequirePermission permission="role.manage" />}>
            <Route path="/admin/access" element={<AccessPage />} />
          </Route>
          <Route element={<RequirePermission permission="user.create" />}>
            <Route path="/admin/users/new" element={<CreateUserPage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
