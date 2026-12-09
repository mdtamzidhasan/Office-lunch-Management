<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;

/**
 * In-app notifications (NOT-01). A notification belongs to exactly one person and can only be read or
 * marked as read by that person. The text is written for the reader in plain language.
 */
class NotificationService
{
    /** @param array<string, mixed> $data machine-readable extras (for example the lunch date) */
    public function notify(int $userId, string $type, string $title, ?string $body = null, array $data = []): int
    {
        $now = now()->utc()->format('Y-m-d H:i:s.v');

        return DB::table('notifications')->insertGetId([
            'user_id' => $userId, 'type' => $type, 'title' => mb_substr($title, 0, 200), 'body' => $body === null ? null : mb_substr($body, 0, 1000),
            'data' => $data === [] ? null : json_encode($data), 'created_at' => $now, 'updated_at' => $now,
        ]);
    }

    public function unreadCount(int $userId): int
    {
        return (int) DB::table('notifications')->where('user_id', $userId)->whereNull('read_at')->count();
    }
}
