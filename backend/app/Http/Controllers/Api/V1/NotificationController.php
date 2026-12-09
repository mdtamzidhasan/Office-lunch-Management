<?php

namespace App\Http\Controllers\Api\V1;

use App\Exceptions\ApiException;
use App\Http\Controllers\Controller;
use App\Services\NotificationService;
use App\Services\SettingsService;
use App\Support\ApiResponse;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * A person's OWN notifications. Every query is limited to the signed-in user, so nobody can read or mark
 * someone else's: another person's id is simply "not found".
 */
class NotificationController extends Controller
{
    public function __construct(private readonly NotificationService $notifications, private readonly SettingsService $settings)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $q = $request->validate(['unread' => ['nullable', 'boolean'], 'per_page' => ['nullable', 'integer', 'min:1']]);
        $perPage = min((int) ($q['per_page'] ?? $this->settings->int('pagination.default_per_page', 20)), $this->settings->int('pagination.max_per_page', 100));

        $page = DB::table('notifications')->where('user_id', $request->user()->getKey())
            ->when($q['unread'] ?? false, fn ($b) => $b->whereNull('read_at'))
            ->orderByDesc('id')->paginate($perPage);

        return ApiResponse::success(
            $page->getCollection()->map(fn ($n) => [
                'id' => (int) $n->id, 'type' => $n->type, 'title' => $n->title, 'body' => $n->body,
                'data' => $n->data ? json_decode($n->data, true) : null,
                'read' => $n->read_at !== null,
                'created_at' => CarbonImmutable::parse($n->created_at, 'UTC')->toIso8601String(),
            ])->values(),
            200,
            ['page' => $page->currentPage(), 'per_page' => $page->perPage(), 'total' => $page->total(), 'last_page' => $page->lastPage()],
        );
    }

    public function unreadCount(Request $request): JsonResponse
    {
        return ApiResponse::success(['unread' => $this->notifications->unreadCount($request->user()->getKey())]);
    }

    public function read(Request $request, int $notification): JsonResponse
    {
        $mine = DB::table('notifications')->where('id', $notification)->where('user_id', $request->user()->getKey());
        if (! (clone $mine)->exists()) {
            throw new ApiException('not_found', 'That notification does not exist.', 404);
        }
        // already read: nothing to do (idempotent)
        (clone $mine)->whereNull('read_at')->update(['read_at' => now()->utc()->format('Y-m-d H:i:s.v')]);

        return ApiResponse::success(['unread' => $this->notifications->unreadCount($request->user()->getKey())]);
    }

    public function readAll(Request $request): JsonResponse
    {
        DB::table('notifications')->where('user_id', $request->user()->getKey())->whereNull('read_at')
            ->update(['read_at' => now()->utc()->format('Y-m-d H:i:s.v')]);

        return ApiResponse::success(['unread' => 0]);
    }
}
