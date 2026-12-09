<?php

namespace App\Services;

use App\Support\SettingDefaults;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Reads Admin-editable settings from the database (cached). If a row is missing
 * or the database is unreachable the first-install default is used, so the
 * app never breaks because of an absent setting.
 */
class SettingsService
{
    private const CACHE_KEY = 'settings.all.v1';

    public function all(): array
    {
        return Cache::remember(self::CACHE_KEY, 300, function () {
            $values = [];
            foreach (DB::table('settings')->get(['key', 'value']) as $row) {
                $values[$row->key] = json_decode((string) $row->value, true);
            }

            return $values;
        });
    }

    public function get(string $key, mixed $default = null): mixed
    {
        try {
            $all = $this->all();
        } catch (Throwable) {
            $all = [];
        }

        if (array_key_exists($key, $all) && $all[$key] !== null) {
            return $all[$key];
        }

        return SettingDefaults::defaultValue($key) ?? $default;
    }

    public function int(string $key, int $default = 0): int
    {
        return (int) $this->get($key, $default);
    }

    public function string(string $key, string $default = ''): string
    {
        return (string) $this->get($key, $default);
    }

    public function bool(string $key, bool $default = false): bool
    {
        return (bool) $this->get($key, $default);
    }

    /** @return array<int, mixed> */
    public function array(string $key): array
    {
        $value = $this->get($key, []);

        return is_array($value) ? array_values($value) : [];
    }

    public function timezone(): string
    {
        return $this->string('office.timezone', 'Asia/Dhaka');
    }

    public function flush(): void
    {
        Cache::forget(self::CACHE_KEY);
    }
}
