<?php

namespace App\Console\Commands;

use App\Services\ReminderService;
use Illuminate\Console\Command;

class SendLunchReminders extends Command
{
    protected $signature = 'lunch:send-reminders';

    protected $description = 'Remind people who have not chosen a lunch shortly before the cut-off (safe to run every minute)';

    public function handle(ReminderService $reminders): int
    {
        $count = $reminders->run();
        $this->info("Reminders sent: {$count}");

        return self::SUCCESS;
    }
}
