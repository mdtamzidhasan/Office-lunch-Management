<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

use Illuminate\Support\Facades\Schedule;

// Needs the scheduler running (php artisan schedule:work, or a cron entry for schedule:run every minute).
Schedule::command('lunch:send-reminders')->everyMinute()->withoutOverlapping();
Schedule::command('notifications:purge')->dailyAt('03:00')->withoutOverlapping();
