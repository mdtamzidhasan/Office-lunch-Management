<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Services\AuditLogger;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use App\Support\EditableSettings;
use App\Support\SettingDefaults;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;

/** The values that run the lunch service (cut-off, horizon, weekend, timezone...). Admin-editable, effective at once, audited. */
class SettingsController extends Controller
{
    public function __construct(private readonly SettingsService $settings, private readonly AuditLogger $audit)
    {
    }

    public function index(): JsonResponse
    {
        return ApiResponse::success($this->list());
    }

    /** Body: { "settings": { "meal.cutoff_time": "11:00", ... } }  (only the keys being changed) */
    public function update(Request $request): JsonResponse
    {
        $incoming = $request->input('settings');
        if (! is_array($incoming) || $incoming === []) {
            throw ValidationException::withMessages(['settings' => ['Send the settings to change.']]);
        }

        $rules = EditableSettings::rules();
        $errors = [];
        foreach ($incoming as $key => $value) {
            if (! isset($rules[$key])) {
                $errors["settings.{$key}"] = ['This setting cannot be changed here.'];
                continue;
            }
            $v = Validator::make(['value' => $value], ['value' => $rules[$key]]);
            if ($v->fails()) {
                $errors["settings.{$key}"] = $v->errors()->get('value');
            } elseif ($key === 'calendar.weekend_days' && ! EditableSettings::weekendDaysValid($value)) {
                $errors["settings.{$key}"] = ['Use weekday numbers 1 (Monday) to 7 (Sunday), each once.'];
            }
        }
        if ($errors) {
            throw ValidationException::withMessages($errors);
        }

        DB::transaction(function () use ($incoming, $request) {
            $before = [];
            $after = [];
            foreach ($incoming as $key => $value) {
                $old = $this->settings->get($key);
                $normalised = $key === 'calendar.weekend_days' ? array_values($value) : $value;
                if ($old === $normalised) {
                    continue;
                }
                $before[$key] = $old;
                $after[$key] = $normalised;

                $now = now()->utc()->format('Y-m-d H:i:s.v');
                if (DB::table('settings')->where('key', $key)->exists()) {
                    DB::table('settings')->where('key', $key)->update([
                        'value' => json_encode($normalised), 'updated_by' => $request->user()->getKey(), 'updated_at' => $now,
                    ]);
                } else {
                    [, $type, $group, $label, $description] = SettingDefaults::all()[$key];
                    DB::table('settings')->insert([
                        'key' => $key, 'value' => json_encode($normalised), 'type' => $type, 'group' => $group,
                        'label' => $label, 'description' => $description, 'updated_by' => $request->user()->getKey(),
                        'created_at' => $now, 'updated_at' => $now,
                    ]);
                }
            }

            if ($after !== []) {
                $this->audit->log('settings.changed', 'settings', null, $before, $after, 'admin', $request->user());
            }
        });

        $this->settings->flush();

        return ApiResponse::success($this->list());
    }

    private function list(): array
    {
        $defaults = SettingDefaults::all();

        return collect(EditableSettings::keys())->map(function (string $key) use ($defaults) {
            [, $type, $group, $label, $description] = $defaults[$key];

            return [
                'key' => $key, 'group' => $group, 'type' => $type, 'label' => $label,
                'description' => $description, 'value' => $this->settings->get($key),
            ];
        })->values()->all();
    }
}
