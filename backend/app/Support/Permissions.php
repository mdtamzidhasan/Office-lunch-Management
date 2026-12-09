<?php

namespace App\Support;

/**
 * Catalogue of actions the code can authorise (docs/02 section 1.3).
 * The catalogue is code because only code knows which actions exist; which
 * ROLE holds which permission is data (role_permissions) and Admin-editable.
 * defaultRoleMap() is only the first-install default, never re-applied over edits.
 */
final class Permissions
{
    public const ROLE_ADMIN = 'admin';
    public const ROLE_MANAGER = 'meal_manager';
    public const ROLE_EMPLOYEE = 'employee';

    /** key => [group, description] */
    public static function catalogue(): array
    {
        return [
            'user.view' => ['users', 'View employee accounts and the pending-approval queue'],
            'user.create' => ['users', 'Create employee accounts'],
            'user.update' => ['users', 'Edit employee accounts'],
            'user.approve' => ['users', 'Activate or reject registrations'],
            'user.deactivate' => ['users', 'Deactivate accounts'],
            'role.manage' => ['access', 'Manage roles and role permissions'],
            'department.manage' => ['access', 'Manage departments'],
            'settings.manage' => ['settings', 'Change system settings'],
            'calendar.manage' => ['settings', 'Manage holidays and enabled weekend/holiday dates'],
            'meal.view_own' => ['meals', 'View own lunch calendar and history'],
            'meal.manage_own' => ['meals', 'Select or cancel own lunches before the cut-off'],
            'meal.view_all' => ['meals', 'View all employees\' lunch selections and counts'],
            'meal.manage_for_others' => ['meals', 'Set lunches on behalf of an employee'],
            'meal.override' => ['meals', 'Change lunches after the cut-off (reason required)'],
            'restaurant.manage' => ['orders', 'Manage restaurants and prices'],
            'order.manage' => ['orders', 'Generate and manage restaurant orders'],
            'report.view' => ['reports', 'View reports'],
            'report.export' => ['reports', 'Export reports'],
            'audit.view' => ['audit', 'View the audit log'],
        ];
    }

    /** role name => [label, permission keys] */
    public static function defaultRoleMap(): array
    {
        return [
            self::ROLE_ADMIN => ['Admin', array_keys(self::catalogue())],
            self::ROLE_MANAGER => ['Lunch Manager', [
                'meal.view_own', 'meal.manage_own', 'meal.view_all', 'meal.manage_for_others',
                'meal.override', 'order.manage', 'report.view', 'report.export',
            ]],
            self::ROLE_EMPLOYEE => ['Employee', ['meal.view_own', 'meal.manage_own']],
        ];
    }
}
