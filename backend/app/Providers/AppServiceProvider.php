<?php

namespace App\Providers;

use App\Database\DatabaseSafetyGuard;
use App\Database\SqlServerCompatConnector;
use App\Services\SettingsService;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Console\Events\CommandStarting;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        // See SqlServerCompatConnector for why the stock connector is replaced.
        $this->app->bind('db.connector.sqlsrv', SqlServerCompatConnector::class);

        $this->app->singleton(SettingsService::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Rate limits are Admin settings (ratelimit.*), read per request.
        RateLimiter::for('register', fn (Request $r) => Limit::perMinute(
            app(SettingsService::class)->int('ratelimit.register_per_minute', 5)
        )->by('register|'.$r->ip()));

        RateLimiter::for('login', fn (Request $r) => Limit::perMinute(
            app(SettingsService::class)->int('ratelimit.login_per_minute', 5)
        )->by('login|'.strtolower((string) $r->input('email')).'|'.$r->ip()));

        RateLimiter::for('password-reset', fn (Request $r) => Limit::perMinute(
            app(SettingsService::class)->int('ratelimit.password_reset_per_minute', 5)
        )->by('reset|'.$r->ip()));

        // Reset links open the React app, not a Laravel page.
        ResetPassword::createUrlUsing(fn ($user, string $token) => rtrim((string) config('app.frontend_url'), '/')
            .'/reset-password?token='.$token.'&email='.urlencode($user->getEmailForPasswordReset()));

        // Stop schema-changing commands from touching a non-local database.
        Event::listen(CommandStarting::class, function (CommandStarting $event): void {
            $guard = new DatabaseSafetyGuard(config('database.safety'));

            if (! $guard->appliesTo($this->app->environment(), $event->command)) {
                return;
            }

            $name = $event->input->getParameterOption('--database') ?: config('database.default');
            $connection = config("database.connections.{$name}", []);

            // sqlite (e.g. in-memory) has no network host and is always local.
            if (($connection['driver'] ?? null) === 'sqlite') {
                return;
            }

            $guard->assertSafe($connection['host'] ?? null, $connection['database'] ?? null);
        });
    }
}
