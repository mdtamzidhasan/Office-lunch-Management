<?php

namespace App\Database;

use RuntimeException;

/**
 * Refuses schema-changing commands when the configured database does not look
 * like a local development/test database. Pure logic (no framework state) so
 * it is easy to unit test.
 */
final class DatabaseSafetyGuard
{
    public function __construct(private readonly array $safety)
    {
    }

    public function appliesTo(string $environment, ?string $command): bool
    {
        return in_array($environment, $this->safety['environments'], true)
            && $command !== null
            && in_array($command, $this->safety['commands'], true);
    }

    /** @throws RuntimeException when the connection is not a safe local database */
    public function assertSafe(?string $host, ?string $database): void
    {
        $host = strtolower(trim((string) $host));
        $database = (string) $database;

        if (! in_array($host, array_map('strtolower', $this->safety['hosts']), true)) {
            throw new RuntimeException(
                "Refusing to run: database host '{$host}' is not in the safe host list (DB_SAFE_HOSTS)."
            );
        }

        if (! preg_match($this->safety['name_pattern'], $database)) {
            throw new RuntimeException(
                "Refusing to run: database '{$database}' does not match the safe name pattern (DB_SAFE_NAME_PATTERN)."
            );
        }
    }
}
