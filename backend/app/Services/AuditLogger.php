<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Support\Facades\DB;

/** Writes append-only audit rows (the table itself rejects UPDATE/DELETE). */
class AuditLogger
{
    private const REDACT = ['password', 'password_confirmation', 'current_password', 'token', 'remember_token', 'secret'];

    public function log(
        string $action,
        string $entityType,
        ?int $entityId,
        ?array $before,
        ?array $after,
        string $source,
        ?User $actor = null,
    ): void {
        $request = request();

        DB::table('audit_logs')->insert([
            'occurred_at' => now()->utc()->format('Y-m-d H:i:s.v'),
            'actor_id' => $actor?->getKey(),
            'source' => $source,
            'action' => $action,
            'entity_type' => $entityType,
            'entity_id' => $entityId,
            'before' => $before === null ? null : json_encode($this->redact($before)),
            'after' => $after === null ? null : json_encode($this->redact($after)),
            'ip_address' => $request?->ip(),
            'request_id' => $request?->attributes->get('request_id'),
        ]);
    }

    private function redact(array $data): array
    {
        foreach ($data as $key => $value) {
            if (in_array(strtolower((string) $key), self::REDACT, true)) {
                $data[$key] = '[redacted]';
            } elseif (is_array($value)) {
                $data[$key] = $this->redact($value);
            }
        }

        return $data;
    }
}
