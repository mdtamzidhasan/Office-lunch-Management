<?php

namespace App\Console\Commands;

use App\Services\SettingsService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class PurgeNotifications extends Command
{
    protected $signature = 'notifications:purge';

    protected $description = 'Delete notifications that were read more than the configured number of days ago (unread ones are kept)';

    public function handle(SettingsService $settings): int
    {
        $days = max(1, $settings->int('notify.keep_read_days', 90));
        $limit = now()->utc()->subDays($days)->format('Y-m-d H:i:s.v');

        $deleted = DB::table('notifications')->whereNotNull('read_at')->where('read_at', '<', $limit)->delete();
        $this->info("Deleted {$deleted} read notifications older than {$days} days.");

        return self::SUCCESS;
    }
}
