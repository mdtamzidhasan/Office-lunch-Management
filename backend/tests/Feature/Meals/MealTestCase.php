<?php

namespace Tests\Feature\Meals;

use App\Models\User;
use App\Services\SettingsService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Fixed world for every lunch test: "now" is Monday 2026-11-30 09:00 in Dhaka (office timezone),
 * so the 10:30 cut-off is still ahead. Weekend = Friday + Saturday (default).
 *   Mon 11-30 today | Tue 12-01 | Fri 12-04, Sat 12-05 weekend | Sun 12-06 workday
 */
abstract class MealTestCase extends TestCase
{
    use RefreshDatabase;

    protected const TODAY = '2026-11-30';
    protected const TUE = '2026-12-01';
    protected const FRI = '2026-12-04';
    protected const SAT = '2026-12-05';
    protected const SUN = '2026-12-06';

    protected function setUp(): void
    {
        parent::setUp();
        $this->at('2026-11-30 09:00');
    }

    /** Set the SERVER clock to a Dhaka wall-clock time. */
    protected function at(string $dhaka): void
    {
        $this->travelTo(CarbonImmutable::parse($dhaka, 'Asia/Dhaka'));
    }

    protected function setting(string $key, mixed $value): void
    {
        DB::table('settings')->where('key', $key)->update(['value' => json_encode($value)]);
        app(SettingsService::class)->flush();
    }

    protected function employee(array $over = []): User
    {
        return User::factory()->create($over);
    }

    protected function manager(): User
    {
        return User::factory()->manager()->create();
    }

    protected function admin(): User
    {
        return User::factory()->admin()->create();
    }

    protected function mealPut(string $date, bool $selected, ?User $as = null, array $extra = [])
    {
        return $this->actingAs($as ?? $this->employee(), 'web')->putJson("/api/v1/meals/{$date}", ['selected' => $selected] + $extra);
    }

    protected function mealStatus(User $u, string $date): ?string
    {
        return DB::table('meal_selections')->where('user_id', $u->id)->where('meal_date', $date)->value('status');
    }

    protected function holiday(string $date, string $name = 'Test Holiday', bool $enabled = false): void
    {
        DB::table('calendar_days')->insert([
            'date' => $date, 'kind' => 'holiday', 'name' => $name, 'meals_enabled' => $enabled ? 1 : 0,
            'source' => 'admin', 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    protected function select(User $u, string $date, string $status = 'selected'): void
    {
        DB::table('meal_selections')->insert([
            'user_id' => $u->id, 'meal_date' => $date, 'status' => $status, 'source' => 'employee',
            'changed_by' => $u->id, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
