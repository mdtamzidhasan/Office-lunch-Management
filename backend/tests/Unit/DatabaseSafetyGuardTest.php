<?php

namespace Tests\Unit;

use App\Database\DatabaseSafetyGuard;
use PHPUnit\Framework\TestCase;
use RuntimeException;

class DatabaseSafetyGuardTest extends TestCase
{
    private function guard(): DatabaseSafetyGuard
    {
        return new DatabaseSafetyGuard([
            'hosts' => ['localhost', '127.0.0.1'],
            'name_pattern' => '/_(dev|test)$/i',
            'environments' => ['local', 'testing'],
            'commands' => ['migrate', 'migrate:fresh', 'db:wipe'],
        ]);
    }

    public function test_local_dev_database_is_allowed(): void
    {
        $this->guard()->assertSafe('localhost', 'OfficeMeal_dev');
        $this->guard()->assertSafe('LOCALHOST', 'OfficeMeal_test');
        $this->addToAssertionCount(1);
    }

    public function test_remote_host_is_refused(): void
    {
        $this->expectException(RuntimeException::class);
        $this->guard()->assertSafe('sql-prod.office.local', 'OfficeMeal_dev');
    }

    public function test_database_without_dev_or_test_suffix_is_refused(): void
    {
        $this->expectException(RuntimeException::class);
        $this->guard()->assertSafe('localhost', 'OfficeMeal');
    }

    public function test_existing_bcshrs_databases_are_refused(): void
    {
        foreach (['HRPack', 'Membership', 'BCSHRS_idp'] as $name) {
            try {
                $this->guard()->assertSafe('localhost', $name);
                $this->fail("{$name} should have been refused");
            } catch (RuntimeException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function test_guard_applies_only_to_schema_commands_in_guarded_environments(): void
    {
        $g = $this->guard();

        $this->assertTrue($g->appliesTo('local', 'migrate'));
        $this->assertTrue($g->appliesTo('testing', 'db:wipe'));
        $this->assertFalse($g->appliesTo('local', 'route:list'));
        $this->assertFalse($g->appliesTo('production', 'migrate'));
        $this->assertFalse($g->appliesTo('local', null));
    }
}
